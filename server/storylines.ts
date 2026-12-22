/**
 * "Värt att skriva om" – händelser i en match som statistiken kan peka ut, som
 * underlag till Stålbladet (Statistik → Export). Bara sådant som går att räkna
 * fram ur matcherna, och bara det positiva: ingen hängs ut för måltorka eller förluster.
 *
 * Matcherna ska vara äldst först och omfatta säsongen fram till perioden, så att
 * "första för säsongen" och "före kvällen" räknas rätt. Gäller bara internmatcher
 * (Vita mot Gröna).
 */
import { teamName, type TeamKey } from "../shared/teams";
import type { ExportMatch } from "./statsExport";

const other = (k: TeamKey): TeamKey => (k === "white" ? "green" : "white");
const shirt = (k: TeamKey) => (k === "white" ? "vitt" : "grönt");
/** 1:a, 2:a, 3:e … 11:e, 12:e, 21:a */
export const ordinal = (n: number) => `${n}:${(n % 10 === 1 || n % 10 === 2) && n % 100 !== 11 && n % 100 !== 12 ? "a" : "e"}`;
const score = (w: number, g: number) => `${w}–${g}`;
const min = (m: number | null) => (m != null ? `${m}′` : null);

interface PlayerSoFar { matches: number; goals: number; hattricks: number; byTeam: Record<TeamKey, number> }

export function matchStorylines(matches: ExportMatch[]): Map<number, string[]> {
  const out = new Map<number, string[]>();
  const players = new Map<string, PlayerSoFar>();
  const goalies = new Set<string>(); // har hållit nollan tidigare
  let internal = 0, oneGoal = 0, biggestMargin = 0;

  for (const m of matches) {
    if (m.opponent) continue;
    const lines: string[] = [];
    internal++;
    const margin = Math.abs(m.white - m.green);
    const winner: TeamKey | null = m.white > m.green ? "white" : m.green > m.white ? "green" : null;

    // Spelarna i matchen och vilket lag de spelade i
    const roster = new Map<string, TeamKey>();
    const keepers: Array<{ name: string; team: TeamKey }> = [];
    for (const k of ["white", "green"] as const) for (const l of m.teams[k]) for (const p of l.players) {
      if (!p.name) continue;
      roster.set(p.name, k);
      if (p.pos === "G") keepers.push({ name: p.name, team: k });
    }
    const goalsBy = new Map<string, number>();
    for (const g of m.goals) if (g.scorer) goalsBy.set(g.scorer, (goalsBy.get(g.scorer) ?? 0) + 1);
    const before = (n: string): PlayerSoFar => players.get(n) ?? { matches: 0, goals: 0, hattricks: 0, byTeam: { white: 0, green: 0 } };

    // Hattrick (och om målen kom i följd)
    for (const [name, n] of goalsBy) {
      if (n < 3) continue;
      const idx = m.goals.map((g, i) => (g.scorer === name ? i : -1)).filter((i) => i >= 0);
      const straight = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
      const mins = idx.map((i) => min(m.goals[i].minute));
      const when = mins.every(Boolean) ? ` (${mins.join(", ")})` : "";
      const prev = before(name).hattricks;
      lines.push(`${name}: ${n === 3 ? "hattrick" : `${n} mål`}${straight ? `, ${n} raka mål${when}` : when}${prev === 0 ? " – första hattricket för säsongen" : ` – ${ordinal(prev + 1)} hattricket för säsongen`}`);
    }

    // Genombrott: första målet för säsongen, eller flera mål efter en lång väntan
    for (const [name, n] of goalsBy) {
      const p = before(name);
      if (p.matches < 3) continue;
      if (p.goals === 0) lines.push(`${name}: första målet för säsongen${n > 1 ? ` (${n} mål)` : ""}, i ${ordinal(p.matches + 1)} matchen`);
      else if (n >= 2 && p.goals <= 1) lines.push(`${name}: ${n} mål, efter ${p.goals} mål på ${p.matches} matcher före kvällen`);
    }

    // Raka mål av ett lag (minst 4) – lagets längsta svit i matchen
    type Run = { team: TeamKey; n: number; from: string; to: string };
    let run = null as Run | null;
    const best: Partial<Record<TeamKey, Run>> = {};
    let w = 0, g = 0;
    for (const goal of m.goals) {
      const pre = score(w, g);
      if (goal.team === "white") w++; else g++;
      const prev: Run | null = run;
      run = prev && prev.team === goal.team ? { team: prev.team, n: prev.n + 1, from: prev.from, to: score(w, g) } : { team: goal.team, n: 1, from: pre, to: score(w, g) };
      if (run.n > (best[run.team]?.n ?? 0)) best[run.team] = run;
    }
    for (const r of Object.values(best)) if (r.n >= 4) lines.push(`${teamName(r.team)} gjorde ${r.n} raka mål (från ${r.from} till ${r.to})`);

    // Vändningar och upphämtningar
    for (const k of ["white", "green"] as const) {
      let us = 0, them = 0, worst = 0, worstAt = "", after = "";
      let ww = 0, gg = 0;
      for (const goal of m.goals) {
        if (goal.team === "white") ww++; else gg++;
        if (goal.team === k) us++; else them++;
        if (us - them < worst) { worst = us - them; worstAt = score(ww, gg); after = ""; }
        if (worst < 0 && them - us === 1 && !after) after = score(ww, gg);
      }
      const deficit = -worst;
      if (winner === k && deficit >= 2) lines.push(`${teamName(k)} vände från ${worstAt} till vinst`);
      else if (!winner && deficit >= 2) lines.push(`${teamName(k)} hämtade upp från ${worstAt} till ${score(m.white, m.green)}`);
      else if (winner === other(k) && deficit >= 3 && after) lines.push(`${teamName(k)} reducerade från ${worstAt} till ${after}`);
    }

    // Avgjord med ett mål
    if (margin === 1) {
      oneGoal++;
      lines.push(`Avgjord med ett mål – ${oneGoal === 1 ? "första" : ordinal(oneGoal)} matchen för säsongen som avgjorts så, av ${internal}`);
    }

    // Sent matchvinnande mål (de sista tio minuterna)
    const gwg = m.goals.find((x) => x.gwg);
    if (gwg?.minute != null && m.minutes > 0 && gwg.minute > m.minutes - 10) lines.push(`Matchvinnande mål i ${gwg.minute}′ av ${gwg.scorer || teamName(gwg.team)} (${gwg.score})`);

    // Största segern hittills
    if (margin >= 5 && internal > 5 && margin > biggestMargin) lines.push(`Säsongens största seger hittills (${score(m.white, m.green)})`);

    // Nolla
    for (const k of keepers) {
      const against = k.team === "white" ? m.green : m.white;
      if (against !== 0) continue;
      lines.push(`${k.name}: nolla${goalies.has(k.name) ? "" : " – första nollan för säsongen"}`);
    }

    // Byte av lag: första matchen i den andra tröjan efter minst tre i den vanliga
    for (const [name, k] of roster) {
      const p = before(name);
      if (p.byTeam[k] === 0 && p.byTeam[other(k)] >= 3) lines.push(`${name} spelade i ${shirt(k)} för första gången för säsongen (${p.byTeam[other(k)]} matcher i ${shirt(other(k))} före)`);
    }

    out.set(m.id, lines);

    // Uppdatera läget efter matchen
    for (const [name, k] of roster) {
      const p = before(name);
      const n = goalsBy.get(name) ?? 0;
      players.set(name, { matches: p.matches + 1, goals: p.goals + n, hattricks: p.hattricks + (n >= 3 ? 1 : 0), byTeam: { ...p.byTeam, [k]: p.byTeam[k] + 1 } });
    }
    for (const [name, n] of goalsBy) if (!roster.has(name)) {
      const p = before(name); // målskytt utan plats i uppställningen
      players.set(name, { ...p, goals: p.goals + n, hattricks: p.hattricks + (n >= 3 ? 1 : 0) });
    }
    for (const k of keepers) if ((k.team === "white" ? m.green : m.white) === 0) goalies.add(k.name);
    biggestMargin = Math.max(biggestMargin, margin);
  }
  return out;
}
