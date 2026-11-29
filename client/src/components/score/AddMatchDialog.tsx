/**
 * Lägg till en match i efterhand: Score Tracker användes inte, eller matchen
 * sparades aldrig. Välj en träning (dag, tid, hall, längd och laget som servern
 * sparade under träningen) eller fyll i själv, och ange resultatet. Målskyttar
 * är ofta okända – de kan fyllas i senare i Redigera, liksom laget om det saknas.
 */
import { useMemo, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";

const WEEKDAYS = ["sön", "mån", "tis", "ons", "tors", "fre", "lör"];
function dayLabel(date: string): string {
  const [y, m, d] = date.split("-").map(Number);
  const wd = WEEKDAYS[new Date(y, m - 1, d).getDay()];
  return `${wd} ${d}/${m}`;
}

export function AddMatchDialog({ open, onClose, onCreated }: { open: boolean; onClose: () => void; onCreated: (id: number) => void }) {
  const trainings = trpc.score.match.trainingsWithoutMatch.useQuery(undefined, { enabled: open, staleTime: 0 });
  const addLater = trpc.score.match.addLater.useMutation();
  const [picked, setPicked] = useState<string | null>(null); // "YYYY-MM-DD HH:MM" eller "other"
  const [date, setDate] = useState("");
  const [time, setTime] = useState("");
  const [location, setLocation] = useState("");
  const [minutes, setMinutes] = useState("");
  const [white, setWhite] = useState("");
  const [green, setGreen] = useState("");

  const list = trainings.data ?? [];
  const selected = useMemo(() => list.find((t) => `${t.date} ${t.time}` === picked) ?? null, [list, picked]);
  const choose = (key: string) => {
    setPicked(key);
    const t = list.find((x) => `${x.date} ${x.time}` === key);
    if (t) {
      setDate(t.date);
      setTime(t.time);
      setLocation(t.location ?? "");
      setMinutes(t.plannedMinutes ? String(t.plannedMinutes) : "");
    }
  };
  const valid = /^\d{4}-\d{2}-\d{2}$/.test(date) && /^\d{2}:\d{2}$/.test(time) && /^\d{1,2}$/.test(white) && /^\d{1,2}$/.test(green);

  const create = async () => {
    if (!valid) return;
    try {
      const r = await addLater.mutateAsync({
        date, time,
        location: location.trim() || undefined,
        plannedMinutes: minutes.trim() ? Math.min(240, Math.max(10, Number(minutes))) : null,
        teamWhiteScore: Number(white),
        teamGreenScore: Number(green),
      });
      toast.success(`Matchen är tillagd (${white}–${green})`, {
        description: r.players
          ? `${r.players} spelare från träningen. Målskyttar kan fyllas i nu eller senare.`
          : "Inget sparat lag – lägg in det i Redigera uppställning. Målskyttar kan fyllas i nu eller senare.",
        duration: 7000,
      });
      reset();
      onCreated(r.id);
    } catch (e) {
      toast.error("Kunde inte lägga till matchen", { description: (e as Error).message });
    }
  };
  const reset = () => { setPicked(null); setDate(""); setTime(""); setLocation(""); setMinutes(""); setWhite(""); setGreen(""); };

  const input = "w-full bg-[#111] border border-white/10 rounded-xl px-4 py-2.5 text-[#ECEDEE] text-sm";
  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) { reset(); onClose(); } }}>
      <DialogContent className="bg-[#161616] border-white/10 max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="text-[#ECEDEE] text-center">Lägg till match</DialogTitle>
        </DialogHeader>
        <p className="text-xs text-white/55 text-center -mt-1">
          För en match som inte sparades i Score Tracker. Dag, tid, hall, längd och lag fylls i från träningen – du anger resultatet. Målskyttar kan fyllas i senare.
        </p>

        <div className="space-y-1.5">
          <p className="text-[#9BA1A6] text-xs font-medium">Träningar utan sparad match</p>
          {trainings.isLoading && <p className="text-xs text-white/40">Hämtar …</p>}
          {!trainings.isLoading && list.length === 0 && <p className="text-xs text-white/40">Alla träningar de senaste 60 dagarna har en sparad match.</p>}
          {list.map((t) => {
            const key = `${t.date} ${t.time}`;
            return (
              <button key={key} onClick={() => choose(key)}
                className={`w-full text-left rounded-xl border px-3 py-2 text-sm transition-colors ${picked === key ? "border-[#56c653]/60 bg-[#56c653]/10" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"}`}>
                <span className="text-[#ECEDEE] font-semibold capitalize">{dayLabel(t.date)} {t.time}</span>
                {t.location && <span className="text-white/55"> · {t.location}</span>}
                <span className={`block text-[11px] ${t.players ? "text-[#56c653]" : "text-white/40"}`}>
                  {t.players ? `${t.players} spelare i laget${t.external ? " · mot annat lag" : ""}` : "Inget sparat lag"}
                </span>
              </button>
            );
          })}
          <button onClick={() => { reset(); setPicked("other"); }}
            className={`w-full text-left rounded-xl border px-3 py-2 text-sm ${picked === "other" ? "border-[#56c653]/60 bg-[#56c653]/10" : "border-white/10 bg-white/[0.03] hover:bg-white/[0.06]"} text-[#ECEDEE]`}>
            Annan dag
          </button>
        </div>

        {picked && (
          <div className="space-y-3">
            <div className="flex gap-2">
              <div className="flex-1">
                <label className="text-[#9BA1A6] text-xs font-medium block mb-1">Datum</label>
                <input type="date" value={date} onChange={(e) => setDate(e.target.value)} className={`${input} [color-scheme:dark]`} />
              </div>
              <div className="w-28">
                <label className="text-[#9BA1A6] text-xs font-medium block mb-1">Starttid</label>
                <input value={time} inputMode="numeric" placeholder="22:15" maxLength={5} className={input}
                  onChange={(e) => { const d = e.target.value.replace(/\D/g, "").slice(0, 4); setTime(d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d); }} />
              </div>
            </div>
            <div>
              <label className="text-[#9BA1A6] text-xs font-medium block mb-1">Plats</label>
              <input value={location} onChange={(e) => setLocation(e.target.value)} maxLength={120} placeholder="Hall" className={input} />
            </div>
            <div>
              <label className="text-[#9BA1A6] text-xs font-medium block mb-1">Matchlängd (min)</label>
              <input value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, "").slice(0, 3))} inputMode="numeric" placeholder="T.ex. 60" className={input} />
            </div>
            <div>
              <label className="text-[#9BA1A6] text-xs font-medium block mb-1">Resultat</label>
              <div className="flex items-center gap-2">
                <div className="flex-1 text-center">
                  <input value={white} onChange={(e) => setWhite(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" placeholder="0" aria-label="Vitas mål"
                    className="w-full bg-white/90 text-[#1a1a1a] font-bold text-2xl text-center rounded-xl py-2" />
                  <span className="text-[11px] text-white/55">Vita</span>
                </div>
                <span className="text-white/40 text-xl pb-5">–</span>
                <div className="flex-1 text-center">
                  <input value={green} onChange={(e) => setGreen(e.target.value.replace(/\D/g, "").slice(0, 2))} inputMode="numeric" placeholder="0" aria-label="Grönas mål"
                    className="w-full bg-[#337931] text-white font-bold text-2xl text-center rounded-xl py-2 placeholder:text-white/50" />
                  <span className="text-[11px] text-white/55">Gröna</span>
                </div>
              </div>
            </div>
            {picked === "other" && <p className="text-[10px] text-white/35">Finns ett sparat lag för just den dagen och tiden används det, annars lägger du in laget i Redigera uppställning.</p>}
            {selected && !selected.players && <p className="text-[10px] text-white/35">Laget sparades inte för den här träningen – lägg in det i Redigera uppställning.</p>}
            <button onClick={create} disabled={!valid || addLater.isPending}
              className="w-full py-2.5 rounded-xl text-sm font-semibold bg-[#56c653]/20 border border-[#56c653]/40 text-[#56c653] disabled:opacity-40">
              {addLater.isPending ? "Lägger till …" : "Lägg till matchen"}
            </button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
