/**
 * Player Impact Rating (PIR) — Enhanced Elo-inspired rating system
 *
 * Features:
 * 1. Time-decay: recent matches weigh more (exponential decay, half-life ~90 days)
 * 2. Form (pilen): spelarens senaste 3 matcher jämfört med hans eget snitt
 * 3. Newcomer K-factor: new players' ratings change faster (first 10 matches)
 * 4. Minimum match threshold: players with < 3 matches get low confidence
 * 5. Inactivity decay: players who haven't played recently drift toward 1000
 * 6. Score margin bonus: bigger wins = slightly more impact
 * 7. Team strength adjustment: winning with weaker team = more credit
 * 8. Dual PIR: separate goalkeeper and outfield ratings based on slot placement
 * 9. Position-fair points: defenders' points are compared with other defenders
 *
 * Algorithm:
 * 1. Start all players at rating 1000
 * 2. For each match (chronologically), compute team average ratings
 * 3. Calculate expected win probability (Elo formula)
 * 4. Adjust individual ratings based on actual vs expected outcome
 * 5. Apply time-decay weighting to each match
 * 6. Iterate multiple times until ratings converge
 * 7. Compute form trend per player (last FORM_MATCHES vs own average)
 * 8. Separate goalkeeper/outfield ratings: one rating per player and role
 *    ("id#gk"/"id#out"), only that role's matches change it
 * 9. Goals/assists are compared within position (forwards vs forwards,
 *    defenders vs defenders)
 */

import { pirThresholds, FORM_MATCHES, FORM_MIN_MATCHES } from "../shared/pirThresholds";
import { isTeamAWhite as teamAIsWhite, normalizeTeamKey } from "../shared/teams";
import { toModelMatch, trainMatchModel, type PlayerValue } from "./matchModel";
import type { MatchResult } from "../drizzle/schema";

// ─── Types ─────────────────────────────────────────────────────────

export interface PIRResult {
  /** Spelarens ID (eller namn för gammal data utan ID). */
  playerKey: string;
  /** Spelarens namn (senast kända). */
  name: string;
  /** Manuell justering (ingår redan i rating och rollbetygen). */
  adjustment: number;
  /** Overall rating (time-weighted) */
  rating: number;
  /** Recent form rating (last N matches only) */
  recentRating: number;
  /** Trend: recentRating - rating. Positive = improving, negative = declining */
  trend: number;
  /** Trend label for display */
  trendLabel: "rising" | "slightly_rising" | "stable" | "slightly_falling" | "falling";
  matchesPlayed: number;
  recentMatchesPlayed: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  /** Confidence: 0-1, based on matches played + recency */
  confidence: number;
  /** Days since last match */
  daysSinceLastMatch: number | null;

  /** PIR when playing as goalkeeper */
  goalkeeperRating: number | null;
  goalkeeperTrend: number | null;
  goalkeeperTrendLabel: "rising" | "slightly_rising" | "stable" | "slightly_falling" | "falling" | null;
  goalkeeperMatchesPlayed: number;
  goalkeeperConfidence: number;

  /** PIR when playing as outfield */
  outfieldRating: number | null;
  outfieldTrend: number | null;
  outfieldTrendLabel: "rising" | "slightly_rising" | "stable" | "slightly_falling" | "falling" | null;
  outfieldMatchesPlayed: number;
  outfieldConfidence: number;
}

/**
 * Vikter som styr beräkningen. Kan ändras av styrelsen och föreslås av
 * träffsäkerhetsanalysen (se pirAnalysis.ts).
 */
export interface PirWeights {
  /** Bonus per mål (utespelare). */
  goal: number;
  /** Bonus per assist (utespelare). */
  assist: number;
  /** Målvakt: bonus per mål färre insläppta än snittet (avdrag per mål fler). */
  goalkeeper: number;
  /** Halveringstid i dagar – hur snabbt gamla matcher tappar vikt. */
  halfLifeDays: number;
}

export const DEFAULT_PIR_WEIGHTS: PirWeights = {
  goal: 3,
  assist: 2,
  goalkeeper: 2,
  halfLifeDays: 90,
};

/** Tidigare beteende (endast lagresultat) – används som jämförelse i analysen. */
export const TEAM_ONLY_PIR_WEIGHTS: PirWeights = { goal: 0, assist: 0, goalkeeper: 0, halfLifeDays: 90 };

export interface PirOptions {
  weights?: PirWeights;
  /** Manuella justeringar per spelare (spelar-ID → poäng; namn för gammal data utan ID), läggs ovanpå beräkningen. */
  adjustments?: Record<string, number>;
  /** Beräkna som om det vore detta datum (används vid analys bakåt i tiden). */
  now?: Date;
  /** Hoppa över trendberäkningen (snabbare, används vid analys). */
  skipTrend?: boolean;
  /** Rollbetyg även före visningsgränsen (kurvan visar dem som preliminära). */
  provisionalRoles?: boolean;
  /** Antal varv i beräkningen (standard 20). Färre varv används vid analys. */
  iterations?: number;
}

/** Role a player had in a specific match */
type MatchRole = "goalkeeper" | "outfield";

interface MatchPlayerData {
  matchId: number;
  matchDate: Date;
  whiteTeam: string[];
  greenTeam: string[];
  whiteScore: number;
  greenScore: number;
  /** Per-player role in this match (goalkeeper or outfield) */
  playerRoles: Map<string, MatchRole>;
  /** Backar (def-platser) – deras poäng jämförs med andra backars */
  defenders: Set<string>;
  /** Mål och assist per spelare i matchen */
  points: Map<string, { goals: number; assists: number }>;
  /** Visningsnamn per spelarnyckel */
  playerNames: Map<string, string>;
}

// ─── Constants ─────────────────────────────────────────────────────





/** Starting rating */
const INITIAL_RATING = 1000;


// Formpilen: FORM_MATCHES och FORM_MIN_MATCHES i shared/pirThresholds.ts

/** Inactivity decay: days without playing before rating starts drifting to 1000 */
const INACTIVITY_THRESHOLD_DAYS = 60;

/** Inactivity decay rate per day beyond threshold */
const INACTIVITY_DECAY_PER_DAY = 0.5;

/** Max inactivity decay (won't pull more than this toward 1000) */
const MAX_INACTIVITY_DECAY = 100;

// ─── Helpers ───────────────────────────────────────────────────────

/**
 * Determine if a slot ID represents a goalkeeper position.
 * Slot IDs follow pattern: team-a-gk-1, team-b-gk-2, etc.
 */
function isGoalkeeperSlot(slotId: string): boolean {
  return slotId.includes("-gk-");
}

/**
 * Extract structured match data from raw match results.
 * Sorted chronologically (oldest first).
 * Now also tracks each player's role (goalkeeper vs outfield) per match.
 */
function extractMatchData(matches: MatchResult[]): MatchPlayerData[] {
  const result: MatchPlayerData[] = [];

  for (const match of matches) {
    const lineup = match.lineup as any;
    if (!lineup || !lineup.lineup) continue;

    const lineupEntries = lineup.lineup as Record<string, any>;
    const teamAName = ((lineup.teamAName || "") as string).toLowerCase();
    const isTeamAWhite = teamAIsWhite(teamAName);

    const whiteTeam: string[] = [];
    const greenTeam: string[] = [];
    const playerRoles = new Map<string, MatchRole>();
    const playerNames = new Map<string, string>();
    const defenders = new Set<string>();

    for (const [slotId, p] of Object.entries(lineupEntries)) {
      if (!p || typeof p !== "object" || !(p as any).name) continue;
      const pl = p as any;
      // Spelarens fasta ID (registret) – namnet bara för mycket gammal data utan ID.
      if (!pl.id) continue;
      const playerKey = String(pl.id);
      playerNames.set(playerKey, String(pl.name).trim());

      // Determine role from slot ID
      const role: MatchRole = isGoalkeeperSlot(slotId) ? "goalkeeper" : "outfield";
      playerRoles.set(playerKey, role);
      if (slotId.includes("-def-")) defenders.add(playerKey);

      if (slotId.startsWith("team-a")) {
        if (isTeamAWhite) whiteTeam.push(playerKey);
        else greenTeam.push(playerKey);
      } else if (slotId.startsWith("team-b")) {
        if (isTeamAWhite) greenTeam.push(playerKey);
        else whiteTeam.push(playerKey);
      }
    }

    // Mål och assist per spelare (målskytt sparas som "Namn #nr" eller fritext)
    const points = new Map<string, { goals: number; assists: number }>();
    const goalList = (match.goalHistory as Array<{ scorer?: string; assist?: string; scorerId?: string; assistId?: string; other?: string }> | null) ?? [];
    for (const g of goalList) {
      if (g.other === "Självmål") continue; // ingen poäng för självmål
      for (const [idField, kind] of [["scorerId", "goals"], ["assistId", "assists"]] as const) {
        const key = g[idField];
        if (!key || !playerRoles.has(key)) continue; // gäst eller spelare utanför uppställningen
        const entry = points.get(key) ?? { goals: 0, assists: 0 };
        entry[kind]++;
        points.set(key, entry);
      }
    }

    if (whiteTeam.length > 0 && greenTeam.length > 0) {
      // Use matchEndTime, matchStartTime, or createdAt for date
      const matchDate = match.matchStartTime ?? match.matchEndTime ?? match.createdAt;

      result.push({
        matchId: match.id,
        matchDate: new Date(matchDate),
        whiteTeam,
        greenTeam,
        whiteScore: match.teamWhiteScore,
        greenScore: match.teamGreenScore,
        playerRoles,
        defenders,
        points,
        playerNames,
      });
    }
  }

  // Sort chronologically (oldest first)
  result.sort((a, b) => a.matchDate.getTime() - b.matchDate.getTime());

  return result;
}

/**
 * Elo expected score: probability that team A beats team B
 */
function expectedScore(ratingA: number, ratingB: number): number {
  return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}





/**
 * Determine trend label from trend value.
 */
function getTrendLabel(trend: number): PIRResult["trendLabel"] {
  if (trend > 25) return "rising";
  if (trend > 10) return "slightly_rising";
  if (trend < -25) return "falling";
  if (trend < -10) return "slightly_falling";
  return "stable";
}


/**
 * Formen: summan av de senaste FORM_MATCHES matcherna minus vad spelaren
 * brukade prestera på lika många matcher innan dess (snittet av de tidigare
 * matcherna). 0 om spelaren har för få matcher.
 */
export function formTrend(perf: Array<{ value: number }>): number {
  if (perf.length < FORM_MIN_MATCHES) return 0;
  const earlier = perf.slice(0, -FORM_MATCHES);
  const avg = earlier.reduce((s, x) => s + x.value, 0) / earlier.length;
  const recent = perf.slice(-FORM_MATCHES).reduce((s, x) => s + x.value, 0);
  return Math.round(recent - avg * FORM_MATCHES);
}

// ─── Spelarvärden → PIR ────────────────────────────────────────────

/** PIR-poäng per mål per match över positionens snitt */
const PIR_SCALE = 75;
/** Backarnas poäng räknas till hälften (de bedöms mest på försvaret) */
const BACK_POINTS = 0.5;
/** Plus/minus mot väntat räknas lätt (osäkert med få matcher) */
const PLUS_MINUS = 0.3;
/** Under snittet drar bara ner till hälften – den som gör lite poäng blir inte "dålig" */
const BELOW = 0.5;

export interface PirParts {
  /** Poäng över positionens snitt */
  attack: number;
  /** Färre insläppta än väntat (backar och målvakter) */
  defense: number;
  /** Lagets målskillnad mot väntat när spelaren är med */
  plusMinus: number;
}

/** Delarna i PIR-poäng (summan + 1000 = betyget, före manuell justering). */
export function pirParts(v: PlayerValue): PirParts {
  const parts = {
    attack: v.attack * (v.pos === "B" ? BACK_POINTS : 1),
    defense: v.defense,
    plusMinus: v.role === "goalkeeper" ? 0 : PLUS_MINUS * v.plusMinus,
  };
  const sum = parts.attack + parts.defense + parts.plusMinus;
  const k = PIR_SCALE * (sum < 0 ? BELOW : 1);
  return { attack: parts.attack * k, defense: parts.defense * k, plusMinus: parts.plusMinus * k };
}

const ratingOf = (v: PlayerValue | undefined) => {
  if (!v) return INITIAL_RATING;
  const p = pirParts(v);
  return INITIAL_RATING + p.attack + p.defense + p.plusMinus;
};

/** Formen: snittet av de senaste FORM_MATCHES matcherna mot snittet av de tidigare, i PIR-poäng. */
function valueTrend(v: PlayerValue | undefined): number {
  const list = v?.perMatch ?? [];
  if (list.length < FORM_MIN_MATCHES) return 0;
  const val = (x: PlayerValue["perMatch"][number]) =>
    PIR_SCALE * (x.attack * (v!.pos === "B" ? BACK_POINTS : 1) + x.defense + (v!.role === "goalkeeper" ? 0 : PLUS_MINUS * x.plusMinus));
  const avg = (l: typeof list) => l.reduce((s, x) => s + val(x), 0) / l.length;
  return Math.round(avg(list.slice(-FORM_MATCHES)) - avg(list.slice(0, -FORM_MATCHES)));
}

/** Spelarvärdena från matchmodellen (samma som prognosen), per roll: "id" ute och "id#gk" i mål. */
export function playerValues(matches: MatchResult[]): Map<string, PlayerValue> {
  return trainMatchModel(matches.map(toModelMatch), { minMatches: 1, minPlayerMatches: 0 })?.players() ?? new Map();
}

/** Den som inte spelat på länge dras mot 1000 (högst MAX_INACTIVITY_DECAY). */
function applyInactivityDecay(ratings: Map<string, number>, key: string, lastMatch: Date, now: Date) {
  const current = ratings.get(key);
  if (current == null || lastMatch.getTime() === 0) return;
  const daysSince = (now.getTime() - lastMatch.getTime()) / (1000 * 60 * 60 * 24);
  if (daysSince <= INACTIVITY_THRESHOLD_DAYS) return;
  const decay = Math.min((daysSince - INACTIVITY_THRESHOLD_DAYS) * INACTIVITY_DECAY_PER_DAY, MAX_INACTIVITY_DECAY);
  // Dra mot 1000 utan att gå förbi
  ratings.set(key, current > INITIAL_RATING ? Math.max(INITIAL_RATING, current - decay) : Math.min(INITIAL_RATING, current + decay));
}

// ─── Main PIR Calculation ──────────────────────────────────────────

/**
 * Calculate Player Impact Ratings from match history.
 * Enhanced with time-decay, trend, newcomer K-factor, inactivity decay,
 * and dual goalkeeper/outfield ratings.
 */
export function calculatePIR(matches: MatchResult[], options: PirOptions = {}): PIRResult[] {
  return calculatePIRFromData(extractMatchData(matches), playerValues(matches), options);
}

function calculatePIRFromData(matchData: MatchPlayerData[], values: Map<string, PlayerValue>, options: PirOptions = {}): PIRResult[] {
  if (matchData.length === 0) return [];

  const now = options.now ?? new Date();
  const adjustments = options.adjustments ?? {};

  // Collect all unique players
  const allPlayers = new Set<string>();
  const latestName = new Map<string, string>();
  for (const m of matchData) {
    for (const p of m.whiteTeam) allPlayers.add(p);
    for (const p of m.greenTeam) allPlayers.add(p);
    for (const [k, n] of m.playerNames) latestName.set(k, n); // äldst → nyast, senaste vinner
  }

  // ── Stats (count once) ──
  const stats = new Map<string, { played: number; wins: number; losses: number; draws: number; lastMatchDate: Date }>();
  for (const p of allPlayers) {
    stats.set(p, { played: 0, wins: 0, losses: 0, draws: 0, lastMatchDate: new Date(0) });
  }

  // Per-role stats
  const roleStats = new Map<string, { gkPlayed: number; outPlayed: number; gkLastMatch: Date; outLastMatch: Date }>();
  for (const p of allPlayers) {
    roleStats.set(p, { gkPlayed: 0, outPlayed: 0, gkLastMatch: new Date(0), outLastMatch: new Date(0) });
  }

  for (const m of matchData) {
    const isDraw = m.whiteScore === m.greenScore;
    const whiteWin = m.whiteScore > m.greenScore;

    for (const p of m.whiteTeam) {
      const s = stats.get(p)!;
      s.played++;
      if (m.matchDate > s.lastMatchDate) s.lastMatchDate = m.matchDate;
      if (isDraw) s.draws++;
      else if (whiteWin) s.wins++;
      else s.losses++;

      // Track role stats
      const rs = roleStats.get(p)!;
      const role = m.playerRoles.get(p);
      if (role === "goalkeeper") {
        rs.gkPlayed++;
        if (m.matchDate > rs.gkLastMatch) rs.gkLastMatch = m.matchDate;
      } else {
        rs.outPlayed++;
        if (m.matchDate > rs.outLastMatch) rs.outLastMatch = m.matchDate;
      }
    }
    for (const p of m.greenTeam) {
      const s = stats.get(p)!;
      s.played++;
      if (m.matchDate > s.lastMatchDate) s.lastMatchDate = m.matchDate;
      if (isDraw) s.draws++;
      else if (!whiteWin && !isDraw) s.wins++;
      else if (whiteWin) s.losses++;
      else s.draws++;

      // Track role stats
      const rs = roleStats.get(p)!;
      const role = m.playerRoles.get(p);
      if (role === "goalkeeper") {
        rs.gkPlayed++;
        if (m.matchDate > rs.gkLastMatch) rs.gkLastMatch = m.matchDate;
      } else {
        rs.outPlayed++;
        if (m.matchDate > rs.outLastMatch) rs.outLastMatch = m.matchDate;
      }
    }
  }

  // Antal matcher per spelare (visas som recentMatchesPlayed)
  const playerRecentCount = new Map<string, number>();
  for (const [p, st] of stats) playerRecentCount.set(p, Math.min(st.played, FORM_MATCHES));

  // ── Betyg per roll ("id#out" ute, "id#gk" i mål) och totalt (den roll spelaren haft mest) ──
  const roleRatings = new Map<string, number>();
  const overallRatings = new Map<string, number>();
  for (const p of allPlayers) {
    const rs = roleStats.get(p)!;
    roleRatings.set(`${p}#out`, ratingOf(values.get(p)));
    roleRatings.set(`${p}#gk`, ratingOf(values.get(`${p}#gk`)));
    overallRatings.set(p, rs.gkPlayed > rs.outPlayed ? roleRatings.get(`${p}#gk`)! : roleRatings.get(`${p}#out`)!);
  }
  const trendOf = (p: string, role: "gk" | "out") => (options.skipTrend ? 0 : valueTrend(values.get(role === "gk" ? `${p}#gk` : p)));

  // ── Apply inactivity decay ──
  for (const p of allPlayers) {
    const rs = roleStats.get(p)!;
    applyInactivityDecay(overallRatings, p, stats.get(p)!.lastMatchDate, now);
    applyInactivityDecay(roleRatings, `${p}#gk`, rs.gkLastMatch, now);
    applyInactivityDecay(roleRatings, `${p}#out`, rs.outLastMatch, now);
  }

  // ── Build results ──
  const results: PIRResult[] = [];
  for (const p of allPlayers) {
    const s = stats.get(p)!;
    const rs = roleStats.get(p)!;
    const rating = Math.round(overallRatings.get(p) ?? INITIAL_RATING);
    const trend = trendOf(p, rs.gkPlayed > rs.outPlayed ? "gk" : "out");
    const recentRating = rating + trend;
    const daysSince = s.lastMatchDate.getTime() > 0
      ? Math.round((now.getTime() - s.lastMatchDate.getTime()) / (1000 * 60 * 60 * 24))
      : null;

    // Enhanced confidence: based on matches + recency
    let confidence = Math.min(s.played / pirThresholds().fullConfidence, 1);
    // Reduce confidence if player hasn't played recently
    if (daysSince != null && daysSince > INACTIVITY_THRESHOLD_DAYS) {
      confidence *= Math.max(0.3, 1 - (daysSince - INACTIVITY_THRESHOLD_DAYS) / 180);
    }

    const winRate = s.played > 0 ? s.wins / s.played : 0;

    // Goalkeeper role-specific PIR
    let goalkeeperRating: number | null = null;
    let goalkeeperTrend: number | null = null;
    let goalkeeperTrendLabel: PIRResult["goalkeeperTrendLabel"] = null;
    let goalkeeperConfidence = 0;

    if (rs.gkPlayed >= (options.provisionalRoles ? 1 : pirThresholds().minMatchesShow)) {
      goalkeeperRating = Math.round(roleRatings.get(`${p}#gk`) ?? INITIAL_RATING);
      goalkeeperTrend = trendOf(p, "gk");
      goalkeeperTrendLabel = getTrendLabel(goalkeeperTrend);
      goalkeeperConfidence = Math.min(rs.gkPlayed / pirThresholds().fullConfidence, 1);
    }

    // Outfield role-specific PIR
    let outfieldRating: number | null = null;
    let outfieldTrend: number | null = null;
    let outfieldTrendLabel: PIRResult["outfieldTrendLabel"] = null;
    let outfieldConfidence = 0;

    if (rs.outPlayed >= (options.provisionalRoles ? 1 : pirThresholds().minMatchesShow)) {
      outfieldRating = Math.round(roleRatings.get(`${p}#out`) ?? INITIAL_RATING);
      outfieldTrend = trendOf(p, "out");
      outfieldTrendLabel = getTrendLabel(outfieldTrend);
      outfieldConfidence = Math.min(rs.outPlayed / pirThresholds().fullConfidence, 1);
    }

    // Manuell justering från styrelsen läggs ovanpå (påverkar inte trenden).
    const adj = Math.round(adjustments[p] ?? 0);
    if (goalkeeperRating != null) goalkeeperRating += adj;
    if (outfieldRating != null) outfieldRating += adj;

    results.push({
      playerKey: p,
      name: latestName.get(p) ?? p,
      rating: rating + adj,
      recentRating: recentRating + adj,
      adjustment: adj,
      trend,
      trendLabel: getTrendLabel(trend),
      matchesPlayed: s.played,
      recentMatchesPlayed: playerRecentCount.get(p) ?? 0,
      wins: s.wins,
      losses: s.losses,
      draws: s.draws,
      winRate,
      confidence,
      daysSinceLastMatch: daysSince,
      goalkeeperRating,
      goalkeeperTrend,
      goalkeeperTrendLabel,
      goalkeeperMatchesPlayed: rs.gkPlayed,
      goalkeeperConfidence,
      outfieldRating,
      outfieldTrend,
      outfieldTrendLabel,
      outfieldMatchesPlayed: rs.outPlayed,
      outfieldConfidence,
    });
  }

  results.sort((a, b) => b.rating - a.rating);

  return results;
}

/**
 * Calculate expected win probability for a team matchup.
 * Takes two arrays of player ratings and returns probability for team A.
 */
export function predictMatchOutcome(teamARatings: number[], teamBRatings: number[]): {
  teamAWinPct: number;
  teamBWinPct: number;
  teamAPirSum: number;
  teamBPirSum: number;
  teamAAvgPir: number;
  teamBAvgPir: number;
  balance: "even" | "slight" | "uneven";
} {
  const avgA = teamARatings.length > 0
    ? teamARatings.reduce((s, r) => s + r, 0) / teamARatings.length
    : INITIAL_RATING;
  const avgB = teamBRatings.length > 0
    ? teamBRatings.reduce((s, r) => s + r, 0) / teamBRatings.length
    : INITIAL_RATING;

  const teamAWinPct = expectedScore(avgA, avgB);
  const teamBWinPct = 1 - teamAWinPct;

  const teamAPirSum = teamARatings.reduce((s, r) => s + r, 0);
  const teamBPirSum = teamBRatings.reduce((s, r) => s + r, 0);

  const diff = Math.abs(teamAWinPct - teamBWinPct);
  const balance = diff < 0.06 ? "even" : diff < 0.15 ? "slight" : "uneven";

  return {
    teamAWinPct: Math.round(teamAWinPct * 100),
    teamBWinPct: Math.round(teamBWinPct * 100),
    teamAPirSum: Math.round(teamAPirSum),
    teamBPirSum: Math.round(teamBPirSum),
    teamAAvgPir: Math.round(avgA),
    teamBAvgPir: Math.round(avgB),
    balance,
  };
}

// ─── Analys bakåt i tiden ──────────────────────────────────────────

export interface BacktestPoint {
  matchId: number;
  matchDate: Date;
  /** Förutsagd vinstchans för Vita. */
  pWhite: number;
  /** Utfall: 1 = Vita vann, 0 = Gröna vann, 0.5 = oavgjort. */
  outcome: number;
  /** Andel spelare med tillräcklig historik vid tillfället. */
  coverage: number;
}

/**
 * Förutsäger varje match med enbart matcher som spelats före den, precis som
 * prediktionen fungerar i appen. Hoppar över de första `warmup` matcherna.
 */
export async function backtestPIR(
  matches: MatchResult[],
  _weights?: PirWeights,
  warmup = pirThresholds().backtestWarmup,
  yieldFn: () => Promise<void> = async () => {},
): Promise<BacktestPoint[]> {
  const data = matches.map(toModelMatch).filter((m) => Object.keys(m.slots).length).sort((a, b) => a.date.getTime() - b.date.getTime());
  const points: BacktestPoint[] = [];
  for (let i = warmup; i < data.length; i++) {
    await yieldFn();
    const m = data[i];
    const p = trainMatchModel(data.slice(0, i), { minMatches: 1, minPlayerMatches: pirThresholds().minMatchesShow })?.predict(m.slots, m.teamAName);
    if (!p) continue;
    points.push({
      matchId: m.id,
      matchDate: m.date,
      pWhite: p.whiteWin,
      outcome: m.white > m.green ? 1 : m.white < m.green ? 0 : 0.5,
      coverage: p.coverage,
    });
  }
  return points;
}

/** Antal matcher med uppställning som kan användas i beräkningen. */
export function countRatedMatches(matches: MatchResult[]): number {
  return extractMatchData(matches).length;
}
