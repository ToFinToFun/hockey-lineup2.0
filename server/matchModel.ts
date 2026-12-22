/**
 * Spelarvärden och matchprognos – samma uträkning för PIR (pir.ts) och prognosen.
 *
 * Spelarens värden (från alla matcher som lärs in):
 *   Anfall:   poäng (mål + assist) per hel match på isen, omräknat till mål. Den som
 *             spelat lite dras mot snittet för sin position (back eller forward/center).
 *   Försvar:  backar och målvakter – insläppta mål mot vad motståndarnas skyttar brukar
 *             göra, jämfört med det egna lagets snitt (annars skulle alla i laget som
 *             vinner mest se bra ut).
 *   Plus/minus: lagets målskillnad mot väntat när spelaren är med (bara i PIR).
 *
 * Prognosen: lagets väntade mål = varje utespelares anfall × speltid (som i Lineup);
 *   motståndarnas mål justeras efter målvakten (full vikt) och backarna (lätt).
 *   - Under positionens snitt drar bara ner till hälften (DOWN).
 *   - Spelare på en annan position än sin egen räknas lite svagare (OFF_POSITION).
 *   - Nya spelare (färre än NEW_MATCHES matcher) börjar under snittet (NEW_PLAYER).
 *   - Speltid utöver spelarens vanliga ger inga fler poäng, och laget släpper in lite mer.
 *   Vinstchans = hur ofta skillnaden i väntade mål räcker, med normal slump i en match.
 *
 * Talen är valda efter test på hösten 2026 (24 matcher), där varje version prövades
 * både med bara tidigare matcher och med alla andra matcher; bara det som blev bättre
 * i båda behölls. Lagresultatet (vem som vann) används inte – det gynnade Vitas spelare.
 * Matchens längd räknas inte: 45-minutersmatcherna har nästan lika många mål.
 */
import { iceTimeBySlot, slotKind } from "../shared/iceTime";
import { isTeamAWhite } from "../shared/teams";
import type { MatchResult } from "../drizzle/schema";

/** Höj när uträkningen ändras: matcher uträknade i efterhand räknas då om */
export const MODEL_VERSION = 4;

/** En assist jämfört med ett mål */
const ASSIST = 1;
/** Så många hela matcher på isen väger positionens snitt i en spelares anfall */
const RATE_PRIOR = 2;
/** Så många hela matcher väger lagets snitt i försvaret (backar och målvakter) */
const DEFENSE_PRIOR = 2;
/** Försvarets vikt i prognosen */
const GOALIE_WEIGHT = 1;
const BACK_WEIGHT = 0.25;
/** Under positionens snitt räknas så stor del av skillnaden */
const DOWN = 0.5;
/** Mål per hel match som en spelare på fel position kostar */
const OFF_POSITION = 0.5;
/** Nya spelare: så stor del av snittet de börjar under, och hur många matcher det gäller */
const NEW_PLAYER = 0.3;
const NEW_MATCHES = 3;
/** Plus/minus: hur många hela matcher lagets snitt väger */
const PLUS_MINUS_PRIOR = 4;
/** Slumpen i en matchs målskillnad (standardavvikelse i mål, uppmätt 4,8) */
const SPREAD = 5;

export type ModelSlot = { id?: string; position?: string | null } | null | undefined;
type Slots = Record<string, ModelSlot>;
export interface ModelMatch {
  id: number;
  date: Date;
  white: number;
  green: number;
  slots: Slots;
  teamAName?: string | null;
  goals: Array<{ scorerId?: string | null; assistId?: string | null; other?: string | null }>;
}
/** Sparad match → modellens format (uppställningens spelare har id och position). */
export function toModelMatch(m: MatchResult): ModelMatch {
  const l = m.lineup as { teamAName?: string; lineup?: Slots } | null;
  return {
    id: m.id, date: new Date((m.matchStartTime ?? m.matchEndTime ?? m.createdAt) as unknown as string), white: m.teamWhiteScore, green: m.teamGreenScore,
    slots: l?.lineup ?? {}, teamAName: l?.teamAName, goals: (m.goalHistory as ModelMatch["goals"] | null) ?? [],
  };
}
type Pos = "MV" | "B" | "F";
interface OnIce { id: string; white: boolean; pos: Pos; share: number; offPosition: boolean }

const groupOf = (position: string | null | undefined): Pos | null =>
  position === "MV" ? "MV" : position === "B" ? "B" : position === "C" || position === "F" || position === "LW" || position === "RW" ? "F" : null;

/** Spelarna med andel av matchen på isen. Null om ett lag är tomt. */
function onIce(slots: Slots, teamAName?: string | null): OnIce[] | null {
  const out: OnIce[] = [];
  const aWhite = isTeamAWhite(teamAName);
  for (const team of ["a", "b"] as const) {
    const filled = Object.keys(slots).filter((s) => slots[s]?.id && slotKind(s)?.team === team);
    if (!filled.length) return null;
    const share = iceTimeBySlot(filled, 1);
    for (const s of filled) {
      const k = slotKind(s)!.pos;
      const pos: Pos = k === "C" ? "F" : k;
      const own = groupOf(slots[s]!.position);
      // Utespelare på en annan position än sin egen (målvaktsplatsen räknas inte)
      const offPosition = pos !== "MV" && own !== null && own !== pos;
      out.push({ id: slots[s]!.id!, white: (team === "a") === aWhite, pos, share: share.get(s) ?? 0, offPosition });
    }
  }
  return out;
}

/** Normalfördelningens fördelningsfunktion (Abramowitz & Stegun 7.1.26, fel < 1e-6). */
function normalCdf(z: number): number {
  const u = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * u);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-u * u);
  return z >= 0 ? 0.5 + erf / 2 : 0.5 - erf / 2;
}

/** Summa och speltid, för snitt som dras mot ett grundvärde */
class Rate {
  private sum = new Map<string, number>();
  private time = new Map<string, number>();
  add(key: string, value: number, time: number) {
    this.sum.set(key, (this.sum.get(key) ?? 0) + value);
    this.time.set(key, (this.time.get(key) ?? 0) + time);
  }
  get(key: string, base = 0, prior = 0) {
    const time = (this.time.get(key) ?? 0) + prior;
    return time > 0 ? ((this.sum.get(key) ?? 0) + prior * base) / time : base;
  }
  has(key: string) { return this.time.has(key); }
}

export interface MatchPrediction {
  /** Vitas vinstchans, 0–1 */
  whiteWin: number;
  /** Andel spelare med tillräckligt många matcher, 0–1 */
  coverage: number;
  whiteGoals: number;
  greenGoals: number;
}

/** En spelares värden i en roll, i mål per match (vid spelarens vanliga speltid). */
export interface PlayerValue {
  id: string;
  role: "goalkeeper" | "outfield";
  /** Position som spelaren oftast haft i rollen */
  pos: Pos;
  matches: number;
  /** Poäng över positionens snitt */
  attack: number;
  /** Färre insläppta än väntat (plus = bra) */
  defense: number;
  /** Lagets målskillnad mot väntat när spelaren är med */
  plusMinus: number;
  /** Samma delar match för match (äldst först), för formen */
  perMatch: Array<{ matchId: number; attack: number; defense: number; plusMinus: number }>;
}

export interface MatchModel {
  /** Null om ett lag är tomt. */
  predict(slots: Slots, teamAName?: string | null): MatchPrediction | null;
  /** Spelarnas värden per roll ("id" för utespelare, "id#gk" för målvakter). */
  players(): Map<string, PlayerValue>;
}

/** Lär upp modellen. Null om det finns färre matcher än minMatches. */
export function trainMatchModel(matches: ModelMatch[], opts: { minMatches: number; minPlayerMatches: number }): MatchModel | null {
  const player = new Rate();
  const position = new Rate();
  const played = new Map<string, number>();
  const usual = new Rate(); // vanlig andel av matchen på isen
  const iceByMatch: Array<{ m: ModelMatch; ice: OnIce[]; points: Map<string, number> }> = [];
  let goals = 0, value = 0;
  for (const m of [...matches].sort((a, b) => a.date.getTime() - b.date.getTime())) {
    const ice = onIce(m.slots, m.teamAName);
    if (!ice) continue;
    const points = new Map<string, number>();
    const give = (id: string | null | undefined, v: number) => { if (id) points.set(id, (points.get(id) ?? 0) + v); };
    for (const g of m.goals) {
      if (g.other === "Självmål") continue;
      give(g.scorerId, 1);
      give(g.assistId, ASSIST);
      if (g.scorerId) goals++;
      value += (g.scorerId ? 1 : 0) + (g.assistId ? ASSIST : 0);
    }
    iceByMatch.push({ m, ice, points });
    for (const p of ice) {
      played.set(p.id, (played.get(p.id) ?? 0) + 1);
      if (p.pos === "MV") continue;
      usual.add(p.id, p.share, 1);
      player.add(p.id, points.get(p.id) ?? 0, p.share);
      position.add(p.pos, points.get(p.id) ?? 0, p.share);
    }
  }
  if (iceByMatch.length < Math.max(1, opts.minMatches)) return null;
  const toGoals = value > 0 ? goals / value : 1; // assistpoängen räknas om så att summan blir mål

  /** Positionens snitt och spelarens takt, i mål per hel match på isen */
  const posAvg = (pos: Pos) => position.get(pos) * toGoals;
  const rate = (id: string, pos: Pos) => player.get(id, position.get(pos), RATE_PRIOR) * toGoals;
  /** Väntade mål per lag utifrån spelarnas takt (utan justeringar) – grunden för försvar och plus/minus */
  const raw = (ice: OnIce[]) => {
    const sum = { white: 0, green: 0 };
    for (const p of ice) if (p.pos !== "MV") sum[p.white ? "white" : "green"] += p.share * rate(p.id, p.pos);
    return sum;
  };

  // Insläppta och målskillnad mot väntat per lag och match, jämfört med lagfärgens snitt
  const over = iceByMatch.map(({ m, ice }) => {
    const e = raw(ice);
    return { conceded: { white: m.green - e.green, green: m.white - e.white }, diff: { white: (m.white - m.green) - (e.white - e.green), green: (m.green - m.white) - (e.green - e.white) } };
  });
  const colourMean = (f: (o: typeof over[number]) => number) => over.reduce((s, o) => s + f(o), 0) / Math.max(1, over.length);
  const concMean = { white: colourMean((o) => o.conceded.white), green: colourMean((o) => o.conceded.green) };
  const diffMean = { white: colourMean((o) => o.diff.white), green: colourMean((o) => o.diff.green) };

  const defense = new Rate(); // "id" = som back, "id#gk" = som målvakt; plus = släpper in fler
  const plusMinus = new Rate();
  const values = new Map<string, PlayerValue>();
  const value_ = (key: string, id: string, role: PlayerValue["role"]) =>
    values.get(key) ?? values.set(key, { id, role, pos: role === "goalkeeper" ? "MV" : "F", matches: 0, attack: 0, defense: 0, plusMinus: 0, perMatch: [] }).get(key)!;
  const posCount = new Map<string, { B: number; F: number }>();
  iceByMatch.forEach(({ m, ice, points }, i) => {
    const o = over[i];
    for (const p of ice) {
      const c = p.white ? "white" : "green";
      const conceded = o.conceded[c] - concMean[c];
      const diff = o.diff[c] - diffMean[c];
      const key = p.pos === "MV" ? `${p.id}#gk` : p.id;
      const v = value_(key, p.id, p.pos === "MV" ? "goalkeeper" : "outfield");
      v.matches++;
      let attack = 0, def = 0;
      if (p.pos === "MV") {
        defense.add(key, conceded * p.share, p.share);
        def = -conceded * p.share;
      } else {
        const pc = posCount.get(p.id) ?? { B: 0, F: 0 };
        pc[p.pos]++;
        posCount.set(p.id, pc);
        attack = (points.get(p.id) ?? 0) * toGoals - p.share * posAvg(p.pos);
        if (p.pos === "B") {
          // En av två backar på isen
          defense.add(key, conceded * p.share / 2, p.share / 2);
          def = -conceded * p.share / 2;
        }
        plusMinus.add(p.id, diff * p.share, p.share);
      }
      v.perMatch.push({ matchId: m.id, attack, defense: def, plusMinus: p.pos === "MV" ? 0 : diff * p.share });
    }
  });
  for (const [key, v] of values) {
    if (v.role === "goalkeeper") {
      v.defense = -defense.get(key, 0, DEFENSE_PRIOR);
      continue;
    }
    const pc = posCount.get(v.id) ?? { B: 0, F: 0 };
    v.pos = pc.B > pc.F ? "B" : "F";
    const share = usual.get(v.id, 0);
    v.attack = (rate(v.id, v.pos) - posAvg(v.pos)) * share;
    v.defense = v.pos === "B" && defense.has(key) ? -defense.get(key, 0, DEFENSE_PRIOR) * share / 2 : 0;
    v.plusMinus = plusMinus.get(v.id, 0, PLUS_MINUS_PRIOR) * share;
  }

  /** Speltid som ger poäng: den som spelar mer än vanligt gör inte fler poäng för det */
  const effective = (p: OnIce) => Math.min(p.share, usual.get(p.id, p.share));
  /** Spelarens takt i prognosen: under snittet halvt, nya och fel position lite lägre */
  const attackRate = (p: OnIce) => {
    const avg = posAvg(p.pos);
    const r = rate(p.id, p.pos);
    const known = played.get(p.id) ?? 0;
    return avg + (r - avg) * (r < avg ? DOWN : 1) - NEW_PLAYER * avg * Math.max(0, (NEW_MATCHES - known) / NEW_MATCHES);
  };

  return {
    players: () => values,
    predict(slots, teamAName) {
      const ice = onIce(slots, teamAName);
      if (!ice) return null;
      let white = 0, green = 0;
      for (const p of ice) {
        if (p.pos === "MV") continue;
        const goals = effective(p) * attackRate(p) - (p.offPosition ? OFF_POSITION * p.share : 0);
        if (p.white) white += goals; else green += goals;
      }
      // Ett lag som är kort om folk blir trött och försvarar sämre (fem utespelare på isen)
      const tired = (w: boolean) => ice.reduce((sum, p) => sum + (p.white === w && p.pos !== "MV" ? p.share - effective(p) : 0), 0) / 5;
      const [tiredWhite, tiredGreen] = [tired(true), tired(false)];
      white *= 1 + tiredGreen;
      green *= 1 + tiredWhite;
      // Försvaret: målvakten och backarna (plus = släpper in fler än väntat)
      for (const p of ice) {
        let extra = 0;
        if (p.pos === "MV") extra = GOALIE_WEIGHT * p.share * defense.get(`${p.id}#gk`, 0, DEFENSE_PRIOR);
        else if (p.pos === "B" && defense.has(p.id)) extra = BACK_WEIGHT * p.share / 2 * defense.get(p.id, 0, DEFENSE_PRIOR);
        if (p.white) green += extra; else white += extra;
      }
      white = Math.max(0, white);
      green = Math.max(0, green);
      const known = ice.filter((p) => (played.get(p.id) ?? 0) >= opts.minPlayerMatches).length;
      return { whiteWin: normalCdf((white - green) / SPREAD), coverage: known / ice.length, whiteGoals: white, greenGoals: green };
    },
  };
}
