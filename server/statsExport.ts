/**
 * Matcherna i en period, i detalj, för Statistik → Export (underlag till en
 * AI som skriver artiklar till Stålbladet): datum, plats, resultat, målen i
 * tidsordning med minut, matchens stjärnor och lagen per kedja med speltid.
 * Bara namn och hockeysiffror – inga kontaktuppgifter.
 */
import { goalsOldestFirst, winningGoalIndex } from "../shared/goalOrder";
import { iceTimeBySlot, matchMinutes, slotKind } from "../shared/iceTime";
import { isTeamAWhite, normalizeTeamKey, type TeamKey } from "../shared/teams";
import { normalizeGoalType } from "./playerHistory";
import { starsOfMatch } from "./starStats";
import { starCounts } from "../client/src/lib/starsOfGame";
import { stockholmParts } from "../shared/activities";

type Slot = { id?: string; name?: string; number?: string };
export type ExportMatchInput = {
  id: number; name: string; teamWhiteScore: number; teamGreenScore: number;
  goalHistory: unknown; lineup?: unknown; report?: { stars?: string[]; title?: string | null } | null;
  matchStartTime?: Date | string | null; matchEndTime?: Date | string | null; createdAt?: Date | string | null;
  plannedMinutes?: number | null; location?: string | null; opponentId?: number | null;
};

export interface ExportGoal { minute: number | null; team: TeamKey; scorer: string; assist: string; type: string; score: string; gwg: boolean }
export interface ExportLine { label: string; players: Array<{ name: string; pos: string; minutes: number }> }
export interface ExportMatch {
  id: number; start: string; location: string; opponent: string | null; title: string;
  white: number; green: number; minutes: number;
  goals: ExportGoal[]; stars: string[]; /** Antal stjärnor per namn i stars (två nollor ger 3 på båda) */ starCounts: number[]; teams: Record<TeamKey, ExportLine[]>;
}

/**
 * Målets minut räknat från matchstart (1 = första minuten), eller null.
 * Tiden sparas som klockslag i svensk tid ("22:02:57", match_goals.time);
 * äldre data kan ha en fullständig tidpunkt.
 */
export function goalMinute(time: string | undefined, start: Date | string | null | undefined): number | null {
  if (!time || !start) return null;
  const st = new Date(start);
  if (!Number.isFinite(st.getTime())) return null;
  let sec: number;
  const clock = time.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (clock) {
    const [h, mi] = stockholmParts(st).time.split(":").map(Number);
    sec = Number(clock[1]) * 3600 + Number(clock[2]) * 60 + Number(clock[3] ?? 0) - (h * 3600 + mi * 60 + st.getSeconds());
    if (sec < -3600) sec += 86400; // efter midnatt
  } else {
    const t = new Date(time).getTime();
    if (!Number.isFinite(t)) return null;
    sec = (t - st.getTime()) / 1000;
  }
  if (sec < 0 || sec >= 240 * 60) return null;
  return Math.floor(sec / 60) + 1;
}

const bare = (n: string | undefined) => (n ?? "").replace(/\s*#\d*\s*$/, "").trim();
const POS: Record<string, string> = { c: "C", lw: "LW", rw: "RW" };

/** Positionen som den visas (G, D, C, LW, RW, F) och kedjan/backparet ur platsens id. */
function slotInfo(slotId: string): { group: string; order: number; pos: string } | null {
  const k = slotKind(slotId);
  if (!k) return null;
  if (k.pos === "MV") return { group: "Målvakt", order: 0, pos: "G" };
  const n = Number(slotId.match(/-(?:def|fwd)-(\d+)/)?.[1] ?? 1);
  if (k.pos === "B") return { group: `Backpar ${n}`, order: 100 + n, pos: "D" };
  return { group: `Kedja ${n}`, order: 10 + n, pos: POS[slotId.split("-").pop() ?? ""] ?? "F" };
}

export function matchLog(matches: ExportMatchInput[], registry: Map<string, string>, opponents: Map<number, string>): ExportMatch[] {
  const when = (m: ExportMatchInput) => new Date(m.matchStartTime ?? m.createdAt ?? 0).getTime();
  return [...matches].sort((a, b) => when(a) - when(b)).map((m) => {
    const wrap = (m.lineup ?? null) as { teamAName?: string; lineup?: Record<string, Slot | null> } | null;
    const slots = wrap?.lineup ?? {};
    const aWhite = isTeamAWhite(wrap?.teamAName);
    const len = m.plannedMinutes ?? matchMinutes(m.matchStartTime, m.matchEndTime ?? m.createdAt);
    const nameOf = (id: string | undefined, label: string | undefined) => (id && registry.get(id)) || bare(label);

    // Målen i tidsordning, med ställningen efter varje mål
    const goals = goalsOldestFirst<{ team?: string; scorer?: string; scorerId?: string; assist?: string; assistId?: string; other?: string; timestamp?: string }>(m.goalHistory);
    const gwg = winningGoalIndex(m.goalHistory, m.teamWhiteScore, m.teamGreenScore);
    const run = { white: 0, green: 0 };
    const outGoals: ExportGoal[] = [];
    goals.forEach((g, i) => {
      const team = normalizeTeamKey(g.team);
      if (!team) return;
      run[team]++;
      const minute = goalMinute(g.timestamp, m.matchStartTime);
      const type = normalizeGoalType(g.other) ?? (g.other && g.other.trim() ? g.other.trim() : "");
      outGoals.push({ minute, team, scorer: nameOf(g.scorerId, g.scorer), assist: nameOf(g.assistId, g.assist), type, score: `${run.white}–${run.green}`, gwg: i === gwg });
    });

    // Lagen per kedja/backpar med uppskattad speltid (samma regler som i Lineup)
    const teams: Record<TeamKey, ExportLine[]> = { white: [], green: [] };
    for (const side of ["a", "b"] as const) {
      const filled = Object.keys(slots).filter((k) => k.startsWith(`team-${side}-`) && (slots[k]?.id || slots[k]?.name));
      const mins = iceTimeBySlot(filled, len);
      const groups = new Map<string, { order: number; players: ExportLine["players"] }>();
      for (const slotId of filled) {
        const info = slotInfo(slotId);
        if (!info) continue;
        const p = slots[slotId]!;
        const g = groups.get(info.group) ?? { order: info.order, players: [] };
        g.players.push({ name: nameOf(p.id, p.name), pos: info.pos, minutes: Math.round(mins.get(slotId) ?? 0) });
        groups.set(info.group, g);
      }
      const team: TeamKey = (side === "a") === aWhite ? "white" : "green";
      const order = { C: 0, LW: 1, RW: 2, F: 3, D: 4, G: 5 } as Record<string, number>;
      teams[team] = [...groups.entries()].sort((x, y) => x[1].order - y[1].order)
        .map(([label, g]) => ({ label, players: g.players.sort((p, q) => (order[p.pos] ?? 9) - (order[q.pos] ?? 9)) }));
    }

    const starList = starsOfMatch(m as never);
    const stars = starList.map((c) => bare(c.name));
    return {
      id: m.id,
      start: new Date(m.matchStartTime ?? m.createdAt ?? 0).toISOString(),
      location: m.location ?? "",
      opponent: m.opponentId != null ? opponents.get(m.opponentId) ?? "Okänt lag" : null,
      title: m.report?.title ?? "",
      white: m.teamWhiteScore, green: m.teamGreenScore, minutes: len,
      goals: outGoals, stars, starCounts: starCounts(starList), teams,
    };
  });
}
