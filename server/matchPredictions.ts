/**
 * Matchprognosen mot databasen (bara de som får se PIR). Prognosen sparas när
 * matchen sparas och ändras aldrig, så att man ser hur bra den stämde även om
 * modellen ändras. Äldre matcher räknas ut i efterhand och märks backfilled.
 * Själva modellen: matchModel.ts.
 */
import { pirThresholds } from "../shared/pirThresholds";
import { matchPredictions, type MatchResult } from "../drizzle/schema";
import { getDb } from "./db";
import { trainMatchModel, type MatchModel, type ModelMatch } from "./matchModel";
import { loadPirConfig } from "./pirConfig";
import { getAllMatchesIncludingUnreviewed, getAllMatchResults, refreshMatchCacheVersion } from "./scoreDb";

type Lineup = { teamAName?: string; lineup?: ModelMatch["slots"] } | null | undefined;

function toModel(m: MatchResult): ModelMatch {
  const l = m.lineup as Lineup;
  return { id: m.id, date: m.matchEndTime, diff: m.teamWhiteScore - m.teamGreenScore, slots: l?.lineup ?? {}, teamAName: l?.teamAName };
}

const options = () => ({ minMatches: pirThresholds().backtestWarmup, minPlayerMatches: pirThresholds().minMatchesShow });

/** Prognosen för en match med bara det som spelats före den. */
export function predictFromEarlier(match: ModelMatch, matches: ModelMatch[]) {
  const earlier = matches.filter((m) => m.id !== match.id && m.date < match.date);
  return trainMatchModel(earlier, options())?.predict(match.slots, match.teamAName) ?? null;
}

let cache: { key: string; model: MatchModel | null } | null = null;

/** Prognosen för laget som visas i Lineup just nu (alla godkända internmatcher). */
export async function predictLineup(slots: Record<string, string>, teamAName: string) {
  await loadPirConfig();
  const opts = options();
  const key = `${await refreshMatchCacheVersion()}:${JSON.stringify(opts)}`;
  if (cache?.key !== key) cache = { key, model: trainMatchModel((await getAllMatchResults()).map(toModel), opts) };
  return cache.model?.predict(Object.fromEntries(Object.entries(slots).map(([s, id]) => [s, { id }])), teamAName) ?? null;
}

/** Spara prognosen för en nyss spelad match. Får aldrig stoppa att matchen sparas. */
export async function saveMatchPrediction(matchId: number): Promise<void> {
  try {
    const db = await getDb();
    const match = (await getAllMatchesIncludingUnreviewed()).find((m) => m.id === matchId);
    if (!db || !match || match.opponentId != null) return;
    await loadPirConfig();
    const p = predictFromEarlier(toModel(match), (await getAllMatchResults()).map(toModel));
    if (p) await db.insert(matchPredictions).ignore().values({ matchId, ...p });
  } catch (err) {
    console.error("[prognos] kunde inte sparas:", err);
  }
}

/** Räkna ut prognosen i efterhand för godkända internmatcher som saknar den. Ger antalet nya. */
export async function backfillMatchPredictions(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  await loadPirConfig();
  const matches = (await getAllMatchResults()).map(toModel);
  const have = new Set((await db.select({ id: matchPredictions.matchId }).from(matchPredictions)).map((r) => r.id));
  let added = 0;
  for (const match of matches) {
    if (have.has(match.id)) continue;
    const p = predictFromEarlier(match, matches);
    if (!p) continue;
    await db.insert(matchPredictions).ignore().values({ matchId: match.id, ...p, backfilled: true });
    added++;
    await new Promise<void>((r) => setImmediate(r)); // släpp fram andra förfrågningar
  }
  return added;
}

/** Godkända internmatcher med sparad prognos, senaste först. */
export async function listMatchPredictions() {
  const db = await getDb();
  if (!db) return [];
  const saved = new Map((await db.select().from(matchPredictions)).map((r) => [r.matchId, r]));
  return (await getAllMatchResults())
    .flatMap((m) => {
      const p = saved.get(m.id);
      if (!p) return [];
      return [{
        matchId: m.id, date: m.matchStartTime ?? m.matchEndTime, white: m.teamWhiteScore, green: m.teamGreenScore,
        whiteWin: p.whiteWin, coverage: p.coverage, backfilled: p.backfilled,
      }];
    })
    .sort((a, b) => b.date.getTime() - a.date.getTime());
}
