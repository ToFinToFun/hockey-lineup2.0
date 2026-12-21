/**
 * Matchprognosen: vinstchans utifrån lagen och vilka som spelar.
 *
 * Förväntad målskillnad = lagets grundnivå (Vita mot Gröna) + varje utespelares
 * styrka × speltid (en del gemensam, en del per position: back eller forward/center)
 * + målvakten för hela sin tid i målet. Styrkorna lärs av målskillnaden i tidigare
 * matcher och hålls nära noll tills det finns data (ridge/bayesiansk regression),
 * så att en spelare med få matcher inte får stort utslag.
 *
 * Varianserna är satta efter test på hösten 2026 (24 matcher). Mål/assist, form och
 * spelarpar provades också men gjorde prognosen sämre på matcher den inte sett.
 */
import { iceTimeBySlot, slotKind } from "../shared/iceTime";
import { isTeamAWhite } from "../shared/teams";

/** Hur mycket varje del får påverka (varians i mål²) */
const VAR = { team: 1, player: 0.217, position: 0.217, goalkeeper: 0.5 };
/** Slumpen i en enskild match (varians i mål²) */
const NOISE = 20;

type Slots = Record<string, { id?: string } | null | undefined>;
export interface ModelMatch {
  id: number;
  date: Date;
  /** Vitas mål minus Grönas */
  diff: number;
  slots: Slots;
  teamAName?: string | null;
}
type Features = Map<string, number>;

/** Matchens innehåll: + för Vita, − för Gröna, viktat med speltid. Null om ett lag är tomt. */
function features(slots: Slots, teamAName?: string | null): { x: Features; players: string[] } | null {
  const x: Features = new Map([["team", Math.sqrt(VAR.team)]]);
  const add = (key: string, v: number) => x.set(key, (x.get(key) ?? 0) + v);
  const players: string[] = [];
  const aWhite = isTeamAWhite(teamAName);
  for (const team of ["a", "b"] as const) {
    const filled = Object.keys(slots).filter((s) => slots[s]?.id && slotKind(s)?.team === team);
    if (!filled.length) return null;
    const sign = (team === "a") === aWhite ? 1 : -1;
    const share = iceTimeBySlot(filled, 1); // andel av matchen
    for (const s of filled) {
      const id = slots[s]!.id!;
      const pos = slotKind(s)!.pos;
      const v = sign * (share.get(s) ?? 0);
      players.push(id);
      if (pos === "MV") add(`mv:${id}`, v * Math.sqrt(VAR.goalkeeper));
      else {
        add(`sp:${id}`, v * Math.sqrt(VAR.player));
        add(`${pos === "B" ? "b" : "f"}:${id}`, v * Math.sqrt(VAR.position));
      }
    }
  }
  return { x, players };
}

const dot = (a: Features, b: Features) => {
  let s = 0;
  for (const [k, v] of a) s += v * (b.get(k) ?? 0);
  return s;
};

/** Normalfördelningens fördelningsfunktion (Abramowitz & Stegun 7.1.26, fel < 1e-6). */
function normalCdf(z: number): number {
  const u = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * u);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-u * u);
  return z >= 0 ? 0.5 + erf / 2 : 0.5 - erf / 2;
}

export interface MatchModel {
  /** Vitas vinstchans (0–1) och andel spelare som modellen har matcher på. Null om ett lag är tomt. */
  predict(slots: Slots, teamAName?: string | null): { whiteWin: number; coverage: number } | null;
}

/** Lär upp modellen. Null om det finns färre matcher än minMatches. */
export function trainMatchModel(matches: ModelMatch[], opts: { minMatches: number; minPlayerMatches: number }): MatchModel | null {
  const data = matches.flatMap((m) => {
    const f = features(m.slots, m.teamAName);
    return f ? [{ ...f, diff: m.diff }] : [];
  });
  const n = data.length;
  if (n < Math.max(1, opts.minMatches)) return null;
  const played = new Map<string, number>();
  for (const d of data) for (const p of d.players) played.set(p, (played.get(p) ?? 0) + 1);

  // Cholesky: L·Lᵀ = K + brus
  const L = data.map(() => new Float64Array(n));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let s = dot(data[i].x, data[j].x) + (i === j ? NOISE : 0);
      for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
      L[i][j] = i === j ? Math.sqrt(s) : s / L[j][j];
    }
  }
  const forward = (b: number[]) => {
    const z = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = b[i];
      for (let k = 0; k < i; k++) s -= L[i][k] * z[k];
      z[i] = s / L[i][i];
    }
    return z;
  };
  const y = forward(data.map((d) => d.diff));

  return {
    predict(slots, teamAName) {
      const f = features(slots, teamAName);
      if (!f) return null;
      const v = forward(data.map((d) => dot(d.x, f.x)));
      let mean = 0;
      let variance = dot(f.x, f.x) + NOISE;
      for (let i = 0; i < n; i++) { mean += v[i] * y[i]; variance -= v[i] * v[i]; }
      const known = f.players.filter((p) => (played.get(p) ?? 0) >= opts.minPlayerMatches).length;
      return { whiteWin: normalCdf(mean / Math.sqrt(variance)), coverage: known / f.players.length };
    },
  };
}
