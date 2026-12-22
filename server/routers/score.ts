import { goalsOldestFirst, goalsForStorage, winningGoalIndex } from "../../shared/goalOrder";
import { saveMatchPrediction } from "../matchPredictions";
import { isTeamAWhite as teamAIsWhite, normalizeTeamKey } from "../../shared/teams";
import { normalizeGoalType } from "../playerHistory";
import { appUrl } from "../clubConfig";
import { club } from "../../shared/club";
import { resolvePeriods, toMonthDay, type MonthDayPeriods } from "../../shared/periods";
import { getCurrentPeriods } from "../periodsConfig";
import { scheduleLiveProfileRefresh } from "../cardProfile";
import { usualStarScores } from "../starStats";
import { unlockLineup } from "../lineupLock";
import { hasTeam, trainingAt, listTrainingsWithoutMatch, unknownGoals } from "../trainingLineups";
import { isOpponentPlayerId, opponentPlayerDbId } from "../../shared/matchSetup";
import { setStoredOpponentLineup } from "../opponentLinks";
import { saveNewOpponentScorers } from "../opponents";
import { lastLiveStats } from "../liveMatch";
import { enrichMatchTime } from "../recentEvents";
import { eventStartDate, matchName } from "../../shared/matchTiming";
import { notifyLater, mailLayout } from "../notifications";
import { ENV } from "../_core/env";
import { TRPCError } from "@trpc/server";
/**
 * Score Tracker tRPC router.
 * Ported from stalstadens-score-tracker-web/server/routers.ts
 * Provides match CRUD, player stats, goalkeeper stats, player profiles,
 * head-to-head, season awards, season stats, and team comparison.
 */

import { scoreProcedure, publicProcedure, adminProcedure, router, moduleProcedure } from "../_core/trpc";
import {
  saveMatch,
  getAllMatchResults,
  getAllMatchesIncludingUnreviewed,
  countPendingMatches,
  setMatchReviewStatus,
  getMatchResultById,
  updateMatch,
  updateMatchLineup,
  setMatchReport,
  deleteMatchResult,
  deleteMultipleMatchResults,
  getConfigValue,
  setConfigValue,
  getAllConfig,
} from "../scoreDb";
import { z } from "zod";

// ─── Helpers ────────────────────────────────────────────────────────

/** Filter matches by optional date range (YYYY-MM-DD strings) */
function filterMatchesByDate(
  matches: Awaited<ReturnType<typeof getAllMatchResults>>,
  from?: string,
  to?: string
) {
  if (!from && !to) return matches;
  return matches.filter(m => {
    const matchDate = m.matchEndTime || m.createdAt;
    if (!matchDate) return true;
    const d = new Date(matchDate);
    if (from) {
      const fromDate = new Date(from + "T00:00:00");
      if (d < fromDate) return false;
    }
    if (to) {
      const toDate = new Date(to + "T23:59:59");
      if (d > toDate) return false;
    }
    return true;
  });
}

// Default period config values
/** Månad-dag ("10-01"); gamla värden med år ("2025-10-01") godtas och sparas utan år. */
const monthDay = z.string().regex(/^(\d{4}-)?(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/, "Ange månad och dag").transform(toMonthDay);
const DEFAULT_SEASON_FROM = "2025-10-01";
const DEFAULT_SEASON_TO = "2026-04-01";
const DEFAULT_PLAYOFF_FROM = "2026-04-01";
const DEFAULT_PLAYOFF_TO = "2026-05-01";
const DEFAULT_PRESEASON_FROM = "2025-09-01";
const DEFAULT_PRESEASON_TO = "2025-10-01";

const dateRangeInput = z
  .object({ from: z.string().optional(), to: z.string().optional() })
  .optional();

// ─── Score Router ───────────────────────────────────────────────────

// Skydd mot massinskick från den öppna score trackern: max 20 matcher per IP och timme.
const saveAttempts = new Map<string, { count: number; resetAt: number }>();
function saveRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = saveAttempts.get(ip);
  if (!entry || entry.resetAt < now) {
    saveAttempts.set(ip, { count: 1, resetAt: now + 60 * 60 * 1000 });
    return false;
  }
  entry.count++;
  return entry.count > 20;
}

const REPORT_TAGS_KEY = "report_hashtags";
/** Standard-hashtags kommer från klubbens profil/inställningar */
const defaultReportTags = () => club().hashtags;

export const scoreRouter = router({
  /** App configuration (season/playoff dates) */
  config: router({
    /**
     * Perioderna: månad-dag som återkommer varje år (recurring) och de konkreta
     * datumen för det pågående hockeyåret (som statistiken filtrerar på).
     */
    // Periodernas datum (inte hemliga) – även inloggade medlemmar behöver dem för sin profil
    getPeriods: publicProcedure.query(() => getCurrentPeriods()),
    updatePeriods: adminProcedure
      .input(
        z.object({
          seasonFrom: monthDay.optional(),
          seasonTo: monthDay.optional(),
          playoffFrom: monthDay.optional(),
          playoffTo: monthDay.optional(),
          preseasonFrom: monthDay.optional(),
          preseasonTo: monthDay.optional(),
        })
      )
      .mutation(async ({ input }) => {
        if (input.seasonFrom) await setConfigValue("season_from", input.seasonFrom);
        if (input.seasonTo) await setConfigValue("season_to", input.seasonTo);
        if (input.playoffFrom) await setConfigValue("playoff_from", input.playoffFrom);
        if (input.playoffTo) await setConfigValue("playoff_to", input.playoffTo);
        if (input.preseasonFrom) await setConfigValue("preseason_from", input.preseasonFrom);
        if (input.preseasonTo) await setConfigValue("preseason_to", input.preseasonTo);
        return { success: true };
      }),
  }),

  /** Match CRUD */
  /** Hashtags som alltid läggs till i matchrapportens bildtext. */
  reportTags: router({
    get: moduleProcedure("media", "report", "matches").query(async () => {
      const raw = await getConfigValue(REPORT_TAGS_KEY);
      try {
        const tags = raw ? (JSON.parse(raw) as string[]) : null;
        if (Array.isArray(tags)) return tags;
      } catch { /* standard */ }
      return defaultReportTags();
    }),
    set: moduleProcedure("media", "report", "matches")
      .input(z.array(z.string().trim().min(2).max(60).regex(/^#[^\s#]+$/, "En hashtag börjar med # och har inga mellanslag")).max(20))
      .mutation(async ({ input }) => {
        await setConfigValue(REPORT_TAGS_KEY, JSON.stringify(input));
        return { success: true };
      }),
  }),

  /**
   * Träningen som en match som avslutas nu hör till (dag, tid, sluttid, plats) –
   * öppen för alla, så att Score Tracker visar rätt starttid även utan inloggning.
   */
  matchEvent: scoreProcedure.query(async () => {
    const { candidateEvents, pickEvent } = await import("../recentEvents");
    const ev = pickEvent(await candidateEvents(), null, new Date());
    return ev ? { eventDate: ev.date, eventTime: ev.time, eventEndTime: ev.endTime ?? undefined, eventLocation: ev.location ?? undefined } : null;
  }),

  match: router({
    save: scoreProcedure
      .input(
        z.object({
          name: z.string().min(1).max(255),
          teamWhiteScore: z.number().int().min(0).max(99),
          teamGreenScore: z.number().int().min(0).max(99),
          goalHistory: z
            .array(
              z.object({
                team: z.string().max(20),
                scorer: z.string().max(100).optional().default(""),
                assist: z.string().max(100).optional(),
                scorerId: z.string().max(64).optional(),
                assistId: z.string().max(64).optional(),
                other: z.string().max(100).optional(),
                sponsor: z.string().max(100).optional(),
                timestamp: z.string().max(40),
              })
            )
            .max(200)
            .optional(),
          matchStartTime: z.string().max(40).optional(),
          matchEndTime: z.string().max(40).optional(),
          location: z.string().trim().max(120).optional(),
          /** Match mot ett annat lag (beta) */
          opponentId: z.number().int().positive().optional(),
          /** Utsatt matchlängd (träningens längd på laget.se) */
          plannedMinutes: z.number().int().min(10).max(240).optional(),
          createdAt: z.string().max(40).optional(),
          lineup: z.any().optional(),
        })
      )
      .mutation(async ({ ctx, input }) => {
        if (saveRateLimited(ctx.req.ip ?? "okänd")) {
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "För många sparade matcher, vänta en stund" });
        }
        const reviewStatus = ctx.session?.role === "admin" ? "approved" : "pending";
        // Tid, plats och längd från träningen på laget.se – även när den som sparar inte kan läsa laget.se
        const timing = await enrichMatchTime({
          name: input.name,
          teamWhiteScore: input.teamWhiteScore,
          teamGreenScore: input.teamGreenScore,
          matchStartTime: input.matchStartTime ? new Date(input.matchStartTime) : null,
          matchEndTime: input.matchEndTime ? new Date(input.matchEndTime) : new Date(),
          location: input.location || null,
          plannedMinutes: input.plannedMinutes ?? null,
        });
        // Inget lag från telefonen: laget som sparades under träningen (och dess hall och längd)
        const training = hasTeam(input.lineup) && timing.location && timing.plannedMinutes
          ? null : await trainingAt(timing.matchStartTime).catch(() => null);
        const lineup = hasTeam(input.lineup) ? input.lineup : training?.team ?? input.lineup ?? null;
        const savedId = await saveMatch({
          // Styrelsens matcher godkänns direkt, övriga väntar på granskning.
          reviewStatus,
          reviewedAt: ctx.session?.role === "admin" ? new Date() : null,
          name: timing.name,
          teamWhiteScore: input.teamWhiteScore,
          teamGreenScore: input.teamGreenScore,
          goalHistory: input.goalHistory ?? null,
          matchStartTime: timing.matchStartTime,
          location: timing.location ?? training?.location ?? null,
          opponentId: input.opponentId ?? null,
          plannedMinutes: timing.plannedMinutes ?? training?.plannedMinutes ?? null,
          matchEndTime: timing.matchEndTime,
          createdAt: input.createdAt ? new Date(input.createdAt) : undefined,
          lineup,
        });
        await saveMatchPrediction(savedId);
        scheduleLiveProfileRefresh(); // profilkort med statistik ritas om i bakgrunden
        await unlockLineup().catch(() => undefined); // matchen avslutad – laget låses upp
        // Internmatch avslutad: laget görs om en gång för nästa träning (server/autoLineup.ts)
        if (!input.opponentId) await import("../autoLineup").then((m) => m.markLineupAfterMatch(timing.matchStartTime)).catch(() => undefined);
        // Sändes matchen live (pågår eller slutade senaste 3 h): tittare och hjärtan sparas med matchen
        void lastLiveStats(3 * 3600_000).then(async (stats) => {
          if (!stats) return;
          const latest = (await getAllMatchesIncludingUnreviewed())[0];
          if (latest) await setMatchReport(latest.id, { ...((latest as { report?: object | null }).report ?? {}), live: stats } as never);
        }).catch(() => undefined);
        // Mot motståndare: inskrivna målskyttar/assist sparas som lagets spelare
        if (input.opponentId) await saveNewOpponentScorers(input.opponentId, input.goalHistory).catch((e) => console.error("[motståndare] kunde inte spara spelare:", e));
        // Mot motståndare: lagets uppställning sparas på laget (förifyllt nästa gång)
        if (input.opponentId && input.lineup && typeof input.lineup === "object") {
          const slots = ((input.lineup as { lineup?: Record<string, { id?: string }> }).lineup) ?? {};
          const stored: Record<string, number> = {};
          for (const [slot, p] of Object.entries(slots)) {
            if (slot.startsWith("team-b-") && p?.id && isOpponentPlayerId(p.id)) stored[slot] = opponentPlayerDbId(p.id);
          }
          if (Object.keys(stored).length) await setStoredOpponentLineup(input.opponentId, stored).catch(() => undefined);
        }
        if (reviewStatus === "pending") {
          const m = mailLayout("Match väntar på godkännande", [
            `<b>${input.name}</b> – Vita ${input.teamWhiteScore}–${input.teamGreenScore} Gröna – är sparad och väntar på att godkännas innan den räknas i statistiken.`,
          ], { href: `${appUrl()}/history`, label: "Öppna matchhistoriken" });
          notifyLater("matchPending", () => ({ subject: `Väntar på godkännande: ${input.name}`, ...m }));
        }
        return { success: true, reviewStatus };
      }),

    list: moduleProcedure("matches", "media").query(async () => {
      return getAllMatchesIncludingUnreviewed();
    }),

    /** Den senast sparade matchen (även ej godkänd, inte avvisad) – för Matchrapport via delad länk. */
    latest: moduleProcedure("report", "matches", "media").query(async () => {
      return (await getAllMatchesIncludingUnreviewed()).find((m) => m.reviewStatus !== "rejected") ?? null;
    }),

    /** Antal matcher som väntar på granskning. */
    pendingCount: moduleProcedure("matches").query(async () => {
      return { count: await countPendingMatches() };
    }),

    /**
     * Träningar utan sparad match (senaste 60 dagarna) – Lägg till match i efterhand.
     * Dag, tid, hall, längd och lagets storlek; laget sparades av servern under träningen.
     */
    trainingsWithoutMatch: moduleProcedure("matches").query(async () => {
      const starts = (await getAllMatchesIncludingUnreviewed())
        .filter((m) => m.reviewStatus !== "rejected")
        .map((m) => new Date((m.matchStartTime ?? m.matchEndTime ?? m.createdAt) as unknown as string));
      return (await listTrainingsWithoutMatch(starts)).map((t) => ({
        date: t.date, time: t.time, endTime: t.endTime, location: t.location, plannedMinutes: t.plannedMinutes,
        players: t.team ? Object.keys(t.team.lineup).length : 0,
        external: t.team?.setup?.mode === "external",
      }));
    }),

    /**
     * Lägg till en match i efterhand (Score Tracker användes inte, eller matchen sparades aldrig).
     * Resultatet anges direkt; målen sparas utan målskytt och kan fyllas i senare i Redigera.
     * Laget från träningen om det finns, annars läggs det in i Redigera uppställning.
     */
    addLater: moduleProcedure("matches")
      .input(z.object({
        date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        time: z.string().regex(/^\d{2}:\d{2}$/),
        location: z.string().trim().max(120).optional(),
        plannedMinutes: z.number().int().min(10).max(240).nullable().optional(),
        teamWhiteScore: z.number().int().min(0).max(99),
        teamGreenScore: z.number().int().min(0).max(99),
      }))
      .mutation(async ({ input }) => {
        const start = eventStartDate(input.date, input.time);
        if (!start) throw new TRPCError({ code: "BAD_REQUEST", message: "Ogiltig dag eller tid" });
        if (start.getTime() > Date.now()) throw new TRPCError({ code: "BAD_REQUEST", message: "Matchen har inte spelats än" });
        const training = await trainingAt(start).catch(() => null);
        const minutes = input.plannedMinutes ?? training?.plannedMinutes ?? null;
        const team = training?.team ?? null;
        const id = await saveMatch({
          // Lagt in av någon med behörighet för matcher – räknas direkt
          reviewStatus: "approved",
          reviewedAt: new Date(),
          name: matchName(start, input.teamWhiteScore, input.teamGreenScore),
          teamWhiteScore: input.teamWhiteScore,
          teamGreenScore: input.teamGreenScore,
          goalHistory: goalsForStorage(unknownGoals(input.teamWhiteScore, input.teamGreenScore)),
          matchStartTime: start,
          location: input.location?.trim() || training?.location || null,
          opponentId: team?.setup?.mode === "external" ? team.setup.opponentId ?? null : null,
          plannedMinutes: minutes,
          matchEndTime: new Date(start.getTime() + (minutes ?? 60) * 60_000),
          lineup: team as never,
        });
        scheduleLiveProfileRefresh(); // profilkort med statistik ritas om i bakgrunden
        return { id, players: team ? Object.keys(team.lineup).length : 0 };
      }),

    /** Godkänn eller avvisa matcher. Bara godkända räknas i statistiken. */
    /** Avsluta en match som sparades automatiskt från live ("ej avslutad"): godkänns och markeringen tas bort */
    finish: moduleProcedure("matches")
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const m = (await getAllMatchesIncludingUnreviewed()).find((x) => x.id === input.id) as { report?: { live?: Record<string, unknown> } | null } | undefined;
        if (!m) throw new TRPCError({ code: "NOT_FOUND", message: "Matchen finns inte" });
        if (m.report?.live) await setMatchReport(input.id, { ...m.report, live: { ...m.report.live, unfinished: false } } as never);
        await setMatchReviewStatus([input.id], "approved");
        scheduleLiveProfileRefresh();
        return { success: true };
      }),

    review: moduleProcedure("matches")
      .input(
        z.object({
          ids: z.array(z.number().int()).min(1).max(500),
          status: z.enum(["approved", "rejected", "pending"]),
        })
      )
      .mutation(async ({ input }) => {
        await setMatchReviewStatus(input.ids, input.status);
        scheduleLiveProfileRefresh(); // profilkort med statistik ritas om i bakgrunden
        return { success: true };
      }),

    detail: moduleProcedure("matches")
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => {
        return getMatchResultById(input.id);
      }),

    update: moduleProcedure("matches")
      .input(
        z.object({
          id: z.number(),
          name: z.string().optional(),
          teamWhiteScore: z.number().optional(),
          teamGreenScore: z.number().optional(),
          goalHistory: z.array(z.object({
            team: z.string().max(20),
            scorer: z.string().max(120).optional(),
            scorerId: z.string().max(64).optional(),
            assist: z.string().max(120).optional(),
            assistId: z.string().max(64).optional(),
            other: z.string().max(100).optional(),
            sponsor: z.string().max(120).optional(),
            timestamp: z.string().max(40).default(""),
          })).max(200).optional(),
          /** Starttid (ISO). Rättas i efterhand för äldre matcher som fick starttiden från första målet. */
          matchStartTime: z.string().max(40).optional(),
          matchEndTime: z.string().optional(),
          createdAt: z.string().optional(),
          /** Plats (tom sträng tar bort den) */
          location: z.string().trim().max(120).optional(),
          /** Utsatt matchlängd i minuter (null tar bort den) */
          plannedMinutes: z.number().int().min(10).max(240).nullable().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const { id, matchStartTime, matchEndTime, createdAt, location, ...data } = input;
        const start = matchStartTime ? new Date(matchStartTime) : undefined;
        if (start && Number.isNaN(start.getTime())) throw new TRPCError({ code: "BAD_REQUEST", message: "Ogiltig starttid" });
        // Mot motståndare: namn som lagts till vid redigering sparas också som lagets spelare
        if (data.goalHistory) {
          const m = await getMatchResultById(id).catch(() => null);
          if (m?.opponentId) await saveNewOpponentScorers(m.opponentId, data.goalHistory).catch(() => undefined);
        }
        await updateMatch(id, {
          ...data,
          matchStartTime: start,
          matchEndTime: matchEndTime ? new Date(matchEndTime) : undefined,
          createdAt: createdAt ? new Date(createdAt) : undefined,
          ...(location !== undefined ? { location: location || null } : {}),
        });
        scheduleLiveProfileRefresh(); // profilkort med statistik ritas om i bakgrunden
        return { success: true };
      }),

    /**
     * Uppställningen i efterhand – redigeras i Lineup för just den matchen.
     * slots: plats → spelar-id (lag A = Vita). Statistiken räknas om direkt.
     */
    updateLineup: moduleProcedure("matches")
      .input(z.object({
        id: z.number().int().positive(),
        slots: z.record(z.string().regex(/^team-[ab]-[a-z0-9-]+$/).max(40), z.string().min(1).max(64)),
      }))
      .mutation(async ({ input }) => {
        if (Object.keys(input.slots).length > 80) throw new TRPCError({ code: "BAD_REQUEST", message: "För många platser" });
        const m = await getMatchResultById(input.id);
        if (!m) throw new TRPCError({ code: "NOT_FOUND", message: "Matchen finns inte" });
        const players = await updateMatchLineup(input.id, input.slots);
        scheduleLiveProfileRefresh(); // profilkort med statistik ritas om i bakgrunden
        return { success: true, players };
      }),

    /** Snittpoäng för stjärnorna före matchen, per spelare (viktade stjärnor i matchrapporten). */
    usualStarScores: moduleProcedure("matches", "report")
      .input(z.object({ id: z.number() }))
      .query(async ({ input }) => usualStarScores(await getAllMatchResults(), input.id)),

    /** Matchrapportens val: Stars of the Game och "presenteras av". */
    setReport: moduleProcedure("matches", "report")
      .input(z.object({
        id: z.number(),
        report: z.object({
          stars: z.array(z.string().max(120)).max(3).optional(),
          sponsor: z.string().max(120).nullable().optional(),
          showStats: z.array(z.boolean()).max(3).optional(),
          title: z.string().trim().max(30).nullable().optional(),
        }).nullable(),
      }))
      .mutation(async ({ ctx, input }) => {
        // Länk med bara Matchrapport: endast den senast sparade matchen
        const s = ctx.session;
        if (s.role === "access" && !s.modules?.includes("matches")) {
          const latest = (await getAllMatchesIncludingUnreviewed()).find((m) => m.reviewStatus !== "rejected");
          if (latest?.id !== input.id) throw new TRPCError({ code: "FORBIDDEN", message: "Bara den senaste matchen" });
        }
        // Livesändningens siffror (tittare, hjärtan) ligger kvar när rapporten ändras
        const prev = (await getAllMatchesIncludingUnreviewed()).find((m) => m.id === input.id) as { report?: { live?: unknown } | null } | undefined;
        await setMatchReport(input.id, input.report && prev?.report?.live ? { ...input.report, live: prev.report.live as never } : input.report);
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteMatchResult(input.id);
        scheduleLiveProfileRefresh(); // profilkort med statistik ritas om i bakgrunden
        return { success: true };
      }),

    deleteMany: adminProcedure
      .input(z.object({ ids: z.array(z.number()).min(1) }))
      .mutation(async ({ input }) => {
        await deleteMultipleMatchResults(input.ids);
        scheduleLiveProfileRefresh(); // profilkort med statistik ritas om i bakgrunden
        return { success: true, deletedCount: input.ids.length };
      }),
  }),

  /** Per-player statistics across all matches - only players from lineups */
  playerStats: moduleProcedure("stats", "cards", "players").input(dateRangeInput).query(async ({ input }) => {
    const allMatches = await getAllMatchResults();
    const matches = filterMatchesByDate(allMatches, input?.from, input?.to);
    const playerMap: Record<
      string,
      {
        name: string;
        matchesPlayed: number;
        matchesWhite: number;
        matchesGreen: number;
        wins: number;
        losses: number;
        draws: number;
        goals: number;
        assists: number;
        gwg: number;
        recentForm: Array<"V" | "F" | "O">;
        goalTypes: Record<string, number>;
      }
    > = {};

    for (const match of matches) {
      const lineup = match.lineup as any;
      if (!lineup) continue;

      const lineupEntries = lineup.lineup || {};
      const teamAName = (lineup.teamAName || "").toLowerCase();
      const isTeamAWhite = teamAIsWhite(teamAName);

      const isWhiteWin = match.teamWhiteScore > match.teamGreenScore;
      const isGreenWin = match.teamGreenScore > match.teamWhiteScore;
      const isDraw = match.teamWhiteScore === match.teamGreenScore;

      for (const [slotId, p] of Object.entries(lineupEntries)) {
        if (!p || typeof p !== "object" || !(p as any).name) continue;

        const pl = p as any;
        const playerKey = pl.number ? `${pl.name} #${pl.number}` : pl.name;

        let playerTeam: "white" | "green";
        if (slotId.startsWith("team-a")) {
          playerTeam = isTeamAWhite ? "white" : "green";
        } else {
          playerTeam = isTeamAWhite ? "green" : "white";
        }

        if (!playerMap[playerKey]) {
          playerMap[playerKey] = {
            name: playerKey,
            matchesPlayed: 0,
            matchesWhite: 0,
            matchesGreen: 0,
            wins: 0,
            losses: 0,
            draws: 0,
            goals: 0,
            assists: 0,
            gwg: 0,
            recentForm: [],
            goalTypes: {},
          };
        }
        playerMap[playerKey].matchesPlayed++;
        if (playerTeam === "white") playerMap[playerKey].matchesWhite++;
        else playerMap[playerKey].matchesGreen++;

        if (isDraw) {
          playerMap[playerKey].draws++;
          playerMap[playerKey].recentForm.push("O");
        } else if (playerTeam === "white" && isWhiteWin) {
          playerMap[playerKey].wins++;
          playerMap[playerKey].recentForm.push("V");
        } else if (playerTeam === "green" && isGreenWin) {
          playerMap[playerKey].wins++;
          playerMap[playerKey].recentForm.push("V");
        } else {
          playerMap[playerKey].losses++;
          playerMap[playerKey].recentForm.push("F");
        }
      }

      // Count goals and assists from goalHistory
      const goals = match.goalHistory as Array<{
        scorer?: string;
        assist?: string;
        other?: string;
      }> | null;
      if (goals && Array.isArray(goals)) {
        for (const goal of goals) {
          if (goal.scorer && playerMap[goal.scorer]) {
            playerMap[goal.scorer].goals++;
            const gt = normalizeGoalType(goal.other);
            if (gt) playerMap[goal.scorer].goalTypes[gt] = (playerMap[goal.scorer].goalTypes[gt] || 0) + 1;
          }
          if (goal.assist && playerMap[goal.assist]) {
            playerMap[goal.assist].assists++;
          }
        }

        // GWG calculation
        if (!isDraw) {
          // Gemensam regel och ordning: shared/goalOrder.ts
          const gi = winningGoalIndex(goals, match.teamWhiteScore, match.teamGreenScore);
          const gwgGoal = gi >= 0 ? goalsOldestFirst<{ scorer?: string }>(goals)[gi] : undefined;
          if (gwgGoal?.scorer && playerMap[gwgGoal.scorer]) playerMap[gwgGoal.scorer].gwg++;
        }
      }
    }

    return Object.values(playerMap)
      .map(p => ({
        name: p.name,
        matchesPlayed: p.matchesPlayed,
        matchesWhite: p.matchesWhite,
        matchesGreen: p.matchesGreen,
        wins: p.wins,
        losses: p.losses,
        draws: p.draws,
        goals: p.goals,
        assists: p.assists,
        gwg: p.gwg,
        points: p.goals + p.assists,
        winRate: p.matchesPlayed > 0 ? Math.round((p.wins / p.matchesPlayed) * 100) : 0,
        recentForm: p.recentForm.slice(-5),
        goalTypes: p.goalTypes,
      }))
      .sort((a, b) => b.matchesPlayed - a.matchesPlayed || b.points - a.points);
  }),

  /** Goalkeeper statistics */
  goalkeeperStats: moduleProcedure("stats", "cards", "players").input(dateRangeInput).query(async ({ input }) => {
    const allMatches = await getAllMatchResults();
    const matches = filterMatchesByDate(allMatches, input?.from, input?.to);
    const gkMap: Record<
      string,
      {
        name: string;
        matchesPlayed: number;
        matchesWhite: number;
        matchesGreen: number;
        wins: number;
        losses: number;
        draws: number;
        goalsAgainst: number;
        cleanSheets: number;
        teams: Set<string>;
      }
    > = {};

    for (const match of matches) {
      const lineup = match.lineup as any;
      if (!lineup) continue;

      const lineupEntries = lineup.lineup || {};
      const teamAName = (lineup.teamAName || "").toLowerCase();
      const isTeamAWhite = teamAIsWhite(teamAName);

      const isWhiteWin = match.teamWhiteScore > match.teamGreenScore;
      const isGreenWin = match.teamGreenScore > match.teamWhiteScore;
      const isDraw = match.teamWhiteScore === match.teamGreenScore;

      for (const [slotId, p] of Object.entries(lineupEntries)) {
        if (!slotId.includes("-gk-")) continue;
        if (!p || typeof p !== "object" || !(p as any).name) continue;

        const pl = p as any;
        const key = pl.number ? `${pl.name} #${pl.number}` : pl.name;

        let playerTeam: "white" | "green";
        if (slotId.startsWith("team-a")) {
          playerTeam = isTeamAWhite ? "white" : "green";
        } else {
          playerTeam = isTeamAWhite ? "green" : "white";
        }

        const goalsAgainst = playerTeam === "white" ? match.teamGreenScore : match.teamWhiteScore;

        if (!gkMap[key]) {
          gkMap[key] = {
            name: key,
            matchesPlayed: 0,
            matchesWhite: 0,
            matchesGreen: 0,
            wins: 0,
            losses: 0,
            draws: 0,
            goalsAgainst: 0,
            cleanSheets: 0,
            teams: new Set(),
          };
        }

        gkMap[key].matchesPlayed++;
        if (playerTeam === "white") gkMap[key].matchesWhite++;
        else gkMap[key].matchesGreen++;
        gkMap[key].goalsAgainst += goalsAgainst;
        gkMap[key].teams.add(playerTeam);

        if (goalsAgainst === 0) gkMap[key].cleanSheets++;

        if (isDraw) gkMap[key].draws++;
        else if (playerTeam === "white" && isWhiteWin) gkMap[key].wins++;
        else if (playerTeam === "green" && isGreenWin) gkMap[key].wins++;
        else gkMap[key].losses++;
      }
    }

    return Object.values(gkMap)
      .map(gk => ({
        name: gk.name,
        matchesPlayed: gk.matchesPlayed,
        matchesWhite: gk.matchesWhite,
        matchesGreen: gk.matchesGreen,
        wins: gk.wins,
        losses: gk.losses,
        draws: gk.draws,
        goalsAgainst: gk.goalsAgainst,
        goalsAgainstPerMatch:
          gk.matchesPlayed > 0 ? Math.round((gk.goalsAgainst / gk.matchesPlayed) * 10) / 10 : 0,
        cleanSheets: gk.cleanSheets,
        winRate: gk.matchesPlayed > 0 ? Math.round((gk.wins / gk.matchesPlayed) * 100) : 0,
        primaryTeam: gk.teams.size > 0 ? Array.from(gk.teams)[0] : "unknown",
      }))
      .sort(
        (a, b) => b.matchesPlayed - a.matchesPlayed || a.goalsAgainstPerMatch - b.goalsAgainstPerMatch
      );
  }),
});
