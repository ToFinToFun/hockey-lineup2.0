import { posLabel } from "@shared/positions";
import { goalsOldestFirst, winningGoalIndex } from "@shared/goalOrder";
/**
 * Stars of the Game (NHL-stil): tre stjärnor per match.
 *
 * Automatiskt urval:
 *  - Utespelare: mål 3 p, assist 2 p, vinnande lag +1 – matchvinnande mål (GWG) dubblar.
 *  - Målvakt (Jerry 2026-12-08): insläppta räknas om till gjorda mål – 1 insläppt = 3,1 mål,
 *    2 = 2,1 mål, 3 = 1,1 mål (alltså lite bättre än en utespelare med lika många mål),
 *    4 eller fler = inget. Vinst +1 som för utespelarna.
 *    Hållen nolla ger alltid ★★★. Håller två målvakter nollan får båda ★★★ och ingen
 *    annan får någon stjärna automatiskt. För hand kan en tredje spelare väljas – den
 *    får ★ (ingen får ★★ den matchen). Jerry 2026-12-09, se starCounts.
 *  - Räcker inte poängen till tre fylls det på med slumpade spelare – samma
 *    slump för samma match, så att valet inte hoppar runt.
 * Valet kan ändras för hand och sparas på matchen.
 *
 * Viktat (knapp i matchrapporten, Jerry 2026-12-22): den som brukar få höga poäng får det
 * lite svårare – en del (STAR_WEIGHT) av spelarens snittpoäng i tidigare matcher dras av,
 * för utespelare och målvakter. Den som gjort något behåller alltid lite poäng, och en
 * hållen nolla ger fortfarande ★★★. Resultatet sparas som ett handval.
 */
import { isTeamAWhite } from "@shared/teams";

export interface StarGoal {
  team: "white" | "green";
  scorer?: string;
  scorerId?: string;
  assist?: string;
  assistId?: string;
  other?: string;
}

export interface StarCandidate {
  key: string; // spelar-ID eller namn
  name: string;
  /** Tröjnummer (tomt om spelaren saknar nummer) */
  number: string;
  team: "white" | "green";
  position: "MV" | "B" | "C" | "LW" | "RW" | "";
  goals: number;
  assists: number;
  gwg: boolean;
  goalsAgainst: number | null; // bara målvakter
  score: number;
}

type LineupPlayer = { id?: string; name?: string; number?: string };
type LineupWrap = { teamAName?: string; lineup?: Record<string, LineupPlayer> } | null | undefined;

const posOf = (slot: string): StarCandidate["position"] =>
  slot.includes("-gk-") ? "MV" : slot.includes("-def-") ? "B" : slot.endsWith("-c") ? "C" : slot.endsWith("-rw") ? "RW" : "LW";

/** "Kalle Karlsson #12" → "Kalle Karlsson" */
/** "Kalle Karlsson #12" eller "Kalle Karlsson #" → "Kalle Karlsson" */
const bare = (label: string) => label.replace(/\s*#\d*\s*$/, "").trim();
/** Numret ur "Kalle Karlsson #12" (tomt om det saknas) */
const numberOf = (label: string) => label.match(/#(\d+)\s*$/)?.[1] ?? "";

/** Förkortning i texten (NHL): G, D, C, LW, RW */
export function starPositionLabel(p: StarCandidate["position"]): string {
  return posLabel(p);
}

/** Liten deterministisk slump (samma match → samma ordning). */
function seeded(seed: number) {
  let s = seed || 1;
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648;
    return s / 2147483648;
  };
}

/** Poäng för ett mål – målvaktens insläppta räknas om till mål med samma värde. */
const GOAL_POINTS = 3;

/** Insläppta mål omräknade till gjorda mål: 1 → 3,1, 2 → 2,1, 3 → 1,1, fler → 0. Nolla ger alltid ★★★ (autoStars). */
export function goalkeeperGoals(goalsAgainst: number): number {
  if (goalsAgainst === 0) return 4.1;
  return goalsAgainst <= 3 ? 4.1 - goalsAgainst : 0;
}

export function starCandidates(match: {
  teamWhiteScore: number;
  teamGreenScore: number;
  goalHistory: StarGoal[]; // nyast först
  lineup: LineupWrap;
}): StarCandidate[] {
  const aWhite = isTeamAWhite(match.lineup?.teamAName);
  const winner = match.teamWhiteScore > match.teamGreenScore ? "white" : match.teamGreenScore > match.teamWhiteScore ? "green" : null;
  const byKey = new Map<string, StarCandidate>();
  const nameToKey = new Map<string, string>();

  for (const [slot, p] of Object.entries(match.lineup?.lineup ?? {})) {
    if (!p) continue;
    const key = p.id || p.name || slot;
    if (byKey.has(key)) continue;
    const team: "white" | "green" = slot.startsWith("team-a") === aWhite ? "white" : "green";
    const pos = posOf(slot);
    const name = bare(p.name ?? key);
    byKey.set(key, {
      key, name, number: (p.number ?? "").trim(), team, position: pos, goals: 0, assists: 0, gwg: false,
      goalsAgainst: pos === "MV" ? (team === "white" ? match.teamGreenScore : match.teamWhiteScore) : null, score: 0,
    });
    nameToKey.set(name.toLowerCase(), key);
    if (p.number) nameToKey.set(`${name} #${p.number}`.toLowerCase(), key);
    nameToKey.set(`${name} #`.toLowerCase(), key);
  }

  const find = (id: string | undefined, label: string | undefined, team: "white" | "green") => {
    if (id && byKey.has(id)) return byKey.get(id)!;
    if (label) {
      const k = nameToKey.get(label.toLowerCase()) ?? nameToKey.get(bare(label).toLowerCase());
      if (k) return byKey.get(k)!;
      // Målskytt som inte står i uppställningen
      const key = id || bare(label);
      const c: StarCandidate = { key, name: bare(label), number: numberOf(label), team, position: "", goals: 0, assists: 0, gwg: false, goalsAgainst: null, score: 0 };
      byKey.set(key, c);
      nameToKey.set(bare(label).toLowerCase(), key);
      return c;
    }
    return null;
  };

  // Tidsordning och matchvinnande mål: shared/goalOrder.ts
  const chrono = goalsOldestFirst<(typeof match.goalHistory)[number]>(match.goalHistory);
  const gwgAt = winningGoalIndex(match.goalHistory, match.teamWhiteScore, match.teamGreenScore);
  chrono.forEach((g, i) => {
    if (g.other === "Självmål") return;
    const s = find(g.scorerId, g.scorer, g.team);
    if (s) s.goals++;
    const a = find(g.assistId, g.assist, g.team);
    if (a) a.assists++;
    if (i === gwgAt && s) s.gwg = true;
  });

  for (const c of byKey.values()) {
    const won = winner === c.team;
    if (c.position === "MV" && c.goalsAgainst !== null) {
      c.score = (won ? 1 : 0) + GOAL_POINTS * goalkeeperGoals(c.goalsAgainst) + c.goals * GOAL_POINTS + c.assists * 2;
    } else {
      c.score = c.goals * GOAL_POINTS + c.assists * 2 + (won && (c.goals || c.assists) ? 1 : 0);
      // Matchvinnande mål väger tungt: dubbla poängen
      if (c.gwg) c.score *= 2;
    }
  }
  return [...byKey.values()].sort(
    (a, b) => b.score - a.score || b.goals - a.goals || b.assists - a.assists || a.name.localeCompare(b.name, "sv")
  );
}

/** Automatiska tre stjärnor (nycklar), 1:a först. */
export function autoStars(candidates: StarCandidate[], seed: number): string[] {
  // Hållen nolla ger alltid ★★★ – håller flera nollan avgör slumpen (samma för samma match)
  const shutouts = candidates.filter((c) => c.position === "MV" && c.goalsAgainst === 0);
  const rndShutout = seeded(seed * 7 + 3);
  for (let i = shutouts.length - 1; i > 0; i--) {
    const j = Math.floor(rndShutout() * (i + 1));
    [shutouts[i], shutouts[j]] = [shutouts[j], shutouts[i]];
  }
  // Två nollor: bara målvakterna, båda med ★★★
  if (shutouts.length >= 2) return shutouts.slice(0, 2).map((c) => c.key);
  const picked: StarCandidate[] = shutouts.slice(0, 3);
  const rest = candidates.filter((c) => c.score > 0 && !picked.includes(c)).sort((a, b) => b.score - a.score);
  for (const c of rest) if (picked.length < 3) picked.push(c);
  if (picked.length < 3) {
    const rest = candidates.filter((c) => !picked.includes(c));
    const rnd = seeded(seed);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(rnd() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    picked.push(...rest.slice(0, 3 - picked.length));
  }
  return picked.slice(0, 3).map((c) => c.key);
}

/**
 * Antal stjärnor för var och en i listan, i samma ordning: normalt 3, 2, 1.
 * Är de två första målvakter som hållit nollan får båda 3, och en eventuell tredje
 * (vald för hand) får 1 – ingen får 2 den matchen.
 */
export function starCounts(stars: Array<Pick<StarCandidate, "position" | "goalsAgainst">>): number[] {
  const shutout = (c?: Pick<StarCandidate, "position" | "goalsAgainst">) => c?.position === "MV" && c.goalsAgainst === 0;
  if (shutout(stars[0]) && shutout(stars[1])) return stars.map((_, i) => (i < 2 ? 3 : 1));
  return stars.map((_, i) => Math.max(1, 3 - i));
}

/** Statistik på engelska som "Stars of the Game": "2G 3A 5P", målvakt "0 GA". */
export function starStat(c: StarCandidate): string {
  if (c.position === "MV" && c.goalsAgainst !== null) return `${c.goalsAgainst} GA`;
  const pts = c.goals + c.assists;
  return pts ? `${c.goals}G ${c.assists}A ${pts}P` : "";
}

/** Statistik inklusive GWG, för bildtext och listor: "1G 2A 3P GWG" */
export function starStatWithGwg(c: StarCandidate): string {
  const st = starStat(c);
  return c.gwg ? `${st} GWG`.trim() : st;
}

/** "Jerry Paasovaara (LW) 2G 3A 5P" – position och statistik kan väljas bort. */
export function starLine(c: StarCandidate, opts: { position?: boolean; stats?: boolean } = {}): string {
  const pos = opts.position === false ? "" : starPositionLabel(c.position);
  const who = c.number ? `${c.name} #${c.number}` : c.name;
  const head = pos ? `${who} (${pos})` : who;
  const stat = opts.stats === false ? "" : starStatWithGwg(c);
  return stat ? `${head} ${stat}` : head;
}

/** Andel av spelarens vanliga stjärnpoäng som dras av i viktade stjärnor */
export const STAR_WEIGHT = 0.3;

/** Viktade tre stjärnor: `usual` = spelarens snittpoäng i tidigare matcher (nyckel → poäng). */
export function weightedStars(candidates: StarCandidate[], seed: number, usual: Record<string, number>): string[] {
  const w = candidates.map((c) => ({ ...c, score: c.score > 0 ? Math.max(0.1, c.score - STAR_WEIGHT * (usual[c.key] ?? 0)) : c.score }));
  w.sort((a, b) => b.score - a.score || b.goals - a.goals || b.assists - a.assists || a.name.localeCompare(b.name, "sv"));
  return autoStars(w, seed);
}
