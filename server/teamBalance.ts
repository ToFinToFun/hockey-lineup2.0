/**
 * Autodela jämna lag (Lineup → kugghjulet).
 *
 * Utgår från uppställningen som den är och byter spelare mellan lagen tills
 * prognosen ligger så nära 50/50 som går:
 *  - bara spelare som redan står i laget (de anmälda), lika många i varje lag,
 *  - byten sker på samma sorts plats: målvakt–målvakt, back–back, center–center, ytter–ytter,
 *  - C och A byter aldrig lag,
 *  - waivers (inget lag i spelarkortet) byts först; ett byte som flyttar en spelare med
 *    lag Vita/Gröna från sitt lag görs bara om det ger minst 1,5 procentenheter närmare
 *    50/50 per sådan spelare (två spelare = 3 procentenheter).
 * Prognosen är densamma som i Lineup (server/matchModel.ts).
 */
import { isTeamAWhite } from "../shared/teams";
import { getRegistryMap } from "./playersDb";
import { lineupPredictor } from "./matchPredictions";

/** Så mycket närmare 50/50 (andel) som krävs per spelare som flyttas från sin lagfärg (ett byte = två spelare = 3 procentenheter) */
export const BREAK_GAIN = 0.015;
const MAX_SWAPS = 8;

export interface BalanceSwap { slotA: string; slotB: string; idA: string; idB: string }
export interface BalanceResult { before: number; after: number; swaps: BalanceSwap[] }

/** Sorts plats utan lag: gk, def, c eller w (ytter). Null = byts inte. */
export function slotKind(slot: string): string | null {
  if (slot.includes("-gk-")) return "gk";
  if (slot.includes("-def-")) return "def";
  if (slot.includes("-fwd-")) return slot.endsWith("-c") ? "c" : "w";
  return null;
}

/**
 * Bästa bytena (girigt, ett i taget). `predict` ger Vitas/lag A:s vinstchans för en uppställning,
 * `home(id)` spelarens lag i spelarkortet ("a"/"b"; undefined = waivers).
 */
export function findBalance(
  slots: Record<string, string>,
  locked: Set<string>,
  home: (id: string) => "a" | "b" | undefined,
  predict: (slots: Record<string, string>) => number | null,
): BalanceResult | null {
  const before = predict(slots);
  if (before == null) return null;
  const breaks = (s: Record<string, string>) =>
    Object.entries(s).filter(([slot, id]) => { const h = home(id); return h && !slot.startsWith(`team-${h}-`); }).length;
  const cost = (p: number, s: Record<string, string>) => Math.abs(p - 0.5) + BREAK_GAIN * breaks(s);

  let cur = { ...slots };
  let p = before;
  let best = cost(p, cur);
  const swaps: BalanceSwap[] = [];
  for (let n = 0; n < MAX_SWAPS; n++) {
    let pick: { s: Record<string, string>; p: number; c: number; swap: BalanceSwap } | null = null;
    const aSlots = Object.keys(cur).filter((s) => s.startsWith("team-a-") && slotKind(s) && !locked.has(cur[s]));
    const bSlots = Object.keys(cur).filter((s) => s.startsWith("team-b-") && slotKind(s) && !locked.has(cur[s]));
    for (const a of aSlots) for (const b of bSlots) {
      if (slotKind(a) !== slotKind(b)) continue;
      const s = { ...cur, [a]: cur[b], [b]: cur[a] };
      const q = predict(s);
      if (q == null) continue;
      const c = cost(q, s);
      if (c < (pick?.c ?? best) - 1e-9) pick = { s, p: q, c, swap: { slotA: a, slotB: b, idA: cur[a], idB: cur[b] } };
    }
    if (!pick) break;
    cur = pick.s; p = pick.p; best = pick.c;
    // Samma två platser bytta två gånger = inget byte
    const back = swaps.findIndex((w) => w.slotA === pick!.swap.slotA && w.slotB === pick!.swap.slotB);
    if (back >= 0 && swaps[back].idA === pick.swap.idB) swaps.splice(back, 1);
    else swaps.push(pick.swap);
  }
  return { before, after: p, swaps };
}

/** Jämna lag för uppställningen i Lineup. Chanserna gäller lag A. */
export async function balanceLineup(slots: Record<string, string>, teamAName: string, locked: string[]): Promise<BalanceResult | null> {
  const registry = await getRegistryMap();
  const aWhite = isTeamAWhite(teamAName);
  const home = (id: string) => {
    const t = registry.get(id)?.teamColor;
    return t === "white" ? (aWhite ? "a" : "b") : t === "green" ? (aWhite ? "b" : "a") : undefined;
  };
  const model = await lineupPredictor(teamAName);
  const predict = (s: Record<string, string>) => {
    const r = model(s);
    return r ? (aWhite ? r.whiteWin : 1 - r.whiteWin) : null;
  };
  return findBalance(slots, new Set(locked), home, predict);
}
