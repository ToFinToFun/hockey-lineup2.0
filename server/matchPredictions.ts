/**
 * Sparade vinstchanser per match (bara styrelsen). Sparas när matchen sparas och
 * ändras aldrig, så att man i efterhand ser hur bra prognosen stämde även om
 * vikterna ändras. Äldre matcher räknas ut i efterhand och märks backfilled.
 */
import { matchPredictions } from "../drizzle/schema";
import { getDb } from "./db";
import { predictFromEarlier } from "./pir";
import { loadPirConfig } from "./pirConfig";
import { getAllMatchesIncludingUnreviewed, getAllMatchResults } from "./scoreDb";

/** Spara chansen för en nyss spelad match. Får aldrig stoppa att matchen sparas. */
export async function saveMatchPrediction(matchId: number): Promise<void> {
  try {
    const db = await getDb();
    const match = (await getAllMatchesIncludingUnreviewed()).find((m) => m.id === matchId);
    if (!db || !match || match.opponentId != null) return;
    const { weights, adjustments } = await loadPirConfig();
    const p = predictFromEarlier(match, await getAllMatchResults(), { weights, adjustments });
    if (p) await db.insert(matchPredictions).ignore().values({ matchId, whiteWin: p.pWhite, coverage: p.coverage });
  } catch (err) {
    console.error("[prognos] kunde inte sparas:", err);
  }
}

/** Räkna ut chansen i efterhand för godkända internmatcher som saknar den. Ger antalet nya. */
export async function backfillMatchPredictions(): Promise<number> {
  const db = await getDb();
  if (!db) return 0;
  const { weights } = await loadPirConfig();
  const matches = await getAllMatchResults();
  const have = new Set((await db.select({ id: matchPredictions.matchId }).from(matchPredictions)).map((r) => r.id));
  let added = 0;
  for (const match of matches) {
    if (have.has(match.id)) continue;
    // Utan dagens manuella justeringar: de kan bygga på hur matcherna gick
    const p = predictFromEarlier(match, matches, { weights });
    if (!p) continue;
    await db.insert(matchPredictions).ignore().values({ matchId: match.id, whiteWin: p.pWhite, coverage: p.coverage, backfilled: true });
    added++;
    await new Promise<void>((r) => setImmediate(r)); // släpp fram andra förfrågningar
  }
  return added;
}

/** Godkända internmatcher med sparad chans, senaste först. */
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
