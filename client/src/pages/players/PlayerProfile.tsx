import { Abbr } from "@/components/Abbr";
import { PERIOD_OPTIONS, periodRange, type PeriodPreset } from "@/lib/periods";
import { STAT, resultLabel, wlt, type StatKey } from "@shared/statAbbr";
import { posLabel } from "@shared/positions";
/**
 * Spelarprofil på spelarsidan: bild, form, sammanfattning, rekord, kemi
 * (kedjekamrater, lagkamrater, motståndare), matchlogg och jämförelse.
 */
import { CardThumb } from "@/components/CardThumb";
import { formatMinutes, PositionSplit } from "@/pages/stats/IceTimeTab";
import { useFeatures } from "@/contexts/ClubContext";
import { teamName, teamSingular, teamGenitive, defaultTeamNames } from "@shared/teams";
import { useMemo, useState } from "react";
import { Loader2 } from "lucide-react";
import type { inferRouterOutputs } from "@trpc/server";
import type { AppRouter } from "../../../../server/routers";
import { trpc } from "@/lib/trpc";
import { FormStrip, TrendIcon } from "@/components/PlayerCard";
import { PirHistoryChart } from "@/components/PirHistoryChart";
import { PlayerPhoto } from "@/components/PlayerPhoto";
import { positionName } from "@/lib/players";

type Profile = inferRouterOutputs<AppRouter>["players"]["profile"];
type Pir = inferRouterOutputs<AppRouter>["pir"]["player"];
type Mate = Profile["teammates"][number];
interface Basic { id: string; name: string; number: string; position: string; teamColor: string | null }

const shortDate = (iso: string) => {
  const d = new Date(iso);
  return `${d.getDate()}/${d.getMonth() + 1}${d.getFullYear() !== new Date().getFullYear() ? ` -${String(d.getFullYear()).slice(2)}` : ""}`;
};
const pct = (w: number, m: number) => (m ? `${Math.round((w / m) * 100)}%` : "–");
const streakText = (s: Profile["records"]["currentStreak"]) =>
  !s ? "" : `${s.length} ${s.result === "V" ? (s.length === 1 ? "vinst" : "raka vinster") : s.result === "F" ? (s.length === 1 ? "förlust" : "raka förluster") : s.length === 1 ? "oavgjord" : "raka oavgjorda"}`;

function Stat({ label, value, sub, title }: { label: string; value: string | number; sub?: string; title?: string }) {
  return (
    <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-2 py-1.5 text-center" title={title ?? (label in STAT ? STAT[label as StatKey] : undefined)}>
      <p className="text-lg font-bold tabular-nums leading-tight">{value}</p>
      <p className="text-[10px] text-white/40">{label}</p>
      {sub && <p className="text-[9px] text-white/30">{sub}</p>}
    </div>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="border-t border-white/5 pt-3">
      <p className="text-xs font-semibold text-white/70">{title}</p>
      {hint && <p className="text-[10px] text-white/30 mb-1.5">{hint}</p>}
      <div className={hint ? "" : "mt-1.5"}>{children}</div>
    </section>
  );
}

function MateRow({ m }: { m: Mate }) {
  const color = m.winPct >= 60 ? "bg-emerald-500/70" : m.winPct >= 40 ? "bg-white/30" : "bg-red-500/60";
  return (
    <div className="flex items-center gap-2 text-[11px]">
      <span className="w-32 min-w-0 truncate text-white/80">{m.name}</span>
      <div className="flex-1 h-1.5 rounded-full bg-white/[0.06] overflow-hidden">
        <div className={`h-full ${color}`} style={{ width: `${m.winPct}%` }} />
      </div>
      <span className="w-9 text-right tabular-nums text-white/80">{m.winPct}%</span>
      <span className="w-16 text-right tabular-nums text-white/35" title="W-L-T">{wlt(m.wins, m.losses, m.draws)}</span>
    </div>
  );
}

/** Bäst/sämst bland dem med tillräckligt många matcher tillsammans. */
function bestWorst(list: Mate[], min: number, n: number) {
  const enough = list.filter((m) => m.matches >= min);
  const byPct = [...enough].sort((a, b) => b.winPct - a.winPct || b.matches - a.matches);
  const best = byPct.slice(0, n);
  const worst = byPct.slice(-n).reverse().filter((m) => !best.includes(m));
  return { best, worst, enough: enough.length };
}

export function PlayerProfileView({ player, all, period: initialPeriod = "season" }: { player: Basic; all: Basic[]; period?: PeriodPreset }) {
  // Matcher mot andra lag (beta): av som standard
  const features = useFeatures();
  const [includeExternal, setIncludeExternal] = useState(false);
  // Period som i Statistik (Säsong, Slutspel, Försäsong, Månad, Vecka, Totalt) – gäller profilen och jämförelsen
  const [period, setPeriod] = useState<PeriodPreset>(initialPeriod);
  const periods = trpc.score.config.getPeriods.useQuery(undefined, { staleTime: 10 * 60_000 });
  const range = periodRange(period, periods.data);
  const ext = { ...(features.opponents && includeExternal ? { includeExternal: true } : {}), ...range };
  // Säsong/Slutspel/Försäsong kräver datumen – hämta inte (och visa inte Totalt) innan de finns
  const ready = !["season", "playoff", "preseason"].includes(period) || !!periods.data;
  const profile = trpc.players.profile.useQuery({ id: player.id, ...ext }, { enabled: ready });
  const iceQ = trpc.scoreStats.iceTime.useQuery({ ...ext }, { staleTime: 60_000, enabled: ready });
  const ice = iceQ.data?.find((r) => r.id === player.id);
  const pir = trpc.pir.player.useQuery({ id: player.id });
  const [showAllMatches, setShowAllMatches] = useState(false);
  const [compareId, setCompareId] = useState("");
  const compare = trpc.players.profile.useQuery({ id: compareId, ...ext }, { enabled: !!compareId && ready });
  const comparePir = trpc.pir.player.useQuery({ id: compareId }, { enabled: !!compareId });
  const others = useMemo(() => all.filter((p) => p.id !== player.id).sort((a, b) => a.name.localeCompare(b.name, "sv")), [all, player.id]);

  const periodPicker = (
    <div className="flex flex-wrap gap-1">
      {PERIOD_OPTIONS.map((o) => (
        <button key={o.key} onClick={() => setPeriod(o.key)}
          className={`px-2.5 py-1 rounded-md text-[10px] font-medium border ${period === o.key ? "bg-[#0a7ea4] border-[#0a7ea4] text-white" : "bg-white/5 text-white/45 border-white/10"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
  // Huvud och PIR följer inte perioden (PIR är ett löpande betyg över all historik) – de ligger ovanför periodvalet
  const head = (
    <>
      <div className="flex gap-3 items-start">
        {/* Spelarens hockeykort (sparat eller standardkort i lagets färg) */}
        <CardThumb playerId={player.id} height={128} fallback={<PlayerPhoto playerId={player.id} width={72} editable={false} />} />
        <div className="min-w-0 flex-1">
          <p className="text-base font-bold truncate">{player.name}{player.number ? <span className="text-white/40 font-normal"> #{player.number}</span> : null}</p>
          <p className="text-[11px] text-white/45">
            {positionName(player.position)}
            {player.teamColor ? ` · ${teamName(player.teamColor === "green" ? "green" : "white")}` : ""}
          </p>
        </div>
      </div>
      {pir.data && <PirSection pir={pir.data} playerId={player.id} />}
    </>
  );
  if (periods.error && !ready) return <div className="space-y-3">{head}{periodPicker}<p className="text-xs text-red-300">Perioderna kunde inte hämtas</p></div>;
  if (!ready || profile.isLoading) return <div className="space-y-3">{head}{periodPicker}<div className="flex justify-center py-8"><Loader2 className="animate-spin text-white/40" /></div></div>;
  if (profile.error || !profile.data) return <div className="space-y-3">{head}<p className="text-xs text-red-300">Profilen kunde inte hämtas: {profile.error?.message}</p></div>;
  const p = profile.data;
  const t = p.totals;
  const points = t.goals + t.assists;
  const lines = bestWorst(p.linemates, 2, 3);
  const mates = bestWorst(p.teammates, 3, 3);
  const opps = bestWorst(p.opponents, 3, 3);
  const log = showAllMatches ? p.matchLog : p.matchLog.slice(0, 10);
  const other = compareId ? others.find((o) => o.id === compareId) : null;

  return (
    <div className="space-y-3">
      {head}
      {periodPicker}
      {features.opponents && (
        <button onClick={() => setIncludeExternal((v) => !v)} title="Ta med matcher mot andra lag i siffrorna (PIR räknar bara internmatcher)"
          className={`px-2.5 py-1 rounded-md text-[10px] font-medium border ${includeExternal ? "bg-sky-500/20 text-sky-200 border-sky-400/40" : "bg-white/5 text-white/45 border-white/10"}`}>
          {includeExternal ? "✓ " : ""}Inkl. externa matcher
        </button>
      )}
      {/* Form i perioden */}
      {p.form ? (
        <div className="space-y-1">
          <FormStrip form={p.form} className="justify-start" />
          {p.records.currentStreak && <p className="text-[10px] text-white/40">Just nu: {streakText(p.records.currentStreak)}</p>}
        </div>
      ) : (
        <p className="text-[11px] text-white/30 italic">{period === "all" ? "Inga godkända matcher än" : "Inga godkända matcher i perioden"}</p>
      )}

      {t.matches > 0 && (
        <>
          {/* Sammanfattning totalt */}
          <div className="grid grid-cols-5 gap-1.5">
            <Stat label="GP" value={t.matches} />
            <Stat label="G" value={t.goals} />
            <Stat label="A" value={t.assists} />
            <Stat label="P" value={points} sub={`${p.records.pointsPerMatch} P/GP`} />
            <Stat label="W%" value={pct(t.wins, t.matches)} sub={wlt(t.wins, t.losses, t.draws)} title="Andel vinster · W-L-T (vinster–förluster–oavgjorda)" />
          </div>

          {/* Rekord */}
          <Section title="Rekord">
            <div className="grid grid-cols-3 gap-1.5">
              <Stat
                label="Bästa match"
                value={p.records.bestMatch ? `${p.records.bestMatch.points} P` : "–"}
                sub={p.records.bestMatch ? `${p.records.bestMatch.goals}+${p.records.bestMatch.assists}, ${shortDate(p.records.bestMatch.date)}` : undefined}
              />
              <Stat label="Längsta vinstsvit" value={p.records.longestWinStreak} />
              <Stat label="Längst obesegrad" value={p.records.longestUnbeaten} sub="matcher i rad" />
            </div>
          </Section>

          {/* Speltid (uppskattad, totalt) */}
          {ice && ice.minutes > 0 && (
            <Section title="Speltid" hint="Uppskattad: samma regler som i Lineup, räknat på varje match utifrån uppställningen och matchens längd.">
              <div className="grid grid-cols-3 gap-1.5">
                <Stat label="TOI" value={formatMinutes(ice.minutes)} sub={`${ice.matches} GP`} />
                <Stat label="TOI/GP" value={`${ice.perMatch} min`} />
                <Stat label="P/60" value={ice.p60 ?? "–"} />
              </div>
              {ice.byPos.MV > 0 && (
                <div className="grid grid-cols-3 gap-1.5 mt-1.5">
                  <Stat label="TOI (G)" value={formatMinutes(ice.byPos.MV)} sub={`${ice.gkMatches} GP`} title="Speltid i mål" />
                  <Stat label="GAA" value={ice.ga60 ?? "–"} sub={`${Number.isInteger(ice.ga) ? ice.ga : ice.ga.toFixed(1)} GA`} />
                  <Stat label="SO" value={ice.shutouts} />
                </div>
              )}
              <div className="mt-2 space-y-1">
                <PositionSplit byPos={ice.byPos} total={ice.minutes} />
                <p className="text-[10px] text-white/45">
                  {(["MV", "B", "C", "F"] as const).filter((k) => ice.byPos[k]).map((k) => `${posLabel(k)} ${formatMinutes(ice.byPos[k])} (${Math.round((ice.byPos[k] / ice.minutes) * 100)} %)`).join(" · ")}
                </p>
              </div>
            </Section>
          )}

          {/* Kemi */}
          <Section title="Kemi" hint="Vinstprocent tillsammans. Stapeln: grön ≥ 60 %, röd < 40 %. W-L-T till höger.">
            <div className="space-y-3">
              {lines.enough > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] text-white/45 uppercase tracking-wider">{player.position === "MV" ? "Lagkamrater (målvakt)" : "Samma kedja / backpar"} – minst 2 matcher</p>
                  {[...lines.best, ...lines.worst].map((m) => <MateRow key={m.id} m={m} />)}
                </div>
              )}
              {mates.enough > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] text-white/45 uppercase tracking-wider">Bäst med i laget – minst 3 matcher</p>
                  {mates.best.map((m) => <MateRow key={m.id} m={m} />)}
                  {mates.worst.length > 0 && <p className="text-[10px] text-white/45 uppercase tracking-wider pt-1">Svårast med</p>}
                  {mates.worst.map((m) => <MateRow key={m.id} m={m} />)}
                </div>
              )}
              {opps.enough > 0 && (
                <div className="space-y-1">
                  <p className="text-[10px] text-white/45 uppercase tracking-wider">Vinner oftast mot – minst 3 matcher</p>
                  {opps.best.map((m) => <MateRow key={m.id} m={m} />)}
                  {opps.worst.length > 0 && <p className="text-[10px] text-white/45 uppercase tracking-wider pt-1">Svårast mot</p>}
                  {opps.worst.map((m) => <MateRow key={m.id} m={m} />)}
                </div>
              )}
              {lines.enough + mates.enough + opps.enough === 0 && <p className="text-[11px] text-white/30">För få matcher tillsammans med någon än.</p>}
            </div>
          </Section>

          {/* Matchlogg */}
          <Section title={`Matchlogg (${p.matchLog.length})`}>
            <div className="overflow-x-auto">
              <table className="w-full text-[11px] text-white/80">
                <thead className="text-white/40">
                  <tr>
                    <th className="text-left font-normal py-1">Datum</th>
                    <th className="text-left font-normal">Lag</th>
                    <th className="text-left font-normal">Pos</th>
                    <th className="text-right font-normal">Resultat</th>
                    <th className="text-right font-normal"><Abbr k="G" /></th>
                    <th className="text-right font-normal"><Abbr k="A" /></th>
                  </tr>
                </thead>
                <tbody>
                  {log.map((e) => (
                    <tr key={e.matchId} className="border-t border-white/5">
                      <td className="py-1 tabular-nums">{shortDate(e.date)}</td>
                      <td><span className={`inline-block w-2 h-2 rounded-full mr-1 ${e.team === "green" ? "bg-emerald-400" : "bg-white"}`} />{teamName(e.team === "green" ? "green" : "white")}</td>
                      <td title={positionName(e.position)}>{posLabel(e.position)}</td>
                      <td className="text-right tabular-nums">
                        <span className={`inline-block w-4 text-center rounded-[3px] mr-1 text-[9px] font-black ${e.result === "V" ? "bg-emerald-500/80 text-emerald-950" : e.result === "F" ? "bg-red-500/75 text-red-950" : "bg-white/25"}`}>{resultLabel(e.result)}</span>
                        {e.own}–{e.opp}
                      </td>
                      <td className="text-right tabular-nums">{e.goals || ""}</td>
                      <td className="text-right tabular-nums">{e.assists || ""}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {p.matchLog.length > 10 && (
              <button onClick={() => setShowAllMatches((v) => !v)} className="mt-1 text-[11px] text-sky-300/80 hover:text-sky-200">
                {showAllMatches ? "Visa färre" : `Visa alla ${p.matchLog.length}`}
              </button>
            )}
          </Section>
        </>
      )}

      {/* Jämför (inte i Min profil – där finns inga andra spelare) */}
      {others.length > 0 && (
      <Section title="Jämför med">
        <select
          value={compareId}
          onChange={(e) => setCompareId(e.target.value)}
          className="w-full bg-[#111] border border-white/10 rounded-lg px-2.5 py-2 text-sm text-white"
        >
          <option value="">Välj spelare …</option>
          {others.map((o) => <option key={o.id} value={o.id}>{o.name}{o.number ? ` #${o.number}` : ""}</option>)}
        </select>
        {compareId && compare.isLoading && <Loader2 className="animate-spin text-white/40 mt-2" />}
        {other && compare.data && (
          <CompareTable a={{ name: player.name, p, pir: pir.data ?? null }} b={{ id: other.id, name: other.name, p: compare.data, pir: comparePir.data ?? null }} />
        )}
      </Section>
      )}
    </div>
  );
}

function PirTile({ label, rating, trendLabel, matches, rank, confidence }: {
  label: string; rating: number; trendLabel: string | null; matches: number; rank: { rank: number; of: number } | null; confidence: number;
}) {
  const tone = rating >= 1050 ? "text-amber-300" : rating >= 1000 ? "text-white" : "text-sky-300/80";
  return (
    <div className="rounded-lg bg-white/[0.04] border border-white/[0.06] px-2.5 py-2">
      <p className="text-[10px] text-white/40">{label}</p>
      <p className={`text-xl font-bold tabular-nums leading-tight flex items-center gap-1 ${tone}`}>
        {rating}
        <TrendIcon trendLabel={trendLabel} matchesPlayed={matches} />
      </p>
      <p className="text-[10px] text-white/40">
        {rank ? `#${rank.rank} av ${rank.of}` : ""}{rank ? " · " : ""}{matches} matcher · säkerhet {Math.round(confidence * 100)}%
      </p>
    </div>
  );
}

function PirSection({ pir, playerId }: { pir: NonNullable<Pir>; playerId: string }) {
  const hasOut = pir.outfieldRating != null;
  const hasGk = pir.goalkeeperRating != null;
  const history = trpc.pir.history.useQuery({ id: playerId }, { staleTime: 60_000 });
  return (
    <section className="border-t border-white/5 pt-3">
      <p className="text-xs font-semibold text-white/70">PIR</p>
      <p className="text-[10px] text-white/30 mb-1.5">
        Player Impact Rating – 1000 är snittet. Pilen visar formen: de senaste 3 matcherna mot hur spelaren brukar prestera. Placering bland alla med betyg i samma roll.
      </p>
      {!hasOut && !hasGk ? (
        <p className="text-[11px] text-white/30">För få matcher för ett betyg än (minst 3 i en roll).</p>
      ) : (
        <div className={`grid gap-1.5 ${hasOut && hasGk ? "grid-cols-2" : "grid-cols-1"}`}>
          {hasOut && (
            <PirTile label="Utespelare" rating={pir.outfieldRating!} trendLabel={pir.outfieldTrendLabel} matches={pir.outfieldMatchesPlayed}
              rank={pir.outfieldRank} confidence={pir.outfieldConfidence} />
          )}
          {hasGk && (
            <PirTile label="Målvakt" rating={pir.goalkeeperRating!} trendLabel={pir.goalkeeperTrendLabel} matches={pir.goalkeeperMatchesPlayed}
              rank={pir.goalkeeperRank} confidence={pir.goalkeeperConfidence} />
          )}
        </div>
      )}
      {pir.adjustment !== 0 && (
        <p className="text-[10px] text-white/35 mt-1">Inklusive manuell justering {pir.adjustment > 0 ? "+" : ""}{pir.adjustment}.</p>
      )}
      <div className="mt-2">
        {history.isLoading ? (
          <div className="h-[120px] rounded-lg bg-white/[0.03] animate-pulse" aria-label="Laddar kurvan" />
        ) : history.data ? (
          <PirHistoryChart history={history.data} initialRole={!hasOut && hasGk ? "goalkeeper" : "outfield"} />
        ) : null}
      </div>
    </section>
  );
}

function CompareTable({ a, b }: { a: { name: string; p: Profile; pir: Pir | null }; b: { id: string; name: string; p: Profile; pir: Pir | null } }) {
  const row = (label: string, va: number, vb: number, fmt: (v: number) => string = String, higherIsBetter = true) => {
    const better = va === vb ? 0 : (va > vb) === higherIsBetter ? -1 : 1;
    return (
      <tr key={label} className="border-t border-white/5">
        <td className={`py-1 text-right tabular-nums ${better === -1 ? "text-emerald-300 font-semibold" : ""}`}>{fmt(va)}</td>
        <td className="text-center text-white/40 px-1 leading-tight" title={label in STAT ? STAT[label as StatKey] : undefined}>{label}</td>
        <td className={`tabular-nums ${better === 1 ? "text-emerald-300 font-semibold" : ""}`}>{fmt(vb)}</td>
      </tr>
    );
  };
  const winPct = (p: Profile) => (p.totals.matches ? Math.round((p.totals.wins / p.totals.matches) * 100) : 0);
  // Tillsammans i samma lag, och mot varandra (ur a:s perspektiv)
  const together = a.p.teammates.find((m) => m.id === b.id);
  const against = a.p.opponents.find((m) => m.id === b.id);
  return (
    <div className="mt-2">
      {/* Fast tabellayout: får aldrig bli bredare än skärmen (mobil) */}
      <table className="w-full table-fixed text-[11px] text-white/80">
        <thead>
          <tr className="text-white/60">
            <th className="text-right font-semibold py-1 truncate">{a.name}</th>
            <th className="w-[26%]" />
            <th className="text-left font-semibold truncate">{b.name}</th>
          </tr>
        </thead>
        <tbody>
          {row("GP", a.p.totals.matches, b.p.totals.matches)}
          {row("G", a.p.totals.goals, b.p.totals.goals)}
          {row("A", a.p.totals.assists, b.p.totals.assists)}
          {row("P/GP", a.p.records.pointsPerMatch, b.p.records.pointsPerMatch)}
          {row("W%", winPct(a.p), winPct(b.p), (v) => `${v}%`)}
          {row("Längsta vinstsvit", a.p.records.longestWinStreak, b.p.records.longestWinStreak)}
          {a.pir?.outfieldRating != null && b.pir?.outfieldRating != null && row("PIR ute", a.pir.outfieldRating, b.pir.outfieldRating)}
          {a.pir?.goalkeeperRating != null && b.pir?.goalkeeperRating != null && row("PIR målvakt", a.pir.goalkeeperRating, b.pir.goalkeeperRating)}
          <tr className="border-t border-white/5">
            <td className="py-1"><FormStrip form={a.p.form} size="xs" className="flex-wrap" /></td>
            <td className="text-center text-white/40 px-1">Form</td>
            <td><FormStrip form={b.p.form} size="xs" className="justify-start flex-wrap" /></td>
          </tr>
        </tbody>
      </table>
      {together && (
        <p className="text-[10px] text-white/40 mt-1.5">
          I samma lag: {together.matches} matcher, {together.winPct}% vinster ({wlt(together.wins, together.losses, together.draws)}).
        </p>
      )}
      {against && (
        <p className="text-[10px] text-white/40">
          Mot varandra: {a.name} har {wlt(against.wins, against.losses, against.draws)} (W-L-T) på {against.matches} matcher.
        </p>
      )}
    </div>
  );
}
