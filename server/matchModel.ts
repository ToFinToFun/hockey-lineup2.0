/**
 * Matchprognosen: väntade mål per lag, och därifrån vinstchansen.
 *
 *   Lagets väntade mål = summan av varje utespelares takt × speltid
 *   Takt = poäng (mål + assist) per hel match på isen, omräknat till mål
 *   Backarna: hur många mål motståndarna gjort mot väntat när backen är på isen,
 *     jämfört med det egna lagets snitt, med liten vikt
 *   Speltid: ingen center spelar mer än halva matchen, och tid utöver spelarens
 *     vanliga ger mindre (trötthet, framåt och bakåt). Ett antagande: inget lag
 *     har varit mer än en utespelare kort, så matcherna kan inte visa det.
 *   Målvakten: insläppta mål jämfört med snittet, med liten vikt
 *   Vinstchans = hur ofta skillnaden i väntade mål räcker, med normal slump i en match
 *
 * Spelare med lite speltid dras mot snittet för sin position (back eller
 * forward/center). En okänd spelare eller tom målvaktsplats räknas som snittet.
 * Lagfärgen har ingen betydelse: byter en skytt lag följer målen med.
 *
 * Talen nedan är valda efter test på hösten 2026 (24 matcher). RATE_PRIOR är
 * säkrast: den ger bäst träff på hur många mål spelarna gör (545 spelarmatcher).
 * Poäng gav bättre prognos än bara mål. Skillnaden mellan lagen räknas till
 * POINTS_WEIGHT: när en toppspelare är borta gör lagkamraterna en del av målen ändå.
 * Backarnas siffra gav inte bättre träff än (den upprepar sig dåligt mellan
 * matcherna), därför den låga vikten. Matchens längd räknas inte: 45-minuters-
 * matcherna har nästan lika många mål som de på 60.
 */
import { iceTimeBySlot, slotKind } from "../shared/iceTime";
import { isTeamAWhite } from "../shared/teams";

/** Höj när uträkningen ändras: matcher uträknade i efterhand räknas då om */
export const MODEL_VERSION = 3;

/** En assist jämfört med ett mål */
const ASSIST = 1;
/** Så många hela matcher på isen väger positionens snitt i en spelares takt */
const RATE_PRIOR = 2;
/** Samma sak för målvaktens insläppta mål */
const GOALIE_PRIOR = 8;
/** Hur mycket målvaktens avvikelse från snittet räknas */
const GOALIE_WEIGHT = 0.25;
/** Hur stor del av skillnaden i lagens poängproduktion som räknas */
const POINTS_WEIGHT = 0.6;
/** Så många hela matcher på isen väger lagets snitt i en backs siffra */
const DEFENSE_PRIOR = 4;
/** Hur mycket backens avvikelse från lagets snitt räknas */
const DEFENSE_WEIGHT = 0.25;
/** En center spelar högst så stor del av matchen (30 av 60 min); saknas centrar går forwards in */
const MAX_CENTER_SHARE = 0.5;
/** Speltid utöver det vanliga ger bara så stor del av de vanliga poängen (trötta spelare) */
const EXTRA_TIME = 0.5;
/** Slumpen i en matchs målskillnad (standardavvikelse i mål) */
const SPREAD = 5;

type Slots = Record<string, { id?: string } | null | undefined>;
export interface ModelMatch {
  id: number;
  date: Date;
  white: number;
  green: number;
  slots: Slots;
  teamAName?: string | null;
  goals: Array<{ scorerId?: string | null; assistId?: string | null; other?: string | null }>;
}
interface OnIce { id: string; white: boolean; pos: "MV" | "B" | "F"; share: number }

/** Spelarna med andel av matchen på isen. Null om ett lag är tomt. */
function onIce(slots: Slots, teamAName?: string | null): OnIce[] | null {
  const out: OnIce[] = [];
  const aWhite = isTeamAWhite(teamAName);
  for (const team of ["a", "b"] as const) {
    const filled = Object.keys(slots).filter((s) => slots[s]?.id && slotKind(s)?.team === team);
    if (!filled.length) return null;
    const share = iceTimeBySlot(filled, 1);
    const centers = filled.filter((s) => slotKind(s)!.pos === "C");
    const wings = filled.filter((s) => slotKind(s)!.pos === "F");
    // Fler än fem forwards och centrar: annars delar alla redan lika på tiden
    if (centers.length + wings.length > 5) {
      const over = centers.reduce((sum, s) => sum + Math.max(0, (share.get(s) ?? 0) - MAX_CENTER_SHARE), 0);
      for (const s of centers) share.set(s, Math.min(MAX_CENTER_SHARE, share.get(s) ?? 0));
      for (const s of wings) share.set(s, (share.get(s) ?? 0) + over / wings.length);
    }
    for (const s of filled) {
      const pos = slotKind(s)!.pos;
      out.push({ id: slots[s]!.id!, white: (team === "a") === aWhite, pos: pos === "C" ? "F" : pos, share: share.get(s) ?? 0 });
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
}

export interface MatchPrediction {
  /** Vitas vinstchans, 0–1 */
  whiteWin: number;
  /** Andel spelare med tillräckligt många matcher, 0–1 */
  coverage: number;
  whiteGoals: number;
  greenGoals: number;
}
export interface MatchModel {
  /** Null om ett lag är tomt. */
  predict(slots: Slots, teamAName?: string | null): MatchPrediction | null;
}

/** Lär upp modellen. Null om det finns färre matcher än minMatches. */
export function trainMatchModel(matches: ModelMatch[], opts: { minMatches: number; minPlayerMatches: number }): MatchModel | null {
  const player = new Rate();
  const position = new Rate();
  const goalie = new Rate();
  const played = new Map<string, number>();
  const usual = new Rate(); // vanlig andel av matchen på isen
  const iceByMatch: Array<{ m: ModelMatch; ice: OnIce[] }> = [];
  let used = 0, goals = 0, value = 0;
  for (const m of matches) {
    const ice = onIce(m.slots, m.teamAName);
    if (!ice) continue;
    used++;
    iceByMatch.push({ m, ice });
    const points = new Map<string, number>();
    const give = (id: string | null | undefined, v: number) => { if (id) points.set(id, (points.get(id) ?? 0) + v); };
    for (const g of m.goals) {
      if (g.other === "Självmål") continue;
      give(g.scorerId, 1);
      give(g.assistId, ASSIST);
      if (g.scorerId) goals++;
      value += (g.scorerId ? 1 : 0) + (g.assistId ? ASSIST : 0);
    }
    for (const p of ice) {
      played.set(p.id, (played.get(p.id) ?? 0) + 1);
      if (p.pos === "MV") {
        const conceded = (p.white ? m.green : m.white) * p.share;
        goalie.add(p.id, conceded, p.share);
        goalie.add("*", conceded, p.share);
      } else {
        usual.add(p.id, p.share, 1);
        player.add(p.id, points.get(p.id) ?? 0, p.share);
        position.add(p.pos, points.get(p.id) ?? 0, p.share);
      }
    }
  }
  if (used < Math.max(1, opts.minMatches)) return null;
  const toGoals = value > 0 ? goals / value : 1; // assistpoängen räknas om så att summan blir mål
  const effective = (p: OnIce) => {
    const normal = usual.get(p.id, p.share);
    return p.share <= normal ? p.share : normal + EXTRA_TIME * (p.share - normal);
  };
  /** Lagens väntade mål utifrån spelarnas poäng per speltid */
  const scoring = (ice: OnIce[]) => {
    const sum = { white: 0, green: 0 };
    for (const p of ice) if (p.pos !== "MV") sum[p.white ? "white" : "green"] += effective(p) * player.get(p.id, position.get(p.pos), RATE_PRIOR) * toGoals;
    return sum;
  };

  // Backarna: insläppta mål mot väntat, jämfört med det egna lagets snitt. Annars
  // skulle alla backar i laget som släpper in minst se bra ut.
  const over = iceByMatch.map(({ m, ice }) => {
    const e = scoring(ice);
    return { ice, white: m.green - e.green, green: m.white - e.white };
  });
  const mean = (k: "white" | "green") => over.reduce((s, o) => s + o[k], 0) / Math.max(1, over.length);
  const teamMean = { white: mean("white"), green: mean("green") };
  const defense = new Rate();
  for (const o of over) for (const p of o.ice) {
    const k = p.white ? "white" : "green";
    if (p.pos === "B") defense.add(p.id, (o[k] - teamMean[k]) * p.share, p.share);
  }

  return {
    predict(slots, teamAName) {
      const ice = onIce(slots, teamAName);
      if (!ice) return null;
      const base = scoring(ice);
      const middle = (base.white + base.green) / 2;
      let white = middle + POINTS_WEIGHT * (base.white - middle);
      let green = middle + POINTS_WEIGHT * (base.green - middle);
      // Ett lag som är kort om folk blir trött och försvarar sämre (fem utespelare på isen)
      const tired = (w: boolean) => ice.reduce((sum, p) => sum + (p.white === w && p.pos !== "MV" ? p.share - effective(p) : 0), 0) / 5;
      const [tiredWhite, tiredGreen] = [tired(true), tired(false)];
      white *= 1 + tiredGreen;
      green *= 1 + tiredWhite;
      for (const p of ice) {
        if (p.pos === "MV") {
          const average = goalie.get("*");
          const extra = GOALIE_WEIGHT * p.share * (goalie.get(p.id, average, GOALIE_PRIOR) - average);
          if (p.white) green += extra; else white += extra;
        } else if (p.pos === "B") {
          const extra = DEFENSE_WEIGHT * p.share * defense.get(p.id, 0, DEFENSE_PRIOR);
          if (p.white) green += extra; else white += extra;
        }
      }
      white = Math.max(0, white);
      green = Math.max(0, green);
      const known = ice.filter((p) => (played.get(p.id) ?? 0) >= opts.minPlayerMatches).length;
      return { whiteWin: normalCdf((white - green) / SPREAD), coverage: known / ice.length, whiteGoals: white, greenGoals: green };
    },
  };
}
