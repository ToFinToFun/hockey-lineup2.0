/**
 * Matchens stjärnor per spelare: hur många ★★★, ★★ och ★ var och en fått.
 * Samma stjärnor som i matchrapporten – de sparade om de finns, annars de
 * automatiska (starsOfGame). Motståndarnas spelare räknas inte.
 */
import { starCandidates, autoStars, starCounts as countsOf } from "../client/src/lib/starsOfGame";
import { isOpponentPlayerId } from "../shared/matchSetup";

export interface StarCount { key: string; name: string; number: string; team: "white" | "green"; stars3: number; stars2: number; stars1: number; total: number; points: number }

type MatchLike = {
  id: number; teamWhiteScore: number; teamGreenScore: number;
  goalHistory: unknown; lineup: unknown; report?: { stars?: string[] } | null;
};

/** Stjärnorna i en match (nycklar, ★★★ först) */
export function starsOfMatch(m: MatchLike) {
  const cands = starCandidates({
    teamWhiteScore: m.teamWhiteScore, teamGreenScore: m.teamGreenScore,
    goalHistory: (m.goalHistory ?? []) as never, lineup: m.lineup as never,
  });
  const saved = m.report?.stars?.filter((k) => cands.some((c) => c.key === k));
  const keys = saved && saved.length === 3 ? saved : autoStars(cands, m.id);
  return keys.map((k) => cands.find((c) => c.key === k)).filter(Boolean) as ReturnType<typeof starCandidates>;
}

/** Stjärnor per spelare, flest först (★★★ = 3 poäng, ★★ = 2, ★ = 1) */
export function starCounts(matches: MatchLike[]): StarCount[] {
  const by = new Map<string, StarCount>();
  for (const m of matches) {
    const list = starsOfMatch(m);
    const n = countsOf(list);
    list.forEach((c, i) => {
      if (isOpponentPlayerId(c.key)) return;
      const s = by.get(c.key) ?? { key: c.key, name: c.name, number: c.number, team: c.team, stars3: 0, stars2: 0, stars1: 0, total: 0, points: 0 };
      if (n[i] === 3) s.stars3++; else if (n[i] === 2) s.stars2++; else s.stars1++;
      s.total++;
      s.points += n[i];
      by.set(c.key, s);
    });
  }
  return [...by.values()].sort((a, b) => b.points - a.points || b.stars3 - a.stars3 || b.total - a.total);
}

type DatedMatch = MatchLike & { matchStartTime?: Date | string | null; matchEndTime?: Date | string | null; createdAt?: Date | string | null };
const timeOf = (m: DatedMatch) => new Date((m.matchStartTime ?? m.matchEndTime ?? m.createdAt ?? 0) as string).getTime();

/** Varje spelares snittpoäng för stjärnorna i matcherna före den här (för viktade stjärnor). */
export function usualStarScores(matches: DatedMatch[], matchId: number): Record<string, number> {
  const me = matches.find((m) => m.id === matchId);
  if (!me) return {};
  const before = matches.filter((m) => m.id !== matchId && timeOf(m) < timeOf(me));
  const sum = new Map<string, { s: number; n: number }>();
  for (const m of before) {
    for (const c of starCandidates({ teamWhiteScore: m.teamWhiteScore, teamGreenScore: m.teamGreenScore, goalHistory: (m.goalHistory ?? []) as never, lineup: m.lineup as never })) {
      const x = sum.get(c.key) ?? { s: 0, n: 0 };
      x.s += c.score; x.n++;
      sum.set(c.key, x);
    }
  }
  return Object.fromEntries([...sum].map(([k, x]) => [k, x.s / x.n]));
}
