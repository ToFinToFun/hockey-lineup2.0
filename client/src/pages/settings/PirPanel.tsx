/**
 * PIR under Inställningar – styrelsens verktyg för Player Impact Rating.
 *
 * 1. Så fungerar PIR (kort förklaring).
 * 2. Träffsäkerhet: hur bra prediktionen hade varit bakåt i tiden.
 * 3. Spelare: alla betyg, förklaring och utveckling per spelare, manuell justering.
 * 4. Vikter: hur mycket mål, assist och målvaktsinsatser väger, med förslag
 *    från analysen som styrelsen kan godkänna.
 */
import { useEffect, useMemo, useState } from "react";
import { PirHistoryChart } from "@/components/PirHistoryChart";
import { trpc } from "@/lib/trpc";
import { toast } from "sonner";
import { Loader2, Target, SlidersHorizontal, Users, Sparkles, Info, X, ChevronRight, Minus, Plus, Eye } from "lucide-react";

const pct = (v: number | null | undefined) => (v == null ? "–" : `${Math.round(v * 100)} %`);
const num = (v: number | null | undefined, d = 3) => (v == null ? "–" : v.toFixed(d).replace(".", ","));

type Weights = { goal: number; assist: number; goalkeeper: number; halfLifeDays: number };
const WEIGHT_FIELDS: Array<{ key: keyof Weights; label: string; hint: string; step: number }> = [
  { key: "goal", label: "Mål", hint: "Bonus per mål", step: 1 },
  { key: "assist", label: "Assist", hint: "Bonus per assist", step: 1 },
  { key: "goalkeeper", label: "Målvakt", hint: "Per mål färre/fler insläppta än snittet", step: 1 },
  { key: "halfLifeDays", label: "Halveringstid (dagar)", hint: "Hur snabbt gamla matcher tappar vikt", step: 15 },
];

function Card({ icon: Icon, title, children }: { icon: typeof Target; title: string; children: React.ReactNode }) {
  return (
    <section className="bg-[#1a1a1a] border border-[#2a2a2a] rounded-2xl p-4 space-y-3">
      <h2 className="flex items-center gap-2 text-sm font-bold text-white">
        <Icon size={16} className="text-[#0a7ea4]" /> {title}
      </h2>
      {children}
    </section>
  );
}

function Metric({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="bg-[#111] rounded-xl p-3">
      <p className="text-[10px] uppercase tracking-wider text-white/40">{label}</p>
      <p className="text-lg font-bold text-white">{value}</p>
      {sub && <p className="text-[10px] text-white/40">{sub}</p>}
    </div>
  );
}

type SavedPrediction = { matchId: number; date: Date | string; white: number; green: number; whiteWin: number; whiteGoals: number | null; greenGoals: number | null; backfilled: boolean };

/** Vinstchans före matchen mot resultatet, senaste först. */
function SavedPredictions({ rows }: { rows: SavedPrediction[] }) {
  const outcome = (r: SavedPrediction) => (r.white === r.green ? null : (r.whiteWin >= 0.5) === (r.white > r.green));
  const decided = rows.filter((r) => outcome(r) !== null);
  return (
    <details className="text-xs">
      <summary className="cursor-pointer text-white/60">Per match: {decided.filter((r) => outcome(r)).length} rätt av {decided.length}</summary>
      <table className="w-full mt-2 tabular-nums text-white/70">
        <thead><tr className="text-[10px] text-white/40"><th className="text-left font-normal">Datum</th><th className="font-normal">Vita</th><th className="font-normal">Gröna</th><th className="font-normal">Väntat</th><th className="font-normal">Resultat</th><th className="font-normal">Rätt</th></tr></thead>
        <tbody>
          {rows.map((r) => {
            const d = new Date(r.date), ok = outcome(r), white = Math.round(r.whiteWin * 100);
            return (
              <tr key={r.matchId} className="border-t border-white/5 text-center">
                <td className="text-left py-1">{d.getDate()}/{d.getMonth() + 1}{r.backfilled ? " *" : ""}</td>
                <td>{white} %</td><td>{100 - white} %</td><td>{r.whiteGoals == null ? "–" : `${num(r.whiteGoals, 1)}–${num(r.greenGoals, 1)}`}</td><td>{r.white}–{r.green}</td>
                <td className={ok === null ? "text-white/40" : ok ? "text-emerald-400" : "text-red-400"}>{ok === null ? "Oavgjort" : ok ? "Ja" : "Nej"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {rows.some((r) => r.backfilled) && <p className="text-[10px] text-white/30 mt-1">* Uträknad i efterhand</p>}
    </details>
  );
}

export function PirPanel() {
  const utils = trpc.useUtils();
  const config = trpc.pir.getConfig.useQuery();
  const analysis = trpc.pir.analysis.useQuery({ withSuggestion: false });
  const [wantSuggestion, setWantSuggestion] = useState(false);
  const suggestion = trpc.pir.analysis.useQuery({ withSuggestion: true }, { enabled: wantSuggestion, staleTime: 60_000 });
  const predictions = trpc.pir.predictions.useQuery();
  const ratings = trpc.pir.getRatings.useQuery();
  const th = config.data?.thresholds;

  const [weights, setWeights] = useState<Weights | null>(null);
  useEffect(() => {
    if (config.data && !weights) setWeights(config.data.weights);
  }, [config.data, weights]);

  const refreshAll = () => {
    utils.pir.invalidate();
    setWantSuggestion(false);
  };
  const saveWeights = trpc.pir.setWeights.useMutation({
    onSuccess: () => {
      toast.success("Vikterna sparade – PIR räknas om");
      refreshAll();
    },
  });
  const visibility = trpc.pir.getVisibility.useQuery();
  const setVisibility = trpc.pir.setVisibility.useMutation({
    onSuccess: () => {
      toast.success("Sparat");
      utils.pir.getVisibility.invalidate();
      utils.pir.canSee.invalidate();
    },
  });
  const setAdjustment = trpc.pir.setAdjustment.useMutation({
    onSuccess: () => {
      utils.pir.getRatings.invalidate();
      utils.pir.getConfig.invalidate();
    },
  });

  const m = analysis.data?.current.metrics;
  const teamOnly = analysis.data?.teamOnly;
  const s = suggestion.data?.suggestion;
  const dirty = weights && config.data && JSON.stringify(weights) !== JSON.stringify(config.data.weights);

  const [explainId, setExplainId] = useState<{ key: string; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const players = useMemo(
    () => [...(ratings.data ?? [])].sort((a, b) => b.rating - a.rating),
    [ratings.data]
  );
  const shownPlayers = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? players.filter((p) => p.name.toLowerCase().includes(q)) : players;
  }, [players, search]);

  return (
    <div className="space-y-4 pb-8">
      <Card icon={Info} title="Så fungerar PIR">
        <ul className="text-xs text-white/60 space-y-1.5 list-disc pl-4">
          <li>Alla börjar på <b className="text-white/80">1000</b> (snittet). Betyget ändras efter varje godkänd match utifrån om laget vann, hur starkt det egna och motståndarlaget var, och spelarens egna mål, assist eller målvaktsinsats.</li>
          <li>Nyare matcher väger mer än gamla (halveringstid under Vikter).</li>
          <li>Utespelare och målvakter får separata betyg: matcher i mål påverkar bara målvaktsbetyget och tvärtom.</li>
          <li>Mål och assist jämförs inom positionen – backar mot backar, forwards mot forwards – så att backar inte hamnar lägre för att de gör färre poäng.</li>
          <li>Ett betyg visas först efter <b className="text-white/80">{th?.minMatchesShow ?? 3} matcher</b> i rollen; före det räknas spelaren som 1000 i Auto.</li>
          <li>Formpilen jämför spelarens senaste 3 matcher med hur hen brukar prestera, och visas efter 5 matcher i rollen.</li>
          <li>Har en spelare bytt lag i sista stund räknas hen till det lag målen gjordes för.</li>
        </ul>
      </Card>

      <Card icon={Eye} title="Vem ser PIR">
        <p className="text-white/50 text-xs">Gäller betyg, formpilar, ranking, kurvor och prediktion. Auto-lag (automatiken före evenemanget) och styrelsens Auto-knapp använder PIR oavsett. När bara styrelsen ser PIR fördelar Auto-knappen för andra (t.ex. Lineup-länkar) efter position och lag, utan PIR.</p>
        <div className="space-y-1.5" role="radiogroup" aria-label="Vem ser PIR">
          {([
            ["board", "Bara styrelsen", "Standard. Ingen annan ser PIR, varken i Lineup, statistiken eller på spelarprofilen."],
            ["access", "Alla med åtkomst", "Även länkar och medlemmar med Statistik, Spelare, Kort eller Lineup."],
          ] as const).map(([value, label, hint]) => {
            const on = (visibility.data ?? "board") === value;
            return (
              <button key={value} role="radio" aria-checked={on} disabled={setVisibility.isPending || visibility.isLoading}
                onClick={() => !on && setVisibility.mutate({ visibility: value })}
                className={`w-full text-left rounded-lg border px-3 py-2 transition ${on ? "border-[#0a7ea4] bg-[#0a7ea4]/15" : "border-white/10 bg-white/[0.03]"}`}>
                <p className={`text-sm font-semibold ${on ? "text-white" : "text-white/70"}`}>{label}</p>
                <p className="text-[11px] text-white/45">{hint}</p>
              </button>
            );
          })}
        </div>
      </Card>

      <Card icon={Users} title="Spelare">
        <p className="text-white/50 text-xs">
          Tryck på en spelare för att se <b className="text-white/70">varför</b> betyget är som det är, hur det
          <b className="text-white/70"> utvecklats</b> och för att <b className="text-white/70">justera</b> det (t.ex. +50 för en ny spelare ni vet är stark).
        </p>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Sök spelare"
          className="w-full rounded-lg bg-[#111] border border-white/10 px-3 py-2 text-sm text-white"
        />
        {ratings.isLoading ? (
          <Loader2 className="animate-spin text-white/40" />
        ) : shownPlayers.length === 0 ? (
          <p className="text-xs text-white/40">{players.length === 0 ? "Inga spelare med matcher ännu." : "Ingen träff."}</p>
        ) : (
          <ul className="divide-y divide-white/5 rounded-xl border border-white/10 overflow-hidden">
            {shownPlayers.map((p) => (
              <li key={p.playerKey}>
                <button
                  onClick={() => setExplainId({ key: p.playerKey, name: p.name })}
                  className="w-full flex items-center gap-3 px-3 py-2.5 text-left hover:bg-white/[0.04] active:bg-white/[0.07]"
                >
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-white/90 truncate">{p.name}</p>
                    <p className="text-[10px] text-white/40">
                      {p.matchesPlayed} matcher
                      {p.outfieldRating != null && ` · ute ${p.outfieldRating}`}
                      {p.goalkeeperRating != null && ` · MV ${p.goalkeeperRating}`}
                      {p.adjustment ? ` · justering ${p.adjustment > 0 ? "+" : ""}${p.adjustment}` : ""}
                    </p>
                  </div>
                  <span className={`text-base font-bold tabular-nums ${p.matchesPlayed < 3 ? "text-white/30" : p.rating >= 1050 ? "text-amber-300" : p.rating >= 1000 ? "text-white" : "text-sky-300/80"}`}>
                    {p.rating}
                  </span>
                  <ChevronRight size={16} className="text-white/30 shrink-0" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="text-[10px] text-white/30">Grått = färre än 3 matcher (räknas som 1000 i Auto).</p>
      </Card>

      <Card icon={Target} title="Träffsäkerhet för PIR">
        {analysis.isLoading ? (
          <Loader2 className="animate-spin text-white/40" />
        ) : !m || m.matches === 0 ? (
          <p className="text-white/50 text-sm">
            För få matcher med uppställning ännu. Analysen hoppar över de första {th?.backtestWarmup ?? 5} matcherna (uppvärmning) och behöver matcher efter dem.
          </p>
        ) : (
          <>
            <p className="text-white/50 text-xs">
              Varje match har förutsagts med bara det som var känt före matchen. {m.matches} matcher analyserade.
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <Metric label="Rätt vinnare" value={pct(m.hitRate)} sub="avgjorda matcher" />
              <Metric label="Brier-poäng" value={num(m.brier)} sub={`lägre är bättre · 50/50 = ${num(m.evenBrier)}`} />
              <Metric label="Endast lagresultat" value={num(teamOnly?.brier)} sub={`rätt vinnare ${pct(teamOnly?.hitRate)}`} />
              <Metric label="Spelare med historik" value={pct(m.coverage)} sub="i snitt per match" />
            </div>
            {m.calibration.some((c) => c.count > 0) && (
              <div className="text-xs">
                <p className="text-white/40 mb-1">Kalibrering – när favoriten gavs X % chans, hur ofta vann den?</p>
                <div className="grid grid-cols-4 gap-1 text-white/70">
                  {m.calibration.map((c) => (
                    <div key={c.range} className="bg-[#111] rounded-lg p-2 text-center">
                      <p className="text-[10px] text-white/40">{c.range}</p>
                      <p className="font-semibold">{c.count ? pct(c.actual) : "–"}</p>
                      <p className="text-[10px] text-white/30">{c.count} st</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}
      </Card>

      {!!predictions.data?.length && (
        <Card icon={Target} title="Matchprognos">
          <p className="text-white/50 text-xs">
            Spelarnas poäng per speltid × speltiden i matchen, lag mot lag. Backarna räknas lätt efter insläppta mål mot väntat. Målvakten räknas också lätt, och en tom plats som en genomsnittlig målvakt.
          </p>
          <SavedPredictions rows={predictions.data} />
        </Card>
      )}

      <Card icon={SlidersHorizontal} title="Vikter">
        <p className="text-white/50 text-xs">
          Lagresultatet är grunden. Individuella insatser ger en bonus ovanpå, som jämnas ut inom varje match så
          att snittet stannar kring 1000.
        </p>
        {weights && (
          <div className="grid grid-cols-2 gap-2">
            {WEIGHT_FIELDS.map((f) => (
              <label key={f.key} className="bg-[#111] rounded-xl p-3 block">
                <span className="text-xs font-semibold text-white">{f.label}</span>
                <span className="block text-[10px] text-white/40 mb-1">{f.hint}</span>
                <input
                  type="number"
                  inputMode="decimal"
                  step={f.step}
                  value={weights[f.key]}
                  onChange={(e) => setWeights({ ...weights, [f.key]: Number(e.target.value) })}
                  className="w-full bg-[#1f1f1f] border border-white/10 rounded-lg px-2 py-1.5 text-white text-sm"
                />
              </label>
            ))}
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          <button
            disabled={!dirty || saveWeights.isPending}
            onClick={() => weights && saveWeights.mutate(weights)}
            className="px-4 py-2 rounded-lg bg-[#0a7ea4] text-white text-sm font-semibold disabled:opacity-40"
          >
            Spara vikter
          </button>
          <button
            onClick={() => {
              // Andra trycket räknar om (annars visades bara det sparade resultatet)
              if (wantSuggestion) void suggestion.refetch();
              else setWantSuggestion(true);
            }}
            disabled={suggestion.isFetching}
            className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-white/80 text-sm flex items-center gap-2 disabled:opacity-50"
          >
            {suggestion.isFetching ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
            {suggestion.isFetching ? "Provar olika vikter … (kan ta en minut)" : "Ta fram förslag"}
          </button>
          <button
            onClick={() => {
              if (!config.data) return;
              setWeights(config.data.defaults);
              saveWeights.mutate(config.data.defaults);
            }}
            disabled={!config.data || saveWeights.isPending || JSON.stringify(config.data.weights) === JSON.stringify(config.data.defaults)}
            className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-white/60 text-sm disabled:opacity-40"
          >
            Återställ standard
          </button>
        </div>
        {suggestion.isError && (
          <p className="text-xs text-red-300">Kunde inte ta fram förslag: {suggestion.error.message}</p>
        )}
        {wantSuggestion && !suggestion.isFetching && suggestion.isSuccess && !suggestion.data?.suggestion && (
          <p className="text-xs text-white/50">Inget förslag kunde tas fram.</p>
        )}

        {s && (
          <div className={`rounded-xl p-3 border ${s.recommended ? "border-emerald-500/40 bg-emerald-500/5" : "border-white/10 bg-[#111]"}`}>
            <p className="text-xs text-white/70 mb-2">{s.reason}</p>
            <div className="grid grid-cols-4 gap-1 text-center text-xs mb-2">
              {WEIGHT_FIELDS.map((f) => (
                <div key={f.key}>
                  <p className="text-[10px] text-white/40">{f.label.split(" ")[0]}</p>
                  <p className="font-semibold text-white">{s.weights[f.key]}</p>
                </div>
              ))}
            </div>
            <p className="text-[11px] text-white/50 mb-2">
              Brier {num(s.metrics.brier)} (nu {num(m?.brier)}) · rätt vinnare {pct(s.metrics.hitRate)} (nu {pct(m?.hitRate)})
            </p>
            {s.recommended && <button
              onClick={() => {
                setWeights(s.weights);
                saveWeights.mutate(s.weights);
              }}
              className="px-3 py-1.5 rounded-lg bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-semibold"
            >
              Använd förslaget
            </button>}
          </div>
        )}
      </Card>

      <ThresholdsCard />

      {explainId && (
        <PirExplain
          playerKey={explainId.key}
          name={explainId.name}
          adjustment={players.find((p) => p.playerKey === explainId.key)?.adjustment ?? 0}
          saving={setAdjustment.isPending}
          onSaveAdjustment={(value) => setAdjustment.mutate({ playerKey: explainId.key, value }, { onSuccess: () => { toast.success("Justeringen sparad – PIR räknas om"); utils.pir.explain.invalidate(); } })}
          onClose={() => setExplainId(null)}
        />
      )}
    </div>
  );
}

/** Förklaring och utveckling för en spelare. */
function PirExplain({ playerKey, name, adjustment, saving, onSaveAdjustment, onClose }: {
  playerKey: string; name: string; adjustment: number; saving: boolean;
  onSaveAdjustment: (value: number) => void; onClose: () => void;
}) {
  const q = trpc.pir.explain.useQuery({ id: playerKey });
  const [adj, setAdj] = useState(adjustment);
  useEffect(() => setAdj(adjustment), [adjustment]);
  const e = q.data;
  const signed = (v: number) => `${v > 0 ? "+" : ""}${v}`;
  const parts = e
    ? [
        { label: "Lagresultat", hint: "vinster/förluster mot lagens styrka", value: e.teamOnlyRating - 1000, color: "bg-sky-400" },
        { label: "Egna insatser", hint: "mål, assist, målvaktsinsats", value: e.individual, color: "bg-emerald-400" },
        { label: "Manuell justering", hint: "satt av styrelsen", value: e.adjustment, color: "bg-amber-400" },
      ]
    : [];
  const maxAbs = Math.max(1, ...parts.map((p) => Math.abs(p.value)));

  return (
    <div className="fixed inset-0 z-50 bg-black/70 flex items-end sm:items-center justify-center p-0 sm:p-4" onClick={onClose}>
      <div className="w-full sm:max-w-lg bg-[#161616] border border-white/10 rounded-t-2xl sm:rounded-2xl p-4 space-y-4 max-h-[90dvh] overflow-y-auto" onClick={(ev) => ev.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h3 className="font-bold">{name}</h3>
          <button onClick={onClose} aria-label="Stäng" className="text-white/50 hover:text-white"><X size={18} /></button>
        </div>
        {q.isLoading ? (
          <div className="flex justify-center py-8"><Loader2 className="animate-spin text-white/40" /></div>
        ) : !e ? (
          <p className="text-sm text-white/50">Ingen PIR-data för spelaren.</p>
        ) : (
          <>
            <div>
              <p className="text-[11px] text-white/40 mb-2">Varför {e.rating}? 1000 är startvärdet.</p>
              <div className="space-y-2">
                {parts.map((p) => (
                  <div key={p.label} className="grid grid-cols-[8rem_1fr_3.5rem] items-center gap-2 text-xs">
                    <div>
                      <p className="text-white/80">{p.label}</p>
                      <p className="text-[10px] text-white/35">{p.hint}</p>
                    </div>
                    <div className="relative h-2.5 bg-white/[0.06] rounded-full">
                      <div className="absolute top-0 bottom-0 w-px bg-white/30 left-1/2" />
                      <div
                        className={`absolute top-0 bottom-0 rounded-full ${p.color}`}
                        style={p.value >= 0
                          ? { left: "50%", width: `${(Math.abs(p.value) / maxAbs) * 50}%` }
                          : { right: "50%", width: `${(Math.abs(p.value) / maxAbs) * 50}%` }}
                      />
                    </div>
                    <p className={`text-right tabular-nums font-semibold ${p.value > 0 ? "text-emerald-300" : p.value < 0 ? "text-red-300" : "text-white/40"}`}>{signed(p.value)}</p>
                  </div>
                ))}
                <p className="text-right text-xs text-white/60 tabular-nums">= {e.rating}</p>
              </div>
            </div>
            <div>
              <PirHistoryChart history={e.history} />
            </div>
            <div className="rounded-xl bg-white/[0.03] border border-white/10 p-3 space-y-2">
              <p className="text-xs font-semibold text-white/80">Manuell justering</p>
              <p className="text-[10px] text-white/40">Läggs ovanpå det beräknade betyget. Använd sparsamt, t.ex. för en ny spelare vars nivå ni känner till. 0 tar bort justeringen.</p>
              <div className="flex items-center gap-2">
                <button onClick={() => setAdj((v) => v - 10)} aria-label="Minska 10" className="p-2 rounded-lg bg-white/5 border border-white/10"><Minus size={14} /></button>
                <input type="number" inputMode="numeric" value={adj} onChange={(ev) => setAdj(Math.round(Number(ev.target.value) || 0))}
                  className="w-20 text-center bg-[#111] border border-white/10 rounded-lg px-2 py-1.5 text-white tabular-nums" aria-label="Justering" />
                <button onClick={() => setAdj((v) => v + 10)} aria-label="Öka 10" className="p-2 rounded-lg bg-white/5 border border-white/10"><Plus size={14} /></button>
                <div className="flex-1" />
                <button onClick={() => onSaveAdjustment(adj)} disabled={adj === adjustment || saving}
                  className="px-3 py-1.5 rounded-lg bg-[#0a7ea4] text-white text-xs font-semibold disabled:opacity-40">
                  {saving ? "Sparar…" : "Spara"}
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

/** Gränser: när PIR börjar gälla och hur träffsäkerheten räknas. Standard = som tidigare. */
const THRESHOLD_FIELDS: Array<{ key: "minMatchesShow" | "fullConfidence" | "newcomerMatches" | "backtestWarmup" | "minMatchesForSuggestion"; label: string; hint: string }> = [
  { key: "minMatchesShow", label: "Betyg gäller efter", hint: "Matcher i rollen innan betyget visas och används i Auto (före det: 1000)" },
  { key: "fullConfidence", label: "Full säkerhet efter", hint: "Matcher innan betyget räknas som helt säkert" },
  { key: "newcomerMatches", label: "Nykomling i", hint: "Matcher där betyget rör sig snabbare (0 = av)" },
  { key: "backtestWarmup", label: "Träffsäkerhet: uppvärmning", hint: "De första matcherna förutsägs inte (för lite underlag)" },
  { key: "minMatchesForSuggestion", label: "Förslag kräver", hint: "Analyserade matcher innan förslag på vikter ges" },
];

function ThresholdsCard() {
  const utils = trpc.useUtils();
  const config = trpc.pir.getConfig.useQuery();
  const [values, setValues] = useState<Record<string, number> | null>(null);
  useEffect(() => { if (config.data && !values) setValues({ ...config.data.thresholds }); }, [config.data, values]);
  const save = trpc.pir.setThresholds.useMutation({
    onSuccess: () => {
      toast.success("Gränserna sparade – PIR räknas om");
      void utils.pir.invalidate();
      setValues(null);
    },
    onError: (e) => toast.error("Kunde inte spara", { description: e.message }),
  });
  if (!config.data || !values) return null;
  const defaults = config.data.thresholdDefaults;
  const limits = config.data.thresholdLimits;
  const dirty = JSON.stringify(values) !== JSON.stringify(config.data.thresholds);
  const isDefault = JSON.stringify(config.data.thresholds) === JSON.stringify(defaults);
  return (
    <Card icon={SlidersHorizontal} title="Gränser">
      <p className="text-white/50 text-xs">När PIR börjar gälla och hur träffsäkerheten räknas. Standardvärdet står inom parentes.</p>
      <div className="space-y-2">
        {THRESHOLD_FIELDS.map((f) => (
          <label key={f.key} className="flex items-center gap-3 bg-[#111] rounded-xl p-3">
            <span className="flex-1 min-w-0">
              <span className="block text-xs font-semibold text-white">{f.label} <span className="text-white/40 font-normal">({defaults[f.key]})</span></span>
              <span className="block text-[10px] text-white/40">{f.hint}</span>
            </span>
            <input type="number" inputMode="numeric" min={limits[f.key][0]} max={limits[f.key][1]} value={values[f.key]}
              onChange={(e) => setValues({ ...values, [f.key]: Number(e.target.value) })}
              className="w-16 bg-[#1f1f1f] border border-white/10 rounded-lg px-2 py-1.5 text-white text-sm text-right" />
            <span className="text-[10px] text-white/40 w-10">matcher</span>
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button disabled={!dirty || save.isPending} onClick={() => save.mutate(values)}
          className="px-4 py-2 rounded-lg bg-[#0a7ea4] text-white text-sm font-semibold disabled:opacity-40">Spara gränser</button>
        <button disabled={isDefault || save.isPending} onClick={() => save.mutate({ ...defaults })}
          className="px-4 py-2 rounded-lg bg-white/5 border border-white/10 text-white/60 text-sm disabled:opacity-40">Återställ standard</button>
      </div>
    </Card>
  );
}
