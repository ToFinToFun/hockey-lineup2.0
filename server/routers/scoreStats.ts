import { goalsOldestFirst, firstGoal, winningGoalIndex } from "../../shared/goalOrder";
import { isScheduledStart } from "../../shared/matchTiming";
import { isTeamAWhite as teamAIsWhite, normalizeTeamKey, teamName, teamGenitive } from "../../shared/teams";
import { listOpponents } from "../opponents";
import { iceTimeFor, iceTimeRows } from "../iceTimeStats";
import { computeFunStats, computeGoalieFun } from "../funStats";
import { listPlayers, normalizeName } from "../playersDb";
import { iceTimeBySlot, matchMinutes, slotKind, type IcePos } from "../../shared/iceTime";
import { normalizeGoalType } from "../playerHistory";
/**
 * Score Tracker statistics tRPC router.
 * Contains the heavier analytics endpoints:
 * playerProfile, headToHead, seasonAwards, seasonStats, teamComparison
 */

import { filterMatchesByDate } from "../matchDateFilter";
import { adminProcedure, router, moduleProcedure, publicProcedure } from "../_core/trpc";
import { TRPCError } from "@trpc/server";
import { hasModule } from "../auth";
import { getAllMatchResults, getExternalMatches } from "../scoreDb";
import { z } from "zod";
import { starCounts } from "../starStats";
import { series, standings } from "../../shared/standings";
import { finalStatus, setFinalWinner } from "../finalStats";
import { matchLog } from "../statsExport";
import { matchStorylines } from "../storylines";
import { getCurrentPeriods } from "../periodsConfig";

// ─── Helpers ────────────────────────────────────────────────────────


/** Determine GWG scorer from goal history */
function findGwgScorer(
  goals: Array<{ team: string; scorer?: string; assist?: string; other?: string }>,
  whiteScore: number,
  greenScore: number
): string | null {
  // Gemensam regel och ordning: shared/goalOrder.ts
  const i = winningGoalIndex(goals, whiteScore, greenScore);
  return i >= 0 ? goalsOldestFirst<{ scorer?: string }>(goals)[i].scorer || null : null;
}

/** Statistiknyckel för en spelare: spelar-ID, eller namnet om målet saknar koppling. */
function statKey(id: string | undefined, label: string | undefined): string | null {
  if (id) return `id:${id}`;
  return label?.trim() ? `namn:${normalizeName(label)}` : null;
}

/** Nyckeln för matchvinnande målets skytt (samma regel som findGwgScorer). */
function findGwgKey(
  goals: Array<{ team: string; scorer?: string; scorerId?: string; other?: string }>,
  whiteScore: number,
  greenScore: number
): string | null {
  const i = winningGoalIndex(goals, whiteScore, greenScore);
  if (i < 0) return null;
  const g = goalsOldestFirst<{ scorer?: string; scorerId?: string }>(goals)[i];
  return statKey(g.scorerId, g.scorer);
}

/** Spelarna i matchens uppställning (efter rättning utifrån målen), som statistiknycklar. */
function playedKeys(match: { lineup?: unknown }): Set<string> {
  const wrap = match.lineup as { lineup?: Record<string, { id?: string } | null> } | null | undefined;
  const out = new Set<string>();
  for (const p of Object.values(wrap?.lineup ?? {})) if (p?.id) out.add(`id:${p.id}`);
  return out;
}

/** Extract player team and position from lineup slot */
function getPlayerTeamFromSlot(
  slotId: string,
  isTeamAWhite: boolean
): { team: "white" | "green"; position: string } {
  const team: "white" | "green" = slotId.startsWith("team-a")
    ? isTeamAWhite ? "white" : "green"
    : isTeamAWhite ? "green" : "white";

  let position = "";
  if (slotId.includes("-gk-")) {
    position = "MV";
  } else if (slotId.includes("-fwd-")) {
    const parts = slotId.split("-");
    const lastPart = parts[parts.length - 1];
    position = lastPart === "c" ? "C" : lastPart === "lw" ? "LW" : lastPart === "rw" ? "RW" : "F";
  } else if (slotId.includes("-def-")) {
    position = "B";
  }

  return { team, position };
}

/** Get player key from lineup entry */
function getPlayerKey(p: any): string {
  return p.number ? `${p.name} #${p.number}` : p.name;
}

const dateRangeInput = z
  .object({ from: z.string().optional(), to: z.string().optional(), includeExternal: z.boolean().optional(), venue: z.string().max(120).optional() })
  .optional();

// ─── Score Stats Router ─────────────────────────────────────────────

interface MonthlyGoalie { month: string; playerName: string; gkMatches: number; gkWins: number; ga60: number | null; shutouts: number }
export interface ExtraRecord { key: string; label: string; value: string; who: string; detail: string; matchId?: number }

/**
 * Fler rekord (exporteras för test): flest mål av ett lag i en match, största
 * vändningen, snabbaste målet, längsta vinstsviten per lag, flest hållna nollor
 * och lägst insläppta per 60 min (målvakt, minst 3 matcher i mål).
 */
export function computeExtraRecords(
  matches: Array<{ id?: number; name: string; teamWhiteScore: number; teamGreenScore: number; goalHistory: unknown; matchStartTime?: Date | string | null; createdAt?: Date | string | null }>,
  ice: Array<{ name: string; gkMatches: number; shutouts: number; ga60: number | null }>
): ExtraRecord[] {
  const out: ExtraRecord[] = [];
  const short = (n: string) => n.replace(/\s\d+-\d+$/, "");
  // Flest mål av ett lag i en match
  let most: { n: number; team: "white" | "green"; m: (typeof matches)[number] } | null = null;
  for (const m of matches) for (const [team, n] of [["white", m.teamWhiteScore], ["green", m.teamGreenScore]] as const) if (!most || n > most.n) most = { n, team, m };
  if (most && most.n > 0) out.push({ key: "team_goals", label: "Flest mål av ett lag", value: `${most.n} mål`, who: teamName(most.team), detail: `${short(most.m.name)} · ${most.m.teamWhiteScore}–${most.m.teamGreenScore}`, matchId: most.m.id });
  // Största vändningen: största underläge som ett lag tog sig ur utan att förlora
  // (vinst eller oavgjort). Vid lika stort underläge går vinsten före.
  let comeback: { n: number; team: "white" | "green"; won: boolean; m: (typeof matches)[number] } | null = null;
  for (const m of matches) {
    const draw = m.teamWhiteScore === m.teamGreenScore;
    const sides: Array<"white" | "green"> = draw ? ["white", "green"] : [m.teamWhiteScore > m.teamGreenScore ? "white" : "green"];
    for (const side of sides) {
      let w = 0, l = 0, worst = 0;
      for (const g of goalsOldestFirst<{ team?: string }>(m.goalHistory)) {
        const k = normalizeTeamKey(g.team);
        if (!k) continue;
        if (k === side) w++; else l++;
        worst = Math.min(worst, w - l);
      }
      const n = -worst;
      if (n > 0 && (!comeback || n > comeback.n || (n === comeback.n && !draw && !comeback.won))) comeback = { n, team: side, won: !draw, m };
    }
  }
  if (comeback) out.push({ key: "comeback", label: "Största vändningen", value: `Från ${comeback.n} måls underläge${comeback.won ? "" : " till oavgjort"}`, who: teamName(comeback.team), detail: `${short(comeback.m.name)} · ${comeback.m.teamWhiteScore}–${comeback.m.teamGreenScore}`, matchId: comeback.m.id });
  // Snabbaste målet: matchens första mål (målen sparas med det senaste först),
  // räknat i sekunder från matchstart så att 0:40 slår 0:55
  let fastest: { sec: number; min: number; who: string; m: (typeof matches)[number] } | null = null;
  for (const m of matches) {
    // Bara matcher med träningens riktiga starttid (inte satt från första målet)
    if (!isScheduledStart(m.matchStartTime)) continue;
    const st = new Date(m.matchStartTime!);
    const g = firstGoal<{ timestamp?: string; scorer?: string }>(m.goalHistory);
    const t = g?.timestamp?.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
    if (!t) continue;
    let sec = (Number(t[1]) * 3600 + Number(t[2]) * 60 + Number(t[3] ?? 0)) - (st.getHours() * 3600 + st.getMinutes() * 60 + st.getSeconds());
    if (sec < -3600) sec += 86400; // efter midnatt
    // Mål före start eller orimligt: starttiden stämmer inte. Exakt 0 s = starttiden
    // sattes från första målet (ingen träning hittades) – säger inget om hur snabbt det kom
    if (sec <= 0 || sec > 120 * 60) continue;
    if (!fastest || sec < fastest.sec) fastest = { sec, min: Math.floor(sec / 60), who: (g?.scorer ?? "").trim() || "Okänd", m };
  }
  if (fastest) out.push({ key: "fastest", label: "Snabbaste målet", value: fastest.min === 0 ? "Under en minut" : `Efter ${fastest.min} min`, who: fastest.who, detail: short(fastest.m.name), matchId: fastest.m.id });
  // Längsta vinstsvit per lag (matcherna i tidsordning)
  const ordered = [...matches].sort((a, b) => new Date(a.matchStartTime ?? a.createdAt ?? 0).getTime() - new Date(b.matchStartTime ?? b.createdAt ?? 0).getTime());
  for (const team of ["white", "green"] as const) {
    let run = 0, best = 0;
    for (const m of ordered) {
      const won = team === "white" ? m.teamWhiteScore > m.teamGreenScore : m.teamGreenScore > m.teamWhiteScore;
      run = won ? run + 1 : 0;
      best = Math.max(best, run);
    }
    if (best >= 2) out.push({ key: `streak_${team}`, label: `${teamGenitive(team)} längsta vinstsvit`, value: `${best} vinster i rad`, who: teamName(team), detail: "" });
  }
  // Målvakter
  const so = [...ice].filter((r) => r.shutouts > 0).sort((a, b) => b.shutouts - a.shutouts)[0];
  if (so) out.push({ key: "shutouts", label: "Flest hållna nollor", value: `${so.shutouts} SO`, who: so.name, detail: `${so.gkMatches} GP i mål` });
  const ga = [...ice].filter((r) => r.ga60 != null && r.gkMatches >= 3).sort((a, b) => (a.ga60 ?? 99) - (b.ga60 ?? 99))[0];
  if (ga) out.push({ key: "ga60", label: "Lägst GAA (målvakt)", value: `${String(ga.ga60).replace(".", ",")} GAA`, who: ga.name, detail: `${ga.gkMatches} GP i mål` });
  return out;
}

export const scoreStatsRouter = router({
  /**
   * Uppskattad speltid per spelare (samma regler som i Lineup, räknat på varje
   * sparad match utifrån uppställningen och matchens längd): total, per
   * position, snitt per match och poäng per 60 minuter.
   */
  /** Rolig statistik: första/sista/sena mål, måltorka och matcher utan poäng (server/funStats.ts). */
  funStats: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const matches = filterMatchesByDate(await getAllMatchResults({ includeExternal: input?.includeExternal }), input?.from, input?.to);
    const registry = new Map((await listPlayers()).map((p) => [p.id, p.name]));
    return computeFunStats(matches as never, registry);
  }),

  /** Målvakternas sviter: matcher i rad med högst 1/2/3 insläppta och vinster i rad (server/funStats.ts). */
  goalieFun: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const matches = filterMatchesByDate(await getAllMatchResults({ includeExternal: input?.includeExternal }), input?.from, input?.to);
    const registry = new Map((await listPlayers()).map((p) => [p.id, p.name]));
    return computeGoalieFun(matches as never, registry);
  }),

  iceTime: publicProcedure.input(dateRangeInput).query(async ({ ctx, input }) => {
    const full = hasModule(ctx.session, "media", "cards", "stats", "players", "matches", "report");
    // Inloggad medlem (Min profil): bara den egna raden
    const own = !full && ctx.member ? (await (await import("../activities")).playerForMember(ctx.member.memberId))?.id : undefined;
    if (!full && !own) throw new TRPCError({ code: "FORBIDDEN", message: "Du har inte behörighet till det här" });
    const matches = filterMatchesByDate(await getAllMatchResults({ includeExternal: input?.includeExternal }), input?.from, input?.to)
      // Bara en hall (Statistik → Hallar)
      .filter((m) => !input?.venue || (m as { location?: string | null }).location === input.venue);
    const rows = await iceTimeFor(matches);
    return full ? rows : rows.filter((r) => r.id === own);
  }),

  /**
   * Statistik per hall (platsen sparas per match): matcher, vinster per lag,
   * mål per match och bästa poänggörare i hallen. Lagens vinster räknas bara för
   * internmatcher; spelarnas siffror följer valet "Inkl. externa matcher".
   */
  venueStats: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const matches = filterMatchesByDate(await getAllMatchResults({ includeExternal: input?.includeExternal }), input?.from, input?.to)
      .filter((m) => !!m.location);
    type Line = { name: string; goals: number; assists: number };
    const halls = new Map<string, { matches: number; whiteWins: number; greenWins: number; draws: number; goals: number; scorers: Map<string, Line> }>();
    for (const m of matches) {
      const h = halls.get(m.location!) ?? { matches: 0, whiteWins: 0, greenWins: 0, draws: 0, goals: 0, scorers: new Map() };
      h.matches++;
      h.goals += m.teamWhiteScore + m.teamGreenScore;
      if (m.opponentId == null) {
        if (m.teamWhiteScore > m.teamGreenScore) h.whiteWins++;
        else if (m.teamGreenScore > m.teamWhiteScore) h.greenWins++;
        else h.draws++;
      }
      for (const g of (Array.isArray(m.goalHistory) ? m.goalHistory : []) as Array<{ scorer?: string; assist?: string }>) {
        for (const [name, kind] of [[g.scorer, "goals"], [g.assist, "assists"]] as const) {
          const n = (name ?? "").trim();
          if (!n) continue;
          const l = h.scorers.get(n) ?? { name: n, goals: 0, assists: 0 };
          l[kind]++;
          h.scorers.set(n, l);
        }
      }
      halls.set(m.location!, h);
    }
    return [...halls.entries()].map(([venue, h]) => ({
      venue, matches: h.matches, whiteWins: h.whiteWins, greenWins: h.greenWins, draws: h.draws,
      goalsPerMatch: Math.round((h.goals / h.matches) * 10) / 10,
      top: [...h.scorers.values()].map((l) => ({ ...l, points: l.goals + l.assists }))
        .sort((a, b) => b.points - a.points || b.goals - a.goals || a.name.localeCompare(b.name, "sv")),
    })).sort((a, b) => b.matches - a.matches);
  }),

  /**
   * Resultat mot varje motståndare (matcher mot andra lag): V/O/F, målskillnad,
   * våra bästa poänggörare mot dem och deras målskyttar mot oss.
   */
  opponentRecords: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const matches = filterMatchesByDate(await getExternalMatches(), input?.from, input?.to);
    const opps = new Map((await listOpponents(true)).map((o) => [o.id, o]));
    type Line = { name: string; goals: number; assists: number };
    const add = (m: Map<string, Line>, name: string | undefined, kind: "goals" | "assists") => {
      const n = (name ?? "").trim();
      if (!n) return;
      const l = m.get(n) ?? { name: n, goals: 0, assists: 0 };
      l[kind]++;
      m.set(n, l);
    };
    const byOpp = new Map<number, { matches: number; wins: number; draws: number; losses: number; goalsFor: number; goalsAgainst: number; last: { name: string; us: number; them: number } | null; ours: Map<string, Line>; theirs: Map<string, Line> }>();
    for (const m of matches) {
      const id = m.opponentId!;
      const r = byOpp.get(id) ?? { matches: 0, wins: 0, draws: 0, losses: 0, goalsFor: 0, goalsAgainst: 0, last: null, ours: new Map(), theirs: new Map() };
      r.matches++;
      r.goalsFor += m.teamWhiteScore;
      r.goalsAgainst += m.teamGreenScore;
      if (m.teamWhiteScore > m.teamGreenScore) r.wins++;
      else if (m.teamWhiteScore < m.teamGreenScore) r.losses++;
      else r.draws++;
      if (!r.last) r.last = { name: m.name, us: m.teamWhiteScore, them: m.teamGreenScore };
      for (const g of (Array.isArray(m.goalHistory) ? m.goalHistory : []) as Array<{ team?: string; scorer?: string; assist?: string }>) {
        const theirs = normalizeTeamKey(g.team) === "green";
        add(theirs ? r.theirs : r.ours, g.scorer, "goals");
        add(theirs ? r.theirs : r.ours, g.assist, "assists");
      }
      byOpp.set(id, r);
    }
    const top = (m: Map<string, Line>) => [...m.values()].map((l) => ({ ...l, points: l.goals + l.assists }))
      .sort((a, b) => b.points - a.points || b.goals - a.goals || a.name.localeCompare(b.name, "sv"));
    return [...byOpp.entries()].map(([id, r]) => {
      const o = opps.get(id);
      return {
        opponentId: id, name: o?.name ?? "Okänt lag", color: o?.color ?? "#ef4444", logoUrl: o?.logoUrl ?? null,
        matches: r.matches, wins: r.wins, draws: r.draws, losses: r.losses, goalsFor: r.goalsFor, goalsAgainst: r.goalsAgainst,
        last: r.last, ourScorers: top(r.ours), theirScorers: top(r.theirs),
      };
    }).sort((a, b) => b.matches - a.matches || a.name.localeCompare(b.name, "sv"));
  }),

  /** Detailed player profile with per-match history */
  playerProfile: moduleProcedure("media", "cards", "stats", "players", "matches", "report")
    .input(z.object({ name: z.string(), includeExternal: z.boolean().optional() }))
    .query(async ({ input }) => {
      const matches = await getAllMatchResults({ includeExternal: input.includeExternal });
      const matchHistory: Array<{
        matchId: number;
        matchName: string;
        team: "white" | "green";
        position: string;
        result: "win" | "loss" | "draw";
        whiteScore: number;
        greenScore: number;
        goals: number;
        assists: number;
        gwg: number;
        goalDetails: Array<{ team: string; other?: string; assist?: string }>;
      }> = [];

      let totalGoals = 0;
      let totalAssists = 0;
      let totalGwg = 0;
      const goalTypeCounts: Record<string, number> = {};

      for (const match of matches) {
        const lineup = match.lineup as any;
        if (!lineup) continue;

        const lineupEntries = lineup.lineup || {};
        const teamAName = (lineup.teamAName || "").toLowerCase();
        const isTeamAWhite = teamAIsWhite(teamAName);

        // Find this player in the lineup
        let playerTeam: "white" | "green" | null = null;
        let playerPosition = "";
        for (const [slotId, p] of Object.entries(lineupEntries)) {
          if (!p || typeof p !== "object" || !(p as any).name) continue;
          const key = getPlayerKey(p);
          if (key === input.name) {
            const info = getPlayerTeamFromSlot(slotId, isTeamAWhite);
            playerTeam = info.team;
            playerPosition = info.position || ((p as any).position || "").toUpperCase();
            break;
          }
        }

        if (!playerTeam) continue;

        const isWhiteWin = match.teamWhiteScore > match.teamGreenScore;
        const isGreenWin = match.teamGreenScore > match.teamWhiteScore;
        let result: "win" | "loss" | "draw" = "draw";
        if (playerTeam === "white" && isWhiteWin) result = "win";
        else if (playerTeam === "green" && isGreenWin) result = "win";
        else if (playerTeam === "white" && isGreenWin) result = "loss";
        else if (playerTeam === "green" && isWhiteWin) result = "loss";

        // Count goals and assists in this match
        let matchGoals = 0;
        let matchAssists = 0;
        let matchGwg = 0;
        const goalDetails: Array<{ team: string; other?: string; assist?: string }> = [];
        const goals = match.goalHistory as Array<{ team: string; scorer?: string; assist?: string; other?: string }> | null;
        if (goals && Array.isArray(goals)) {
          for (const goal of goals) {
            if (goal.scorer === input.name) {
              matchGoals++;
              goalDetails.push({ team: goal.team, other: goal.other, assist: goal.assist });
            }
            if (goal.assist === input.name) {
              matchAssists++;
            }
          }

          // Check GWG
          const gwgScorer = findGwgScorer(goals, match.teamWhiteScore, match.teamGreenScore);
          if (gwgScorer === input.name) matchGwg = 1;
        }

        totalGoals += matchGoals;
        totalAssists += matchAssists;
        totalGwg += matchGwg;

        for (const gd of goalDetails) {
          const gt = normalizeGoalType(gd.other);
          if (gt) goalTypeCounts[gt] = (goalTypeCounts[gt] || 0) + 1;
        }

        matchHistory.push({
          matchId: match.id,
          matchName: match.name,
          team: playerTeam,
          position: playerPosition,
          result,
          whiteScore: match.teamWhiteScore,
          greenScore: match.teamGreenScore,
          goals: matchGoals,
          assists: matchAssists,
          gwg: matchGwg,
          goalDetails,
        });
      }

      const wins = matchHistory.filter(m => m.result === "win").length;
      const losses = matchHistory.filter(m => m.result === "loss").length;
      const draws = matchHistory.filter(m => m.result === "draw").length;
      const matchesWhite = matchHistory.filter(m => m.team === "white").length;
      const matchesGreen = matchHistory.filter(m => m.team === "green").length;

      // Position statistics
      const positionCounts: Record<string, number> = {};
      for (const mh of matchHistory) {
        if (mh.position) {
          positionCounts[mh.position] = (positionCounts[mh.position] || 0) + 1;
        }
      }
      const positionStats = Object.entries(positionCounts)
        .map(([position, count]) => ({
          position,
          count,
          percentage: matchHistory.length > 0 ? Math.round((count / matchHistory.length) * 100) : 0,
        }))
        .sort((a, b) => b.count - a.count);

      // Find best match
      let bestMatch: {
        matchId: number;
        matchName: string;
        team: "white" | "green";
        position: string;
        result: "win" | "loss" | "draw";
        whiteScore: number;
        greenScore: number;
        goals: number;
        assists: number;
        points: number;
      } | null = null;
      for (const mh of matchHistory) {
        const pts = mh.goals + mh.assists;
        if (pts > 0 && (!bestMatch || pts > bestMatch.points || (pts === bestMatch.points && mh.goals > bestMatch.goals))) {
          bestMatch = { ...mh, points: pts };
        }
      }

      // Calculate streaks
      const chronological = [...matchHistory].reverse();
      let currentWinStreak = 0, maxWinStreak = 0;
      let currentLossStreak = 0, maxLossStreak = 0;
      let currentDrawStreak = 0, maxDrawStreak = 0;
      let currentUnbeatenStreak = 0, maxUnbeatenStreak = 0;
      let currentWinlessStreak = 0, maxWinlessStreak = 0;

      for (const mh of chronological) {
        if (mh.result === "win") {
          currentWinStreak++; currentLossStreak = 0; currentDrawStreak = 0;
          currentUnbeatenStreak++; currentWinlessStreak = 0;
        } else if (mh.result === "loss") {
          currentWinStreak = 0; currentLossStreak++; currentDrawStreak = 0;
          currentUnbeatenStreak = 0; currentWinlessStreak++;
        } else {
          currentWinStreak = 0; currentLossStreak = 0; currentDrawStreak++;
          currentUnbeatenStreak++; currentWinlessStreak++;
        }
        maxWinStreak = Math.max(maxWinStreak, currentWinStreak);
        maxLossStreak = Math.max(maxLossStreak, currentLossStreak);
        maxDrawStreak = Math.max(maxDrawStreak, currentDrawStreak);
        maxUnbeatenStreak = Math.max(maxUnbeatenStreak, currentUnbeatenStreak);
        maxWinlessStreak = Math.max(maxWinlessStreak, currentWinlessStreak);
      }

      // Monthly MVP
      const monthlyPlayerStats: Record<string, Record<string, { goals: number; assists: number; gwg: number; points: number }>> = {};
      for (const m of matches) {
        const mDate = m.matchEndTime || m.createdAt;
        if (!mDate) continue;
        const d = new Date(mDate);
        const monthKey = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
        if (!monthlyPlayerStats[monthKey]) monthlyPlayerStats[monthKey] = {};

        const mGoals = m.goalHistory as Array<{ team: string; scorer?: string; assist?: string; other?: string }> | null;
        if (!mGoals || !Array.isArray(mGoals)) continue;

        for (const g of mGoals) {
          if (g.scorer) {
            if (!monthlyPlayerStats[monthKey][g.scorer]) monthlyPlayerStats[monthKey][g.scorer] = { goals: 0, assists: 0, gwg: 0, points: 0 };
            monthlyPlayerStats[monthKey][g.scorer].goals++;
            monthlyPlayerStats[monthKey][g.scorer].points++;
          }
          if (g.assist) {
            if (!monthlyPlayerStats[monthKey][g.assist]) monthlyPlayerStats[monthKey][g.assist] = { goals: 0, assists: 0, gwg: 0, points: 0 };
            monthlyPlayerStats[monthKey][g.assist].assists++;
            monthlyPlayerStats[monthKey][g.assist].points++;
          }
        }

        const gwgScorer = findGwgScorer(mGoals, m.teamWhiteScore, m.teamGreenScore);
        if (gwgScorer && monthlyPlayerStats[monthKey][gwgScorer]) {
          monthlyPlayerStats[monthKey][gwgScorer].gwg++;
        }
      }

      const monthNames: Record<string, string> = {
        "01": "Januari", "02": "Februari", "03": "Mars", "04": "April",
        "05": "Maj", "06": "Juni", "07": "Juli", "08": "Augusti",
        "09": "September", "10": "Oktober", "11": "November", "12": "December",
      };
      const mvpMonths: Array<{ month: string; goals: number; assists: number; points: number; gwg: number }> = [];
      for (const [monthKey, players] of Object.entries(monthlyPlayerStats)) {
        const sorted = Object.entries(players).sort((a, b) => {
          if (b[1].points !== a[1].points) return b[1].points - a[1].points;
          if (b[1].goals !== a[1].goals) return b[1].goals - a[1].goals;
          if (b[1].assists !== a[1].assists) return b[1].assists - a[1].assists;
          return b[1].gwg - a[1].gwg;
        });
        if (sorted.length > 0 && sorted[0][0] === input.name) {
          const [year, month] = monthKey.split("-");
          const monthLabel = `${monthNames[month!] || month} ${year}`;
          const s = sorted[0][1];
          mvpMonths.push({ month: monthLabel, goals: s.goals, assists: s.assists, points: s.points, gwg: s.gwg });
        }
      }

      // Matchens stjärnor (namnet kan ha "#nr" på slutet)
      const bareName = input.name.replace(/\s*#\d+\s*$/, "").trim().toLowerCase();
      const myStars = starCounts(matches as never).find((x) => x.name.trim().toLowerCase() === bareName) ?? null;

      return {
        name: input.name,
        stars: myStars ? { stars3: myStars.stars3, stars2: myStars.stars2, stars1: myStars.stars1, total: myStars.total } : { stars3: 0, stars2: 0, stars1: 0, total: 0 },
        matchesPlayed: matchHistory.length,
        matchesWhite,
        matchesGreen,
        wins,
        losses,
        draws,
        totalGoals,
        totalAssists,
        totalGwg,
        winRate: matchHistory.length > 0 ? Math.round((wins / matchHistory.length) * 100) : 0,
        positionStats,
        goalTypes: goalTypeCounts,
        bestMatch,
        streaks: {
          longestWinStreak: maxWinStreak,
          longestLossStreak: maxLossStreak,
          longestDrawStreak: maxDrawStreak,
          longestUnbeatenStreak: maxUnbeatenStreak,
          longestWinlessStreak: maxWinlessStreak,
          currentWinStreak,
          currentLossStreak,
          currentUnbeatenStreak,
        },
        mvpMonths,
        matchHistory,
      };
    }),

  /** Head-to-head comparison between two players */
  headToHead: moduleProcedure("media", "cards", "stats", "players", "matches", "report")
    .input(z.object({
      player1: z.string(),
      player2: z.string(),
      from: z.string().optional(),
      to: z.string().optional(),
    }))
    .query(async ({ input }) => {
      const allMatches = await getAllMatchResults();
      const matches = filterMatchesByDate(allMatches, input.from, input.to);

      const stats = {
        player1: {
          name: input.player1,
          matchesPlayed: 0, matchesWhite: 0, matchesGreen: 0,
          wins: 0, losses: 0, draws: 0,
          goals: 0, assists: 0, points: 0,
          winRate: 0,
          sameTeamMatches: 0, oppositeTeamMatches: 0,
          positionCounts: {} as Record<string, number>,
        },
        player2: {
          name: input.player2,
          matchesPlayed: 0, matchesWhite: 0, matchesGreen: 0,
          wins: 0, losses: 0, draws: 0,
          goals: 0, assists: 0, points: 0,
          winRate: 0,
          sameTeamMatches: 0, oppositeTeamMatches: 0,
          positionCounts: {} as Record<string, number>,
        },
        sharedMatches: 0,
        sameTeamRecord: { wins: 0, losses: 0, draws: 0 },
        oppositeTeamRecord: { p1Wins: 0, p2Wins: 0, draws: 0 },
      };

      for (const match of matches) {
        const lineup = match.lineup as any;
        if (!lineup) continue;
        const lineupEntries = lineup.lineup || {};
        const teamAName = (lineup.teamAName || "").toLowerCase();
        const isTeamAWhite = teamAIsWhite(teamAName);

        let p1Team: "white" | "green" | null = null;
        let p2Team: "white" | "green" | null = null;
        let p1Pos = "";
        let p2Pos = "";

        for (const [slotId, p] of Object.entries(lineupEntries)) {
          if (!p || typeof p !== "object" || !(p as any).name) continue;
          const key = getPlayerKey(p);
          const info = getPlayerTeamFromSlot(slotId, isTeamAWhite);
          if (key === input.player1) { p1Team = info.team; p1Pos = info.position; }
          if (key === input.player2) { p2Team = info.team; p2Pos = info.position; }
        }

        const isWhiteWin = match.teamWhiteScore > match.teamGreenScore;
        const isGreenWin = match.teamGreenScore > match.teamWhiteScore;
        const isDraw = match.teamWhiteScore === match.teamGreenScore;

        const getResult = (team: "white" | "green"): "win" | "loss" | "draw" => {
          if (isDraw) return "draw";
          if (team === "white" && isWhiteWin) return "win";
          if (team === "green" && isGreenWin) return "win";
          return "loss";
        };

        const goals = match.goalHistory as Array<{ scorer?: string; assist?: string }> | null;
        let p1Goals = 0, p1Assists = 0, p2Goals = 0, p2Assists = 0;
        if (goals && Array.isArray(goals)) {
          for (const g of goals) {
            if (g.scorer === input.player1) p1Goals++;
            if (g.assist === input.player1) p1Assists++;
            if (g.scorer === input.player2) p2Goals++;
            if (g.assist === input.player2) p2Assists++;
          }
        }

        if (p1Team) {
          stats.player1.matchesPlayed++;
          if (p1Team === "white") stats.player1.matchesWhite++;
          else stats.player1.matchesGreen++;
          const r = getResult(p1Team);
          if (r === "win") stats.player1.wins++;
          else if (r === "loss") stats.player1.losses++;
          else stats.player1.draws++;
          stats.player1.goals += p1Goals;
          stats.player1.assists += p1Assists;
          if (p1Pos) stats.player1.positionCounts[p1Pos] = (stats.player1.positionCounts[p1Pos] || 0) + 1;
        }

        if (p2Team) {
          stats.player2.matchesPlayed++;
          if (p2Team === "white") stats.player2.matchesWhite++;
          else stats.player2.matchesGreen++;
          const r = getResult(p2Team);
          if (r === "win") stats.player2.wins++;
          else if (r === "loss") stats.player2.losses++;
          else stats.player2.draws++;
          stats.player2.goals += p2Goals;
          stats.player2.assists += p2Assists;
          if (p2Pos) stats.player2.positionCounts[p2Pos] = (stats.player2.positionCounts[p2Pos] || 0) + 1;
        }

        if (p1Team && p2Team) {
          stats.sharedMatches++;
          if (p1Team === p2Team) {
            stats.player1.sameTeamMatches++;
            stats.player2.sameTeamMatches++;
            const r = getResult(p1Team);
            if (r === "win") stats.sameTeamRecord.wins++;
            else if (r === "loss") stats.sameTeamRecord.losses++;
            else stats.sameTeamRecord.draws++;
          } else {
            stats.player1.oppositeTeamMatches++;
            stats.player2.oppositeTeamMatches++;
            const r1 = getResult(p1Team);
            if (r1 === "win") stats.oppositeTeamRecord.p1Wins++;
            else if (r1 === "loss") stats.oppositeTeamRecord.p2Wins++;
            else stats.oppositeTeamRecord.draws++;
          }
        }
      }

      stats.player1.points = stats.player1.goals + stats.player1.assists;
      stats.player2.points = stats.player2.goals + stats.player2.assists;
      stats.player1.winRate = stats.player1.matchesPlayed > 0 ? Math.round((stats.player1.wins / stats.player1.matchesPlayed) * 100) : 0;
      stats.player2.winRate = stats.player2.matchesPlayed > 0 ? Math.round((stats.player2.wins / stats.player2.matchesPlayed) * 100) : 0;

      return stats;
    }),

  /** Season Awards */
  seasonAwards: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const allMatches = await getAllMatchResults({ includeExternal: input?.includeExternal });
    const matches = filterMatchesByDate(allMatches, input?.from, input?.to);

    if (matches.length === 0) {
      return { awards: [], totalMatches: 0 };
    }

    const playerMap: Record<string, {
      name: string;
      matchesPlayed: number;
      wins: number; losses: number; draws: number;
      goals: number; assists: number; points: number; gwg: number;
      goalsAgainst: number; cleanSheets: number; gkMatches: number;
      maxWinStreak: number; currentWinStreak: number;
      maxUnbeatenStreak: number;
      bestMatchPoints: number; bestMatchName: string;
      bestMatchGoals: number; bestMatchAssists: number;
    }> = {};

    const ensurePlayer = (name: string) => {
      if (!playerMap[name]) {
        playerMap[name] = {
          name, matchesPlayed: 0, wins: 0, losses: 0, draws: 0,
          goals: 0, assists: 0, points: 0, gwg: 0,
          goalsAgainst: 0, cleanSheets: 0, gkMatches: 0,
          maxWinStreak: 0, currentWinStreak: 0,
          maxUnbeatenStreak: 0,
          bestMatchPoints: 0, bestMatchName: "", bestMatchGoals: 0, bestMatchAssists: 0,
        };
      }
    };

    const playerMatchResults: Record<string, Array<"win" | "loss" | "draw">> = {};

    for (const match of matches) {
      const lineup = match.lineup as any;
      const lineupEntries = lineup?.lineup || {};
      const teamAName = (lineup?.teamAName || "").toLowerCase();
      const isTeamAWhite = teamAIsWhite(teamAName);
      const isWhiteWin = match.teamWhiteScore > match.teamGreenScore;
      const isGreenWin = match.teamGreenScore > match.teamWhiteScore;
      const isDraw = match.teamWhiteScore === match.teamGreenScore;

      const matchPlayerGoals: Record<string, number> = {};
      const matchPlayerAssists: Record<string, number> = {};

      const goals = match.goalHistory as Array<{ team: string; scorer?: string; assist?: string; other?: string }> | null;
      if (goals && Array.isArray(goals)) {
        for (const goal of goals) {
          if (goal.scorer) matchPlayerGoals[goal.scorer] = (matchPlayerGoals[goal.scorer] || 0) + 1;
          if (goal.assist) matchPlayerAssists[goal.assist] = (matchPlayerAssists[goal.assist] || 0) + 1;
        }

        const gwgScorer = findGwgScorer(goals, match.teamWhiteScore, match.teamGreenScore);
        if (gwgScorer) {
          ensurePlayer(gwgScorer);
          playerMap[gwgScorer].gwg++;
        }
      }

      for (const [slotId, p] of Object.entries(lineupEntries)) {
        if (!p || typeof p !== "object" || !(p as any).name) continue;
        const playerKey = getPlayerKey(p);
        ensurePlayer(playerKey);

        const { team: playerTeam } = getPlayerTeamFromSlot(slotId, isTeamAWhite);
        playerMap[playerKey].matchesPlayed++;

        let result: "win" | "loss" | "draw" = "draw";
        if (isDraw) {
          playerMap[playerKey].draws++;
        } else if ((playerTeam === "white" && isWhiteWin) || (playerTeam === "green" && isGreenWin)) {
          playerMap[playerKey].wins++;
          result = "win";
        } else {
          playerMap[playerKey].losses++;
          result = "loss";
        }

        if (!playerMatchResults[playerKey]) playerMatchResults[playerKey] = [];
        playerMatchResults[playerKey].push(result);

        if (slotId.includes("-gk-")) {
          playerMap[playerKey].gkMatches++;
          const goalsAgainst = playerTeam === "white" ? match.teamGreenScore : match.teamWhiteScore;
          playerMap[playerKey].goalsAgainst += goalsAgainst;
          if (goalsAgainst === 0) playerMap[playerKey].cleanSheets++;
        }

        const mGoals = matchPlayerGoals[playerKey] || 0;
        const mAssists = matchPlayerAssists[playerKey] || 0;
        const mPoints = mGoals + mAssists;
        if (mPoints > playerMap[playerKey].bestMatchPoints) {
          playerMap[playerKey].bestMatchPoints = mPoints;
          playerMap[playerKey].bestMatchName = match.name;
          playerMap[playerKey].bestMatchGoals = mGoals;
          playerMap[playerKey].bestMatchAssists = mAssists;
        }
      }

      for (const [player, g] of Object.entries(matchPlayerGoals)) {
        ensurePlayer(player);
        playerMap[player].goals += g;
      }
      for (const [player, a] of Object.entries(matchPlayerAssists)) {
        ensurePlayer(player);
        playerMap[player].assists += a;
      }
    }

    for (const player of Object.values(playerMap)) {
      player.points = player.goals + player.assists;
      const results = playerMatchResults[player.name] || [];
      let curWin = 0, maxWin = 0, curUnbeaten = 0, maxUnbeaten = 0;
      for (const r of results) {
        if (r === "win") { curWin++; curUnbeaten++; }
        else if (r === "draw") { curWin = 0; curUnbeaten++; }
        else { curWin = 0; curUnbeaten = 0; }
        maxWin = Math.max(maxWin, curWin);
        maxUnbeaten = Math.max(maxUnbeaten, curUnbeaten);
      }
      player.maxWinStreak = maxWin;
      player.currentWinStreak = curWin;
      player.maxUnbeatenStreak = maxUnbeaten;
    }

    const players = Object.values(playerMap).filter(p => p.matchesPlayed >= 1 || p.goals > 0 || p.assists > 0);
    const minMatches = Math.max(1, Math.floor(matches.length * 0.3));

    const awards: Array<{
      id: string; title: string; emoji: string; winner: string;
      value: string; description: string; runnerUp?: string; runnerUpValue?: string; third?: string; thirdValue?: string;
    }> = [];

    // 1. Skyttekung
    const byGoals = [...players].sort((a, b) => b.goals - a.goals || b.points - a.points);
    if (byGoals.length > 0 && byGoals[0].goals > 0) {
      awards.push({ id: "top_scorer", title: "Skyttekung", emoji: "\uD83C\uDFD2", winner: byGoals[0].name, value: `${byGoals[0].goals} G`, description: "Flest gjorda mål under säsongen", runnerUp: byGoals[1]?.name, runnerUpValue: byGoals[1] ? `${byGoals[1].goals} G` : undefined, third: byGoals[2]?.name, thirdValue: byGoals[2] ? `${byGoals[2].goals} G` : undefined });
    }

    // 2. Poängkung
    const byPoints = [...players].sort((a, b) => b.points - a.points || b.goals - a.goals || b.assists - a.assists || b.gwg - a.gwg);
    if (byPoints.length > 0 && byPoints[0].points > 0) {
      awards.push({ id: "points_leader", title: "Poängkung", emoji: "\uD83D\uDC51", winner: byPoints[0].name, value: `${byPoints[0].points} P (${byPoints[0].goals} G + ${byPoints[0].assists} A)`, description: "Flest poäng (mål + assist) under säsongen", runnerUp: byPoints[1]?.name, runnerUpValue: byPoints[1] ? `${byPoints[1].points} P` : undefined, third: byPoints[2]?.name, thirdValue: byPoints[2] ? `${byPoints[2].points} P` : undefined });
    }

    // 3. Assistkung
    const byAssists = [...players].sort((a, b) => b.assists - a.assists || b.points - a.points);
    if (byAssists.length > 0 && byAssists[0].assists > 0) {
      awards.push({ id: "assist_leader", title: "Assistkung", emoji: "\uD83E\uDD1D", winner: byAssists[0].name, value: `${byAssists[0].assists} A`, description: "Flest assist under säsongen", runnerUp: byAssists[1]?.name, runnerUpValue: byAssists[1] ? `${byAssists[1].assists} A` : undefined, third: byAssists[2]?.name, thirdValue: byAssists[2] ? `${byAssists[2].assists} A` : undefined });
    }

    // 4. Mr. Clutch
    const byGwg = [...players].sort((a, b) => b.gwg - a.gwg || b.goals - a.goals);
    if (byGwg.length > 0 && byGwg[0].gwg > 0) {
      awards.push({ id: "mr_clutch", title: "Mr. Clutch", emoji: "\u26A1", winner: byGwg[0].name, value: `${byGwg[0].gwg} GWG`, description: "Flest avgörande mål (Game Winning Goals)", runnerUp: byGwg[1]?.name, runnerUpValue: byGwg[1] ? `${byGwg[1].gwg} GWG` : undefined, third: byGwg[2]?.name, thirdValue: byGwg[2] ? `${byGwg[2].gwg} GWG` : undefined });
    }

    // 5. Vinnaren
    const eligibleWinRate = players.filter(p => p.matchesPlayed >= minMatches);
    const byWinRate = [...eligibleWinRate].sort((a, b) => (b.wins / b.matchesPlayed) - (a.wins / a.matchesPlayed) || b.wins - a.wins);
    if (byWinRate.length > 0 && byWinRate[0].wins > 0) {
      const wr = Math.round((byWinRate[0].wins / byWinRate[0].matchesPlayed) * 100);
      awards.push({ id: "best_winner", title: "Vinnaren", emoji: "\uD83C\uDFC6", winner: byWinRate[0].name, value: `${wr}% (${byWinRate[0].wins} W / ${byWinRate[0].matchesPlayed} GP)`, description: `Högsta vinstprocent (min ${minMatches} matcher)`, runnerUp: byWinRate[1]?.name, runnerUpValue: byWinRate[1] ? `${Math.round((byWinRate[1].wins / byWinRate[1].matchesPlayed) * 100)}%` : undefined, third: byWinRate[2]?.name, thirdValue: byWinRate[2] ? `${Math.round((byWinRate[2].wins / byWinRate[2].matchesPlayed) * 100)}%` : undefined });
    }

    // 6. Järnmannen
    const byMatches = [...players].sort((a, b) => b.matchesPlayed - a.matchesPlayed);
    if (byMatches.length > 0) {
      awards.push({ id: "iron_man", title: "Järnmannen", emoji: "\uD83D\uDCAA", winner: byMatches[0].name, value: `${byMatches[0].matchesPlayed} GP`, description: "Flest spelade matcher under säsongen", runnerUp: byMatches[1]?.name, runnerUpValue: byMatches[1] ? `${byMatches[1].matchesPlayed} GP` : undefined, third: byMatches[2]?.name, thirdValue: byMatches[2] ? `${byMatches[2].matchesPlayed} GP` : undefined });
    }

    // 7. Bästa sviten
    const byWinStreak = [...players].sort((a, b) => b.maxWinStreak - a.maxWinStreak || b.wins - a.wins);
    if (byWinStreak.length > 0 && byWinStreak[0].maxWinStreak > 1) {
      awards.push({ id: "best_streak", title: "Bästa sviten", emoji: "\uD83D\uDD25", winner: byWinStreak[0].name, value: `${byWinStreak[0].maxWinStreak} raka vinster`, description: "Längsta vinstsviten under säsongen", runnerUp: byWinStreak[1]?.name, runnerUpValue: byWinStreak[1]?.maxWinStreak > 1 ? `${byWinStreak[1].maxWinStreak} raka vinster` : undefined, third: byWinStreak[2]?.name, thirdValue: byWinStreak[2]?.maxWinStreak > 1 ? `${byWinStreak[2].maxWinStreak} raka vinster` : undefined });
    }

    // 8. Obesegrad
    const byUnbeaten = [...players].sort((a, b) => b.maxUnbeatenStreak - a.maxUnbeatenStreak);
    if (byUnbeaten.length > 0 && byUnbeaten[0].maxUnbeatenStreak > 2) {
      awards.push({ id: "unbeaten", title: "Obesegrad", emoji: "\uD83D\uDEE1\uFE0F", winner: byUnbeaten[0].name, value: `${byUnbeaten[0].maxUnbeatenStreak} matcher utan förlust`, description: "Längsta obesegrade sviten", runnerUp: byUnbeaten[1]?.name, runnerUpValue: byUnbeaten[1]?.maxUnbeatenStreak > 2 ? `${byUnbeaten[1].maxUnbeatenStreak} matcher` : undefined, third: byUnbeaten[2]?.name, thirdValue: byUnbeaten[2]?.maxUnbeatenStreak > 2 ? `${byUnbeaten[2].maxUnbeatenStreak} matcher` : undefined });
    }

    // 9. Matchens spelare
    const byBestMatch = [...players].sort((a, b) => b.bestMatchPoints - a.bestMatchPoints || b.bestMatchGoals - a.bestMatchGoals);
    if (byBestMatch.length > 0 && byBestMatch[0].bestMatchPoints > 0) {
      awards.push({ id: "best_match", title: "Matchens spelare", emoji: "\u2B50", winner: byBestMatch[0].name, value: `${byBestMatch[0].bestMatchPoints} P (${byBestMatch[0].bestMatchGoals} G + ${byBestMatch[0].bestMatchAssists} A)`, description: `Bästa enskilda matchprestationen — ${byBestMatch[0].bestMatchName}`, runnerUp: byBestMatch[1]?.name, runnerUpValue: byBestMatch[1]?.bestMatchPoints > 0 ? `${byBestMatch[1].bestMatchPoints} P` : undefined, third: byBestMatch[2]?.name, thirdValue: byBestMatch[2]?.bestMatchPoints > 0 ? `${byBestMatch[2].bestMatchPoints} P` : undefined });
    }

    // 10. Bästa målvakt
    const goalkeepers = players.filter(p => p.gkMatches >= 1);
    const byGk = [...goalkeepers].sort((a, b) => (a.goalsAgainst / a.gkMatches) - (b.goalsAgainst / b.gkMatches) || b.cleanSheets - a.cleanSheets);
    if (byGk.length > 0) {
      const gaPer = (byGk[0].goalsAgainst / byGk[0].gkMatches).toFixed(1);
      awards.push({ id: "best_goalkeeper", title: "Bästa målvakt", emoji: "\uD83E\uDD45", winner: byGk[0].name, value: `${gaPer} GA/GP, ${byGk[0].cleanSheets} SO`, description: `Lägst insläppta mål per match (${byGk[0].gkMatches} matcher i mål)`, runnerUp: byGk[1]?.name, runnerUpValue: byGk[1] ? `${(byGk[1].goalsAgainst / byGk[1].gkMatches).toFixed(1)} GA/GP` : undefined, third: byGk[2]?.name, thirdValue: byGk[2] ? `${(byGk[2].goalsAgainst / byGk[2].gkMatches).toFixed(1)} GA/GP` : undefined });
    }

    return { awards, totalMatches: matches.length };
  }),

  /** Aggregated season statistics */
  seasonStats: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const allMatches = await getAllMatchResults({ includeExternal: input?.includeExternal });
    const matches = filterMatchesByDate(allMatches, input?.from, input?.to);
    if (matches.length === 0) {
      return {
        totalMatches: 0, whiteWins: 0, greenWins: 0, draws: 0,
        totalGoalsWhite: 0, totalGoalsGreen: 0,
        topScorers: [] as { name: string; goals: number; assists: number; gwg: number; points: number; team: string; matches: number }[],
        starLeaders: [] as import("../starStats").StarCount[],
        recentForm: [] as { name: string; whiteScore: number; greenScore: number }[],
        biggestWinWhite: null as { name: string; matchId: number; whiteScore: number; greenScore: number } | null,
        biggestWinGreen: null as { name: string; matchId: number; whiteScore: number; greenScore: number } | null,
        highestScoringMatch: null as { name: string; matchId: number; whiteScore: number; greenScore: number; totalGoals: number } | null,
        goalTypes: [] as { type: string; count: number }[],
        playerRecordGoals: null as { playerName: string; goals: number; matchName: string; matchId: number } | null,
        playerRecordAssists: null as { playerName: string; assists: number; matchName: string; matchId: number } | null,
        playerRecordPoints: null as { playerName: string; points: number; goals: number; assists: number; matchName: string; matchId: number } | null,
        monthlyMvp: [] as { month: string; playerName: string; goals: number; assists: number; points: number; gwg: number; matches: number }[],
        monthlyGoalie: [] as MonthlyGoalie[],
        extraRecords: [] as ExtraRecord[],
      };
    }

    let whiteWins = 0, greenWins = 0, draws = 0;
    let totalGoalsWhite = 0, totalGoalsGreen = 0;
    const playerStats: Record<string, { goals: number; assists: number; gwg: number; team: string; matches: number }> = {};
    const goalTypes: Record<string, number> = {};

    let biggestWinWhite: { name: string; matchId: number; whiteScore: number; greenScore: number; diff: number } | null = null;
    let biggestWinGreen: { name: string; matchId: number; whiteScore: number; greenScore: number; diff: number } | null = null;
    let highestScoringMatch: { name: string; matchId: number; whiteScore: number; greenScore: number; totalGoals: number } | null = null;

    let playerRecordGoals: { playerName: string; goals: number; matchName: string; matchId: number } | null = null;
    let playerRecordAssists: { playerName: string; assists: number; matchName: string; matchId: number } | null = null;
    let playerRecordPoints: { playerName: string; points: number; goals: number; assists: number; matchName: string; matchId: number } | null = null;

    const monthlyPlayerStats: Record<string, Record<string, { goals: number; assists: number; gwg: number; matches: Set<number> }>> = {};
    // Allt räknas per spelar-ID (namnbyten slår igenom); namnet hämtas från senaste målet/registret.
    const nameOf = new Map<string, string>();
    const played = new Map<string, number>();
    const monthlyPlayed = new Map<string, Map<string, Set<number>>>();

    for (const match of matches) {
      // Lagsiffror (Vita/Gröna) bara för internmatcher – externa räknas bara för spelarna
      if (match.opponentId == null) {
      totalGoalsWhite += match.teamWhiteScore;
      totalGoalsGreen += match.teamGreenScore;

      if (match.teamWhiteScore > match.teamGreenScore) whiteWins++;
      else if (match.teamGreenScore > match.teamWhiteScore) greenWins++;
      else draws++;

      const totalGoals = match.teamWhiteScore + match.teamGreenScore;
      if (!highestScoringMatch || totalGoals > highestScoringMatch.totalGoals) {
        highestScoringMatch = { name: match.name, matchId: match.id, whiteScore: match.teamWhiteScore, greenScore: match.teamGreenScore, totalGoals };
      }

      const whiteDiff = match.teamWhiteScore - match.teamGreenScore;
      if (whiteDiff > 0 && (!biggestWinWhite || whiteDiff > biggestWinWhite.diff)) {
        biggestWinWhite = { name: match.name, matchId: match.id, whiteScore: match.teamWhiteScore, greenScore: match.teamGreenScore, diff: whiteDiff };
      }
      const greenDiff = match.teamGreenScore - match.teamWhiteScore;
      if (greenDiff > 0 && (!biggestWinGreen || greenDiff > biggestWinGreen.diff)) {
        biggestWinGreen = { name: match.name, matchId: match.id, whiteScore: match.teamWhiteScore, greenScore: match.teamGreenScore, diff: greenDiff };
      }
      }

      const goals = match.goalHistory as Array<{ team: string; scorer?: string; scorerId?: string; assist?: string; assistId?: string; other?: string }> | null;
      const matchDateForPlayed = match.createdAt ? new Date(match.createdAt) : null;
      const playedHere = playedKeys(match);
      for (const g of Array.isArray(goals) ? goals : []) {
        for (const k of [statKey(g.scorerId, g.scorer), statKey(g.assistId, g.assist)]) if (k) playedHere.add(k);
      }
      for (const k of playedHere) {
        played.set(k, (played.get(k) ?? 0) + 1);
        if (matchDateForPlayed) {
          const mk = `${matchDateForPlayed.getFullYear()}-${String(matchDateForPlayed.getMonth() + 1).padStart(2, "0")}`;
          if (!monthlyPlayed.has(mk)) monthlyPlayed.set(mk, new Map());
          const mm = monthlyPlayed.get(mk)!;
          if (!mm.has(k)) mm.set(k, new Set());
          mm.get(k)!.add(match.id);
        }
      }
      if (goals && Array.isArray(goals)) {
        const matchPlayerGoals: Record<string, number> = {};
        const matchPlayerAssists: Record<string, number> = {};

        for (const goal of goals) {
          const sk = statKey(goal.scorerId, goal.scorer);
          const ak = statKey(goal.assistId, goal.assist);
          if (sk) {
            if (goal.scorer) nameOf.set(sk, goal.scorer);
            if (!playerStats[sk]) playerStats[sk] = { goals: 0, assists: 0, gwg: 0, team: goal.team, matches: 0 };
            playerStats[sk].goals++;
            matchPlayerGoals[sk] = (matchPlayerGoals[sk] || 0) + 1;
          }
          if (ak) {
            if (goal.assist) nameOf.set(ak, goal.assist);
            if (!playerStats[ak]) playerStats[ak] = { goals: 0, assists: 0, gwg: 0, team: goal.team, matches: 0 };
            playerStats[ak].assists++;
            matchPlayerAssists[ak] = (matchPlayerAssists[ak] || 0) + 1;
          }
          const key = normalizeGoalType(goal.other);
          if (key) goalTypes[key] = (goalTypes[key] || 0) + 1;
        }

        const gwgScorer = findGwgKey(goals, match.teamWhiteScore, match.teamGreenScore);
        if (gwgScorer && playerStats[gwgScorer]) {
          playerStats[gwgScorer].gwg++;
        }

        for (const [player, g] of Object.entries(matchPlayerGoals)) {
          if (!playerRecordGoals || g > playerRecordGoals.goals) {
            playerRecordGoals = { playerName: nameOf.get(player) ?? player, goals: g, matchName: match.name, matchId: match.id };
          }
        }
        for (const [player, a] of Object.entries(matchPlayerAssists)) {
          if (!playerRecordAssists || a > playerRecordAssists.assists) {
            playerRecordAssists = { playerName: nameOf.get(player) ?? player, assists: a, matchName: match.name, matchId: match.id };
          }
        }
        const allPlayers = Array.from(new Set([...Object.keys(matchPlayerGoals), ...Object.keys(matchPlayerAssists)]));
        for (const player of allPlayers) {
          const g = matchPlayerGoals[player] || 0;
          const a = matchPlayerAssists[player] || 0;
          const pts = g + a;
          if (!playerRecordPoints || pts > playerRecordPoints.points) {
            playerRecordPoints = { playerName: nameOf.get(player) ?? player, points: pts, goals: g, assists: a, matchName: match.name, matchId: match.id };
          }
        }

        // Monthly MVP tracking
        const matchDate = match.createdAt ? new Date(match.createdAt) : null;
        if (matchDate) {
          const monthKey = `${matchDate.getFullYear()}-${String(matchDate.getMonth() + 1).padStart(2, "0")}`;
          if (!monthlyPlayerStats[monthKey]) monthlyPlayerStats[monthKey] = {};
          const mps = monthlyPlayerStats[monthKey];
          for (const [player, g] of Object.entries(matchPlayerGoals)) {
            if (!mps[player]) mps[player] = { goals: 0, assists: 0, gwg: 0, matches: new Set() };
            mps[player].goals += g;
            mps[player].matches.add(match.id);
          }
          for (const [player, a] of Object.entries(matchPlayerAssists)) {
            if (!mps[player]) mps[player] = { goals: 0, assists: 0, gwg: 0, matches: new Set() };
            mps[player].assists += a;
            mps[player].matches.add(match.id);
          }
          if (gwgScorer) {
            if (!mps[gwgScorer]) mps[gwgScorer] = { goals: 0, assists: 0, gwg: 0, matches: new Set() };
            mps[gwgScorer].gwg++;
            mps[gwgScorer].matches.add(match.id);
          }
        }
      }
    }

    const monthlyMvp = Object.entries(monthlyPlayerStats)
      .map(([month, players]) => {
        let bestPlayer = "", bestPoints = -1, bestGwg = -1, bestGoals = 0, bestAssists = 0, bestMatches = 0;
        for (const [player, stats] of Object.entries(players)) {
          const pts = stats.goals + stats.assists;
          if (pts > bestPoints || (pts === bestPoints && stats.gwg > bestGwg)) {
            bestPlayer = player; bestPoints = pts; bestGwg = stats.gwg;
            bestGoals = stats.goals; bestAssists = stats.assists; bestMatches = stats.matches.size;
          }
        }
        const playedInMonth = monthlyPlayed.get(month)?.get(bestPlayer)?.size;
        return { month, playerName: nameOf.get(bestPlayer) ?? bestPlayer, goals: bestGoals, assists: bestAssists, points: bestPoints, gwg: bestGwg, matches: Math.max(playedInMonth ?? 0, bestMatches) };
      })
      .sort((a, b) => b.month.localeCompare(a.month));

    const topScorers = Object.entries(playerStats)
      .map(([key, stats]) => ({ name: nameOf.get(key) ?? key, id: key.startsWith("id:") ? key.slice(3) : undefined, goals: stats.goals, assists: stats.assists, gwg: stats.gwg, points: stats.goals + stats.assists, team: stats.team, matches: played.get(key) ?? 0 }))
      .sort((a, b) => b.points - a.points || b.goals - a.goals || b.assists - a.assists || b.gwg - a.gwg);

    const recentForm = matches.slice(0, 20).map(m => ({ name: m.name, whiteScore: m.teamWhiteScore, greenScore: m.teamGreenScore }));

    // Månadens målvakt (gemensam speltidsberäkning): lägst insläppta/60 (minst 30 min i mål), sedan flest vinster
    const regNames = new Map((await listPlayers()).map((p) => [p.id, p.name]));
    const byMonth = new Map<string, typeof matches>();
    for (const m of matches) {
      const d = m.createdAt ? new Date(m.createdAt) : null;
      if (!d) continue;
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      byMonth.set(k, [...(byMonth.get(k) ?? []), m]);
    }
    const monthlyGoalie: MonthlyGoalie[] = [...byMonth.entries()].map(([month, ms]) => {
      const gks = iceTimeRows(ms as never, regNames).filter((r) => r.byPos.MV > 0);
      const best = [...gks].sort((a, b) => (a.ga60 ?? 99) - (b.ga60 ?? 99) || b.gkWins - a.gkWins || b.shutouts - a.shutouts)[0];
      return best ? { month, playerName: best.name, gkMatches: best.gkMatches, gkWins: best.gkWins, ga60: best.ga60, shutouts: best.shutouts } : null;
    }).filter((x): x is MonthlyGoalie => !!x).sort((a, b) => b.month.localeCompare(a.month));

    const extraRecords = computeExtraRecords(matches as never, iceTimeRows(matches as never, regNames));

    return {
      totalMatches: matches.length, whiteWins, greenWins, draws, totalGoalsWhite, totalGoalsGreen,
      topScorers, recentForm,
      // Matchens stjärnor per spelare (samma som i matchrapporterna)
      starLeaders: starCounts(matches as never),
      biggestWinWhite: biggestWinWhite ? { name: biggestWinWhite.name, matchId: biggestWinWhite.matchId, whiteScore: biggestWinWhite.whiteScore, greenScore: biggestWinWhite.greenScore } : null,
      biggestWinGreen: biggestWinGreen ? { name: biggestWinGreen.name, matchId: biggestWinGreen.matchId, whiteScore: biggestWinGreen.whiteScore, greenScore: biggestWinGreen.greenScore } : null,
      highestScoringMatch, playerRecordGoals, playerRecordAssists, playerRecordPoints,
      goalTypes: Object.entries(goalTypes).map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
      monthlyMvp, monthlyGoalie, extraRecords,
    };
  }),

  /** Matcherna i perioden i detalj (mål, stjärnor, lagen med speltid) – Statistik → Export, för Stålbladet */
  matchLog: moduleProcedure("media").input(dateRangeInput).query(async ({ input }) => {
    const all = await getAllMatchResults({ includeExternal: input?.includeExternal });
    const matches = filterMatchesByDate(all, input?.from, input?.to);
    const registry = new Map((await listPlayers()).map((p) => [p.id, p.name]));
    const opponents = new Map((await listOpponents(true)).map((o) => [o.id, o.name]));
    // "Värt att skriva om" räknas mot hela säsongen fram till periodens slut (en vecka
    // eller månad ska kunna säga "första målet för säsongen"), inte bara perioden
    const { seasonFrom, seasonTo } = await getCurrentPeriods();
    const from = input?.from && input.from >= seasonFrom && input.from <= seasonTo ? seasonFrom : input?.from;
    const context = matchLog(filterMatchesByDate(all, from, input?.to) as never, registry, opponents);
    const lines = matchStorylines(context);
    return matchLog(matches as never, registry, opponents).map((m) => ({ ...m, storylines: lines.get(m.id) ?? [] }));
  }),

  /** Team comparison (Vita vs Gröna) */
  /** Serietabellen (2 p vinst, 1 p oavgjort) och matchserien i perioden – bara internmatcher. */
  standings: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const matches = filterMatchesByDate(await getAllMatchResults(), input?.from, input?.to);
    return { rows: standings(matches), series: series(matches) };
  }),

  /** Finalen för innevarande hockeyår (seedning, matchserie, vinnare och mästarlaget). */
  final: moduleProcedure("media", "cards", "stats", "players", "matches", "report").query(() => finalStatus()),
  /** Markera finalen som avgjord (eller ångra) – bara Admin. */
  setFinalWinner: adminProcedure
    .input(z.object({ season: z.string().regex(/^\d{2}\/\d{2}$/), winner: z.enum(["white", "green"]).nullable() }))
    .mutation(async ({ input, ctx }) => {
      await setFinalWinner(input.season, input.winner, (ctx as { session?: { memberId?: number } }).session?.memberId ? `medlem ${(ctx as { session?: { memberId?: number } }).session!.memberId}` : "admin");
      return { ok: true };
    }),

  teamComparison: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(dateRangeInput).query(async ({ input }) => {
    const allMatches = await getAllMatchResults();
    const matches = filterMatchesByDate(allMatches, input?.from, input?.to);

    let whiteWins = 0, greenWins = 0, draws = 0;
    let whiteGoals = 0, greenGoals = 0;
    let whiteCleanSheets = 0, greenCleanSheets = 0;
    let whiteGwg = 0, greenGwg = 0;
    let whitePenalties = 0, greenPenalties = 0;
    const whitePlayers = new Set<string>();
    const greenPlayers = new Set<string>();
    let whiteTotalPoints = 0, greenTotalPoints = 0;

    for (const match of matches) {
      whiteGoals += match.teamWhiteScore;
      greenGoals += match.teamGreenScore;

      if (match.teamWhiteScore > match.teamGreenScore) whiteWins++;
      else if (match.teamGreenScore > match.teamWhiteScore) greenWins++;
      else draws++;

      if (match.teamGreenScore === 0) whiteCleanSheets++;
      if (match.teamWhiteScore === 0) greenCleanSheets++;

      const lineup = match.lineup as any;
      if (lineup) {
        const lineupEntries = lineup.lineup || {};
        const teamAName = (lineup.teamAName || "").toLowerCase();
        const isTeamAWhite = teamAIsWhite(teamAName);

        for (const [slotId, p] of Object.entries(lineupEntries)) {
          if (!p || typeof p !== "object" || !(p as any).name) continue;
          const key = getPlayerKey(p);
          const isTeamA = slotId.startsWith("team-a");
          if ((isTeamA && isTeamAWhite) || (!isTeamA && !isTeamAWhite)) {
            whitePlayers.add(key);
          } else {
            greenPlayers.add(key);
          }
        }
      }

      const goals = match.goalHistory as Array<{ team?: string; scorer?: string; assist?: string; other?: string }> | null;
      if (goals && Array.isArray(goals)) {
        for (const g of goals) {
          const gt = (g.team || "").toLowerCase();
          const isWhiteGoal = normalizeTeamKey(gt) === "white";
          if (isWhiteGoal) {
            whiteTotalPoints++;
            if (g.assist) whiteTotalPoints++;
            if (g.other === "Straff") whitePenalties++;
          } else {
            greenTotalPoints++;
            if (g.assist) greenTotalPoints++;
            if (g.other === "Straff") greenPenalties++;
          }
        }

        const gwgScorer = findGwgScorer(goals as any, match.teamWhiteScore, match.teamGreenScore);
        if (gwgScorer) {
          // Determine which team scored the GWG
          if (match.teamWhiteScore > match.teamGreenScore) whiteGwg++;
          else greenGwg++;
        }
      }
    }

    const totalMatches = matches.length || 1;

    return {
      totalMatches: matches.length,
      white: {
        wins: whiteWins, goals: whiteGoals,
        goalsPerMatch: Math.round((whiteGoals / totalMatches) * 10) / 10,
        cleanSheets: whiteCleanSheets, gwg: whiteGwg,
        uniquePlayers: whitePlayers.size,
        winRate: Math.round((whiteWins / totalMatches) * 100),
        totalPoints: whiteTotalPoints,
        pointsPerMatch: Math.round((whiteTotalPoints / totalMatches) * 10) / 10,
        penalties: whitePenalties,
        penaltiesPerMatch: Math.round((whitePenalties / totalMatches) * 100) / 100,
      },
      green: {
        wins: greenWins, goals: greenGoals,
        goalsPerMatch: Math.round((greenGoals / totalMatches) * 10) / 10,
        cleanSheets: greenCleanSheets, gwg: greenGwg,
        uniquePlayers: greenPlayers.size,
        winRate: Math.round((greenWins / totalMatches) * 100),
        totalPoints: greenTotalPoints,
        pointsPerMatch: Math.round((greenTotalPoints / totalMatches) * 10) / 10,
        penalties: greenPenalties,
        penaltiesPerMatch: Math.round((greenPenalties / totalMatches) * 100) / 100,
      },
      draws,
    };
  }),
});
