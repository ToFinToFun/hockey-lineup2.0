/**
 * Anmälda på laget.se som inte finns i truppen. För varje namn bekräftar man:
 *  - Ny spelare (läggs i truppen utan lag, grått namn tills personen kopplas i registret)
 *  - Samma som en befintlig spelare (laget.se-namnet sparas på spelaren – även inaktiva)
 *  - Hoppa över (frågan kommer igen vid nästa synk om personen fortfarande är anmäld)
 * Förval: tydligt liknande namn → den spelaren, annars ny spelare.
 */
import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { clearSuggestion, suggestPlayers } from "@shared/nameMatch";
import { POSITION_NAMES, posLabel, type PositionCode } from "@shared/positions";
import { isOpponentPlayerId } from "@shared/matchSetup";
import { toast } from "sonner";

type Choice = { kind: "new"; position: PositionCode } | { kind: "link"; playerId: string } | { kind: "skip" };
const POSITIONS: PositionCode[] = ["F", "C", "B", "MV", "IB"];

export function LagetNamesDialog({ names, onClose, onDone }: {
  names: string[];
  onClose: () => void;
  /** Spelar-ID:n som skapats eller kopplats – Lineup synkar anmälningarna igen när de finns i truppen */
  onDone: (ids: string[]) => void;
}) {
  const open = names.length > 0;
  const playersQ = trpc.players.list.useQuery(undefined, { enabled: open, staleTime: 0 });
  const resolve = trpc.laget.resolveNames.useMutation();
  const players = useMemo(
    () => (playersQ.data ?? []).filter((p) => !isOpponentPlayerId(p.id)).sort((a, b) => a.name.localeCompare(b.name, "sv")),
    [playersQ.data],
  );
  const suggestions = useMemo(
    () => Object.fromEntries(names.map((n) => [n, suggestPlayers(n, players)])),
    [names, players],
  );
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  useEffect(() => {
    if (!open || !playersQ.data) return;
    setChoices(Object.fromEntries(names.map((n) => {
      const best = clearSuggestion(suggestions[n] ?? []);
      return [n, best ? { kind: "link", playerId: best.id } : { kind: "new", position: "F" }];
    })));
  }, [open, playersQ.data, names, suggestions]);

  const value = (c: Choice | undefined) => (!c ? "" : c.kind === "link" ? `link:${c.playerId}` : c.kind);
  const set = (name: string, v: string) => setChoices((prev) => ({
    ...prev,
    [name]: v.startsWith("link:") ? { kind: "link", playerId: v.slice(5) } : v === "skip" ? { kind: "skip" } : { kind: "new", position: prev[name]?.kind === "new" ? (prev[name] as { position: PositionCode }).position : "F" },
  }));

  const save = async () => {
    type Item = { action: "new"; lagetName: string; position: PositionCode } | { action: "link"; lagetName: string; playerId: string };
    const items: Item[] = names.flatMap((n): Item[] => {
      const c = choices[n];
      if (!c || c.kind === "skip") return [];
      return c.kind === "new" ? [{ action: "new", lagetName: n, position: c.position }] : [{ action: "link", lagetName: n, playerId: c.playerId }];
    });
    if (!items.length) { onClose(); return; }
    try {
      const r = await resolve.mutateAsync({ items });
      const parts = [r.created.length && `${r.created.length} ny${r.created.length === 1 ? "" : "a"} i truppen`, r.linked.length && `${r.linked.length} kopplad${r.linked.length === 1 ? "" : "e"}`].filter(Boolean);
      toast.success(parts.join(", "), { description: "Anmälningarna hämtas igen.", duration: 4000 });
      onDone([...r.created, ...r.linked]);
    } catch (e) {
      toast.error("Kunde inte spara", { description: (e as Error).message });
    }
  };

  const sel = "w-full bg-[#111] border border-white/10 rounded-lg px-2 py-2 text-[#ECEDEE] text-sm";
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onClose(); }}>
      <DialogContent className="bg-[#161616] border-white/10 max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-[#ECEDEE] text-center">Anmälda som inte finns i truppen</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-white/55 text-center -mt-1">
          De här är anmälda på laget.se men hittades inte i truppen. Lägg till som ny spelare, eller välj vem det är om namnet är skrivet på ett annat sätt.
        </p>
        {playersQ.isLoading && <p className="text-xs text-white/40 text-center">Hämtar truppen …</p>}
        <div className="space-y-3">
          {names.map((n) => {
            const c = choices[n];
            const sugg = suggestions[n] ?? [];
            const suggIds = new Set(sugg.map((s) => s.id));
            return (
              <div key={n} className="rounded-xl border border-white/10 bg-white/[0.03] p-3 space-y-2">
                <p className="text-sm font-semibold text-[#ECEDEE]">{n}</p>
                <select value={value(c)} onChange={(e) => set(n, e.target.value)} className={sel} aria-label={`Vad gäller ${n}`}>
                  <option value="new">Ny spelare i truppen</option>
                  {sugg.length > 0 && (
                    <optgroup label="Samma som (liknande namn)">
                      {sugg.map((p) => <option key={p.id} value={`link:${p.id}`}>{p.name}{p.number ? ` #${p.number}` : ""}{p.active ? "" : " (inaktiv)"}</option>)}
                    </optgroup>
                  )}
                  <optgroup label="Samma som (alla spelare)">
                    {players.filter((p) => !suggIds.has(p.id)).map((p) => <option key={p.id} value={`link:${p.id}`}>{p.name}{p.number ? ` #${p.number}` : ""}{p.active ? "" : " (inaktiv)"}</option>)}
                  </optgroup>
                  <option value="skip">Hoppa över den här gången</option>
                </select>
                {c?.kind === "new" && (
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-white/55">Position</span>
                    <select value={c.position} onChange={(e) => setChoices((prev) => ({ ...prev, [n]: { kind: "new", position: e.target.value as PositionCode } }))} className={`${sel} !w-auto`}>
                      {POSITIONS.map((p) => <option key={p} value={p}>{posLabel(p)} – {POSITION_NAMES[p]}</option>)}
                    </select>
                  </div>
                )}
                <p className="text-[10px] text-white/40">
                  {c?.kind === "new" && "Läggs i truppen utan lag och som anmäld. Grått namn tills personen kopplas i medlemsregistret."}
                  {c?.kind === "link" && (players.find((p) => p.id === c.playerId)?.active === false
                    ? "Spelaren är inaktiv och kommer tillbaka i truppen. Laget.se-namnet sparas, så att det matchar i fortsättningen."
                    : "Laget.se-namnet sparas på spelaren, så att det matchar i fortsättningen.")}
                  {c?.kind === "skip" && "Inget ändras. Frågan kommer igen vid nästa synk om personen fortfarande är anmäld."}
                </p>
              </div>
            );
          })}
        </div>
        <div className="flex gap-2">
          <button onClick={onClose} className="flex-1 py-2.5 rounded-xl text-sm font-medium bg-white/[0.04] border border-white/10 text-white/70">Avbryt</button>
          <button onClick={save} disabled={resolve.isPending || playersQ.isLoading}
            className="flex-1 py-2.5 rounded-xl text-sm font-semibold bg-[#56c653]/20 border border-[#56c653]/40 text-[#56c653] disabled:opacity-40">
            {resolve.isPending ? "Sparar …" : "Spara"}
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
