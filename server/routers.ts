import { isTeamAWhite, defaultTeamNames } from "../shared/teams";
import { TRPCError } from "@trpc/server";
import { sponsorsManagedBySite } from "./sponsorSync";
import { notifySite } from "./integration";
import { systemRouter } from "./_core/systemRouter";
import { publicProcedure, lineupProcedure, adminProcedure, moduleProcedure, lineupOrModuleProcedure, scoreProcedure, liveProcedure, broadcastProcedure, memberProcedure, router } from "./_core/trpc";
import { authRouter } from "./routers/auth";
import { canLineup, isAdmin, hasModule } from "./auth";
import { assertOwnOrModule } from "./ownAccess";
import { pirAllowed } from "./pirAccess";
import { playersRouter } from "./routers/players";
import { activitiesRouter } from "./routers/activities";
import { memberRouter } from "./routers/member";
import { appAttendance, getAttendanceSource, setAppAttendanceByName, playerForMember } from "./activities";
import { newsExists, fetchAttendance, updateAttendance, publishNews, deleteNews, fetchAccountName, NEWS_ADMIN_URL, type AttendingStatus } from "./lagetSe";
import { seasonHistory, recentForm, recentWinners, matchesBetween } from "./playerHistory";
import { ENV } from "./_core/env";
import { setPlayerPhoto, deletePlayerPhoto, MAX_PHOTO_BASE64 } from "./playerPhotos";
import { listCards, cardStats, saveCard, deleteCard, MAX_CARD_SOURCE_BASE64 } from "./playerCards";
import { refreshLiveProfile } from "./cardProfile";
import { club } from "../shared/club";
import { getClubOverrides, saveClubOverrides, loadClub } from "./clubConfig";
import { getFeatures, setFeatures } from "./features";
import { createOpponentLink, updateOpponentLink, ourViewOf, listOpponentLinks, revokeOpponentLink, resolveLink, linkView, setLinkSlot, afterLinkPlayerChange, getStoredOpponentLineup, getStoredOpponentList, setStoredOpponentList, setLinkList } from "./opponentLinks";
import { listOpponents, getOpponent, saveOpponent, deleteOpponent, addOpponentPlayer, updateOpponentPlayer, deleteOpponentPlayer, MAX_OPPONENT_LOGO_BASE64 } from "./opponents";
import { CLUB_ASSET_KEYS, MAX_CLUB_ASSET_BASE64, setClubAsset, deleteClubAsset, listClubAssets } from "./clubAssets";
import { listMediaPosts, mediaPhotoIds, mediaPhotoCounts, saveMediaPost, deleteMediaPost, setPostPhotos, MAX_MEDIA_PHOTO_BASE64, MAX_POST_PHOTOS, MAX_POST_PHOTO_BASE64 } from "./mediaPosts";
import { listThemes, saveTheme, deleteTheme, imageMime, MAX_THEME_LOGO_BASE64, MAX_THEME_PHOTO_BASE64 } from "./mediaThemes";
import { listSponsors, createSponsor, updateSponsor, deleteSponsor, moveSponsor, recordSponsorNews } from "./sponsorsDb";
import { scoreRouter } from "./routers/score";
import { scoreStatsRouter } from "./routers/scoreStats";
import { getAllMatchResults, getConfigValue, setConfigValue, getMatchCacheVersion, refreshMatchCacheVersion } from "./scoreDb";
import { calculatePIR, DEFAULT_PIR_WEIGHTS, pirParts, playerValues, type PirWeights } from "./pir";
import { listMatchPredictions, predictLineup, saveMatchPrediction } from "./matchPredictions";
import { balanceLineup } from "./teamBalance";
import { analyzePir, sanitizeWeights, type PirAnalysis } from "./pirAnalysis";
import { pirHistoryAll, type PirHistory } from "./pirHistory";
import { getRegistryMap, getRegistryVersion, listPlayers } from "./playersDb";
import { addEntry, allEntries, campaignDates, campaignOpen, campaignTheme, deleteEntry, myEntries, CAMPAIGN_LIMITS } from "./campaignEntries";
import { themeLogoPath } from "../shared/campaign";
import { castVote, deletePoll, listPolls, openPollsSummary, removeVote, savePoll, setPollClosed, POLL_LIMITS } from "./polls";
import { changedByName } from "./changedBy";
import { getLineupSnapshot, applyLineupPatch, getLineupChanged } from "./lineupSync";
import { readLastPublished, writeLastPublished, type PublishedNews } from "./newsState";
import { getAutoNewsConfig, setAutoNewsConfig, getAutoNewsStatus } from "./autoNews";
import { getAutoLineupConfig, setAutoLineupConfig, getAutoLineupState } from "./autoLineup";
import { getActiveLock, lockLineup, unlockLineup, differsFromLock, parsePublishAt } from "./lineupLock";
import { scoreLineupView } from "./scoreLineupView";
import { getAllMatchesIncludingUnreviewed, setMatchReport, saveMatch } from "./scoreDb";
import { matchName } from "../shared/matchTiming";
import type { TrpcContext } from "./_core/context";
import { setPlayingLineupSource, hasTeam, trainingAt } from "./trainingLineups";
import { setLiveAutoEndHandler, currentSession, startLive, pushLive, endLive, endLiveNow, dismissLive, autoEndAt, removeAt, touchViewer, watchingNow, sendHeart, postComment, listComments, hideComment, getLiveConfig, setLiveConfig, isLive, isAfter, viewerCode } from "./liveMatch";
import { getLineupContext, saveLineupContext } from "./lineupContexts";
import { opponentPlayerId, isOpponentPlayerId, INTERNAL_SETUP } from "../shared/matchSetup";
import type { Player } from "../client/src/lib/players";
import { loadPirConfig, getPirVisibility, PIR_WEIGHTS_KEY, PIR_ADJUSTMENTS_KEY, PIR_THRESHOLDS_KEY, PIR_VISIBILITY_KEY } from "./pirConfig";
import { DEFAULT_PIR_THRESHOLDS, PIR_THRESHOLD_LIMITS, sanitizeThresholds } from "../shared/pirThresholds";
import { positionAndTeamHistory } from "./positionHistory";
import { nextEvent, eventStart, lagetEvent } from "./autoNews";
import { withExternalEvent, externalIsNext } from "./matchEvent";
import { externalStatus, setExternalConfig, refreshShl, getShl, fetchLeagues, savedLeagues } from "./externalSources";
import { NOTIFICATION_TYPES, getRecipients, setRecipients, smtpConfigured, sendTestMail, notifyLater, mailLayout, type NotificationType } from "./notifications";
import type { LineupOp } from "../shared/lineupDoc";
import {
  createSavedLineup,
  getAllSavedLineups,
  getSavedLineupByShareId,
  toggleSavedLineupFavorite,
  deleteSavedLineup,
  deleteExpiredShares,
} from "./lineupDb";
import { sseManager } from "./sse";
import { z } from "zod";

const teamConfigSchema = z.object({
  goalkeepers: z.number().int().min(1).max(2),
  defensePairs: z.number().int().min(1).max(4),
  forwardLines: z.number().int().min(1).max(4),
});
const playerSchema = z.looseObject({ id: z.string().min(1).max(100), name: z.string().max(200) });
const lineupOpSchema = z.union([
  z.object({ t: z.literal("slot"), slot: z.string().max(40), player: playerSchema.nullable() }),
  z.object({ t: z.literal("rosterUpsert"), player: playerSchema, index: z.number().int().min(0).max(10000) }),
  z.object({ t: z.literal("rosterRemove"), id: z.string().max(100) }),
  z.object({ t: z.literal("field"), key: z.enum(["teamAName", "teamBName"]), value: z.string().max(100) }),
  z.object({ t: z.literal("field"), key: z.enum(["teamAConfig", "teamBConfig"]), value: teamConfigSchema }),
  z.object({ t: z.literal("field"), key: z.literal("deletedPlayerIds"), value: z.array(z.string().max(100)).max(1000) }),
  z.object({ t: z.literal("field"), key: z.literal("setup"), value: z.object({
    mode: z.enum(["internal", "external"]),
    opponentId: z.number().int().positive().nullable(),
    ourName: z.string().max(80).nullable(),
    ourLogo: z.enum(["club", "white", "green", "crest"]),
    date: z.string().max(10).nullable().optional(),
    time: z.string().max(5).nullable().optional(),
    location: z.string().max(100).nullable().optional(),
    oppList: z.array(z.number().int().positive()).max(60).nullable().optional(),
  }) }),
]);

let pirCache: { key: string; result: Array<ReturnType<typeof calculatePIR>[number] & { label: string }> } | null = null;
let analysisCache: { key: string; result: PirAnalysis } | null = null;

// PIR-inställningar i app_config (vikter och manuella justeringar per spelare): server/pirConfig.ts
let pirConfigVersion = 0;

/** Får den inloggade se PIR? Styrelsen alltid; övriga bara om det öppnats (Inställningar → PIR). */
async function canSeePir(session: Parameters<typeof isAdmin>[0]): Promise<boolean> {
  return isAdmin(session) || pirAllowed(session, await getPirVisibility());
}

// Förklaring per spelare – cachad per spelare och dataläge.
const pirExplainCache = new Map<string, PirExplanation>();

// PIR över tid för alla spelare – räknas om när matcherna eller inställningarna ändrats.
let pirHistoryCache: { key: string; result: Promise<Map<string, PirHistory>> } | null = null;
async function getPirHistory(playerKey: string): Promise<PirHistory> {
  const key = `${await refreshMatchCacheVersion()}:${pirConfigVersion}`;
  if (!pirHistoryCache || pirHistoryCache.key !== key) {
    const result = (async () => {
      const { weights, adjustments } = await loadPirConfig();
      return pirHistoryAll(await getAllMatchResults(), { weights, adjustments });
    })();
    pirHistoryCache = { key, result };
    result.catch(() => { if (pirHistoryCache?.result === result) pirHistoryCache = null; });
  }
  return (await pirHistoryCache.result).get(playerKey) ?? { outfield: [], goalkeeper: [] };
}

export interface PirExplanation {
  playerKey: string;
  rating: number;
  /** Delarna i PIR-poäng (server/pir.ts pirParts): poäng, försvar, plus/minus mot väntat */
  attack: number;
  defense: number;
  plusMinus: number;
  /** Den som inte spelat på länge dras mot 1000 */
  inactive: number;
  adjustment: number;
  /** Betyget per roll efter var och en av spelarens matcher (äldst först) */
  history: PirHistory;
}

async function explainPir(playerKey: string): Promise<PirExplanation | null> {
  const key = `${await refreshMatchCacheVersion()}:${pirConfigVersion}:${playerKey}`;
  const hit = pirExplainCache.get(key);
  if (hit) return hit;
  const all = await getPirRatings();
  const me = all.find((r) => r.playerKey === playerKey);
  if (!me) return null;

  // Delarna för rollen som betyget gäller (den spelaren haft mest)
  const values = playerValues(await getAllMatchResults());
  const gk = me.goalkeeperMatchesPlayed > me.outfieldMatchesPlayed;
  const v = values.get(gk ? `${playerKey}#gk` : playerKey);
  const parts = v ? pirParts(v) : { attack: 0, defense: 0, plusMinus: 0 };
  const [attack, defense, plusMinus] = [parts.attack, parts.defense, parts.plusMinus].map(Math.round);
  const history = await getPirHistory(playerKey);
  const result: PirExplanation = {
    playerKey,
    rating: me.rating,
    attack, defense, plusMinus,
    inactive: me.rating - me.adjustment - 1000 - attack - defense - plusMinus,
    adjustment: me.adjustment,
    history,
  };
  if (pirExplainCache.size > 200) pirExplainCache.clear();
  pirExplainCache.set(key, result);
  return result;
}

async function getPirRatings() {
  const key = `${await refreshMatchCacheVersion()}:${pirConfigVersion}:${getRegistryVersion()}`;
  if (!pirCache || pirCache.key !== key) {
    const { weights, adjustments } = await loadPirConfig();
    const registry = await getRegistryMap();
    // Etikett "Namn #nr" som statistiksidorna använder för att identifiera spelaren.
    const result = calculatePIR(await getAllMatchResults(), { weights, adjustments }).map((r) => {
      const reg = registry.get(r.playerKey);
      return { ...r, name: reg?.name ?? r.name, label: reg ? (reg.number ? `${reg.name} #${reg.number}` : reg.name) : r.name };
    });
    pirCache = { key, result };
  }
  return pirCache.result;
}

const NEWS_LAST_HOME_KEY = "laget_news_last_home";
// Om den senaste nyheten finns kvar på laget.se (kontrolleras högst varannan minut)
const newsExistsCache = new Map<number, { exists: boolean | null; at: number }>();

type PlayerRecord = { matches: number; wins: number; draws: number; losses: number; goals: number; assists: number };

/** Logga: PNG som data-URL, redan skalad i webbläsaren (max ca 1,5 MB). */
/** Styrs sponsorerna från sajten går de inte att ändra här. */
function assertSponsorsEditable() {
  if (sponsorsManagedBySite()) throw new TRPCError({ code: "FORBIDDEN", message: "Sponsorerna styrs från stalstadens.se – ändra dem där." });
}

const logoSchema = z
  .string()
  .max(2_000_000, "Loggan är för stor")
  .regex(/^data:image\/png;base64,[A-Za-z0-9+/=]+$/, "Loggan måste vara en PNG");

/**
 * Score Tracker när nästa evenemang är en internmatch men Lineup står på en extern
 * match längre fram: internmatchens sparade uppställning (Inställningar sparas när
 * man växlar i Lineup), Vita mot Gröna.
 */
async function internalScoreState<T extends { players: Player[]; lineup: Record<string, Player> }>(doc: T): Promise<T> {
  const ctx = await getLineupContext("internal");
  const reg = await getRegistryMap();
  const ours = new Map<string, Player>();
  for (const p of [...doc.players, ...Object.values(doc.lineup)]) if (!isOpponentPlayerId(p.id)) ours.set(p.id, p);
  const lineup: Record<string, Player> = {};
  for (const [slot, id] of Object.entries(ctx?.slots ?? {})) {
    const p = ours.get(id) ?? (() => { const r = reg.get(id); return r ? ({ id, name: r.name, number: r.number ?? "", position: r.position } as Player) : null; })();
    if (p) lineup[slot] = p;
  }
  const placed = new Set(Object.values(lineup).map((p) => p.id));
  const names = defaultTeamNames();
  return {
    ...doc, setup: INTERNAL_SETUP, lineup, players: [...ours.values()].filter((p) => !placed.has(p.id)),
    teamAName: names.teamAName, teamBName: names.teamBName,
    ...(ctx?.teamAConfig ? { teamAConfig: ctx.teamAConfig } : {}), ...(ctx?.teamBConfig ? { teamBConfig: ctx.teamBConfig } : {}),
  };
}

/** Score Trackers lag för den som inte är inloggad (sätts efter appRouter – undviker cirkulär typ) */
let publicScoreState: (ctx: TrpcContext) => Promise<unknown> = async () => null;

/** /live: läget (cachas 2 s i live.state) */
async function buildLiveState(ctx: TrpcContext) {
      const s = await currentSession();
  const cfg = await getLiveConfig();
  // Laget som i Score Tracker för den som inte är inloggad (publiceringsreglerna gäller)
  const lineup = (await publicScoreState({ ...ctx, session: null })) as Record<string, unknown> & { players?: unknown };
  const ev = await nextEvent().catch(() => null);
  const phase = isLive(s) ? "live" : isAfter(s) ? "after" : "before";
  const showSession = phase !== "before" && s;
  return {
    now: new Date().toISOString(),
    phase,
    event: ev ? { date: ev.date ?? null, time: ev.time ?? null, location: ev.location ?? null } : null,
    lineup: { ...lineup, players: [] },
    live: showSession ? {
      id: s.id, startedAt: s.startedAt, updatedAt: s.updatedAt, endedAt: s.endedAt,
      whiteScore: s.whiteScore, greenScore: s.greenScore, goals: s.goals, matchStartTime: s.matchStartTime, endTime: s.endTime,
      hearts: s.hearts, uniqueViewers: s.viewerHashes?.length ?? s.uniqueViewers,
      // Nedräkning för styrelsen: när sändningen avslutas / resultatet tas bort automatiskt
      autoEndAt: phase === "live" ? autoEndAt(s) : null,
      removeAt: phase === "after" ? removeAt(s) : null,
    } : null,
    watching: phase === "live" ? watchingNow() : 0,
    laktaren: cfg.laktaren,
    comments: cfg.laktaren && showSession ? await listComments(s.id) : [],
  };
    
}
let liveStateCache: { at: number; value: Awaited<ReturnType<typeof buildLiveState>> } | null = null;

/** Hockeykortet: styrelsen/modulen får alla kort, en inloggad medlem bara sitt eget. */
const assertCardAccess = (ctx: Parameters<typeof assertOwnOrModule>[0], playerId: string, modules: Parameters<typeof assertOwnOrModule>[2]) =>
  assertOwnOrModule(ctx, playerId, modules, "Du kan bara ändra ditt eget hockeykort");

export const appRouter = router({
  system: systemRouter,
  auth: authRouter,
  players: playersRouter,
  score: scoreRouter,
  scoreStats: scoreStatsRouter,
  activities: activitiesRouter,
  member: memberRouter,
  laget: router({
    /** Hämta anmälningslistan från laget.se för dagens/nästa event */
    attendance: lineupOrModuleProcedure("media").query(async () => {
      // Anmälningarna kommer från laget.se eller appens aktiviteter (Inställningar → laget.se)
      const fromApp = (await getAttendanceSource()) === "app";
      // Mot andra lag kan matchen ha egen dag/tid/plats (Lineup → Match)
      return withExternalEvent(fromApp ? await appAttendance() : await fetchAttendance());
    }),

    /**
     * Anmälda på laget.se som inte finns i truppen (bekräftat i Lineup): ny spelare,
     * eller samma person som en befintlig spelare (laget.se-namnet sparas på spelaren,
     * och en inaktiv spelare kommer tillbaka i truppen). Anmälan sätts när Lineup synkar om.
     */
    resolveNames: lineupProcedure
      .input(z.object({
        items: z.array(z.discriminatedUnion("action", [
          z.object({ action: z.literal("new"), lagetName: z.string().trim().min(1).max(120), position: z.enum(["MV", "B", "C", "F", "IB"]) }),
          z.object({ action: z.literal("link"), lagetName: z.string().trim().min(1).max(150), playerId: z.string().min(1).max(64) }),
        ])).min(1).max(30),
      }))
      .mutation(async ({ input }) => {
        const { createPlayer, updatePlayers } = await import("./playersDb");
        const { plainName } = await import("../shared/nameMatch");
        const registry = await getRegistryMap();
        const created: string[] = [], linked: string[] = [];
        const updates: Array<{ id: string; fields: { lagetName?: string; active?: boolean } }> = [];
        for (const it of input.items) {
          if (it.action === "link") {
            const row = registry.get(it.playerId);
            if (!row) throw new TRPCError({ code: "NOT_FOUND", message: `Spelaren finns inte (${it.lagetName})` });
            const fields: { lagetName?: string; active?: boolean } = {};
            if (plainName(row.name) !== plainName(it.lagetName)) fields.lagetName = it.lagetName;
            if (!row.active) fields.active = true;
            if (Object.keys(fields).length) updates.push({ id: row.id, fields });
            linked.push(row.id);
            continue;
          }
          // Finns redan någon som heter exakt så (t.ex. dubbeltryck): ingen dubblett
          const same = [...registry.values()].find((r) => plainName(r.name) === plainName(it.lagetName) || plainName(r.lagetName) === plainName(it.lagetName));
          if (same) {
            if (!same.active) updates.push({ id: same.id, fields: { active: true } });
            linked.push(same.id);
            continue;
          }
          // Skapad i appen: aldrig medlem eller kopplad – kopplas i registret när personen blir medlem
          const row = await createPlayer({ name: it.lagetName, position: it.position, isMember: false, externalId: null, active: true });
          created.push(row.id);
        }
        if (updates.length) await updatePlayers(updates);
        return { created, linked };
      }),

    /** Ändra en spelares deltagarstatus på laget.se */
    updateAttendance: lineupProcedure
      .input(
        z.object({
          playerName: z.string().min(1),
          status: z.enum(["Attending", "NotAttending", "NotAnswered"]),
        })
      )
      .mutation(async ({ input }) => {
        if ((await getAttendanceSource()) === "app") return setAppAttendanceByName(input.playerName, input.status);
        const result = await updateAttendance(
          input.playerName,
          input.status as AttendingStatus
        );
        return result;
      }),

    /** Vilket lag som var hemmalag i senaste laget.se-nyheten ("a" = lag A, "b" = lag B). */
    newsLastHome: lineupProcedure.query(async () => {
      const value = await getConfigValue(NEWS_LAST_HOME_KEY);
      const lastHome: "a" | "b" | null = value === "a" || value === "b" ? value : null;
      return { lastHome };
    }),

    /** Namnet på laget.se-kontot som publicerar (inte e-postadressen) och adressen till nyhetsadministrationen. */
    newsAccount: lineupProcedure.query(async () => ({ name: await fetchAccountName(), adminUrl: NEWS_ADMIN_URL })),

    /** Senast publicerade nyheten från appen (för att kunna ersätta den vid ändringar). */
    /**
     * Senast publicerade nyheten – kontrollerad mot laget.se, så att "Uppdatera
     * befintlig nyhet" inte visas för en nyhet som tagits bort där.
     */
    newsLastPublished: lineupProcedure.query(async () => {
      const last = await readLastPublished();
      if (!last) return null;
      const cached = newsExistsCache.get(last.id);
      let exists = cached && Date.now() - cached.at < 2 * 60_000 ? cached.exists : await newsExists(last.id);
      if (!cached || Date.now() - cached.at >= 2 * 60_000) newsExistsCache.set(last.id, { exists, at: Date.now() });
      if (exists === false) {
        await writeLastPublished(null);
        return null;
      }
      return last;
    }),

    /**
     * Publicera "Dagens lag" på laget.se via adminformuläret – direkt eller
     * tidsinställt. Med updateId uppdateras den nyheten i stället (samma plats i flödet).
     */
    publishNews: adminProcedure
      .input(
        z.object({
          title: z.string().trim().min(2).max(60),
          body: z.string().max(7000),
          imageBase64: z.string().max(7_000_000).regex(/^[A-Za-z0-9+/=]+$/),
          imageType: z.enum(["image/jpeg", "image/png"]),
          imageName: z.string().max(100),
          showPublisher: z.boolean(),
          publishAt: z
            .object({
              date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
              hour: z.string().regex(/^([01]\d|2[0-3])$/),
              minute: z.string().regex(/^[0-5]\d$/),
            })
            .optional(),
          eventDate: z.string().max(10).nullable(),
          updateId: z.number().int().positive().optional(),
        })
      )
      .mutation(async ({ input }) => {
        // Borttagen på laget.se sedan senast? Då publiceras en ny i stället för att uppdatera
        let updateId = input.updateId;
        let replacedMissing = false;
        if (updateId && (await newsExists(updateId)) === false) {
          updateId = undefined;
          replacedMissing = true;
          await writeLastPublished(null);
        }
        const result = await publishNews({
          id: updateId,
          title: input.title,
          body: input.body,
          image: Buffer.from(input.imageBase64, "base64"),
          imageName: input.imageName,
          imageType: input.imageType,
          showPublisher: input.showPublisher,
          publishAt: input.publishAt,
        });
        if (!result.success) return { success: false as const, error: result.error };
        // Laget låses för Score Tracker och statistiken (publicerat = det som gäller)
        // Tidsinställd nyhet: laget räknas som publicerat först vid den inställda tiden
        const at = input.publishAt ? parsePublishAt(`${input.publishAt.date} ${input.publishAt.hour}:${input.publishAt.minute}`) : null;
        await lockLineup(input.title, at).catch((e) => console.error("[lås] kunde inte låsa laget:", e));

        const published: PublishedNews = {
          id: result.id, url: result.url, title: input.title, eventDate: input.eventDate,
          publishedAt: new Date().toISOString(),
          publishAt: input.publishAt ? `${input.publishAt.date} ${input.publishAt.hour}:${input.publishAt.minute}` : null,
        };
        await writeLastPublished(published);
        newsExistsCache.set(result.id, { exists: true, at: Date.now() });
        if (published.publishAt && !updateId) {
          const m = mailLayout("Tidsinställd nyhet skapad", [`"${input.title}" går ut på laget.se ${published.publishAt}.`], { href: result.url, label: "Visa nyheten" });
          notifyLater("newsScheduled", () => ({ subject: `Tidsinställd: ${input.title}`, ...m }));
        }
        return { success: true as const, id: result.id, url: result.url, updated: !!updateId, replacedMissing, publishAt: published.publishAt };
      }),

    /** Ta bort en nyhet som appen publicerat (samma som "Ta bort" i laget.se-admin). */
    deleteNews: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const result = await deleteNews(input.id);
        if (!result.success) return { success: false as const, error: result.error ?? "Nyheten kunde inte tas bort" };
        const last = await readLastPublished();
        if (last?.id === input.id) await writeLastPublished(null);
        newsExistsCache.delete(input.id);
        return { success: true as const, alreadyGone: !!result.alreadyGone };
      }),

    /** Automatisk nyhet: inställningar och senaste händelse. */
    autoNews: adminProcedure.query(async () => ({ config: await getAutoNewsConfig(), status: await getAutoNewsStatus() })),
    setAutoNews: adminProcedure
      .input(z.object({ enabled: z.boolean(), minutesBefore: z.number().int().min(15).max(240), minPlayers: z.number().int().min(1).max(40), campaignLogo: z.boolean().optional() }))
      .mutation(async ({ input }) => {
        // Kampanjloggan behåller sitt val när den inte skickas (rutan syns bara i november)
        await setAutoNewsConfig({ ...input, campaignLogo: input.campaignLogo ?? (await getAutoNewsConfig()).campaignLogo });
        return { success: true };
      }),

    /** Auto-lag (Lineup): gör om laget före match om det inte stämmer med anmälningarna. */
    autoLineup: lineupProcedure.query(async () => ({ config: await getAutoLineupConfig(), state: await getAutoLineupState() })),
    setAutoLineup: lineupProcedure
      .input(z.object({ enabled: z.boolean(), minutesBefore: z.number().int().min(60).max(240) }))
      .mutation(async ({ input }) => {
        await setAutoLineupConfig(input);
        return { success: true };
      }),

    /** Spara hemmalaget när en nyhet skapats, så att nästa nyhet växlar automatiskt. */
    setNewsLastHome: lineupProcedure
      .input(z.object({ home: z.enum(["a", "b"]) }))
      .mutation(async ({ input }) => {
        await setConfigValue(NEWS_LAST_HOME_KEY, input.home);
        return { success: true };
      }),
  }),

  // ─── Spelarbilder ──────────────────────────────────────────────────────────
  // Visas via GET /api/players/:id/photo (se server/_core/index.ts).

  playerPhotos: router({
    set: lineupProcedure
      .input(z.object({
        playerId: z.string().min(1).max(64),
        imageBase64: z.string().max(MAX_PHOTO_BASE64, "Bilden är för stor").regex(/^[A-Za-z0-9+/=]+$/),
      }))
      .mutation(async ({ input }) => {
        // JPEG börjar alltid med FF D8
        if (!input.imageBase64.startsWith("/9j/")) throw new TRPCError({ code: "BAD_REQUEST", message: "Bilden måste vara JPEG" });
        await setPlayerPhoto(input.playerId, input.imageBase64);
        return { success: true };
      }),
    delete: lineupProcedure
      .input(z.object({ playerId: z.string().min(1).max(64) }))
      .mutation(async ({ input }) => {
        await deletePlayerPhoto(input.playerId);
        return { success: true };
      }),
  }),

  // ─── Hockeykort ────────────────────────────────────────────────────────────
  // Originalfotot visas via GET /api/players/:id/card-source (se server/_core/index.ts).

  cards: router({
    list: moduleProcedure("media", "cards", "stats", "players", "matches", "report").query(() => listCards()),
    /** Inloggad medlem: den egna spelaren och det egna sparade kortet (för att redigera sitt kort) */
    mine: memberProcedure.query(async ({ ctx }) => {
      const p = await playerForMember(ctx.member.memberId);
      if (!p) return { player: null, card: null };
      const card = (await listCards()).find((c) => c.playerId === p.id) ?? null;
      return {
        player: { id: p.id, name: p.name, number: p.number ?? null, position: p.position ?? null, teamColor: p.teamColor ?? null, captainRole: p.captainRole ?? null, active: p.active },
        card,
      };
    }),
    stats: publicProcedure
      .input(z.object({ playerId: z.string().min(1).max(64), includeExternal: z.boolean().optional() }))
      .query(async ({ ctx, input }) => {
        await assertCardAccess(ctx, input.playerId, ["media", "cards", "stats", "players", "matches", "report"]);
        return cardStats(input.playerId, { includeExternal: input.includeExternal });
      }),
    save: publicProcedure
      .input(z.object({
        playerId: z.string().min(1).max(64),
        settings: z.record(z.string(), z.unknown()),
        sourceBase64: z.string().max(MAX_CARD_SOURCE_BASE64, "Fotot är för stort").regex(/^[A-Za-z0-9+/=]+$/).optional(),
        /** Använd kortet som profilbild och håll det uppdaterat automatiskt */
        liveProfile: z.boolean().optional(),
        /** Friläggningsmask som PNG (base64); null tar bort den */
        maskBase64: z.string().max(600_000, "Masken är för stor").regex(/^[A-Za-z0-9+/=]+$/).nullable().optional(),
      }))
      .mutation(async ({ ctx, input }) => {
        await assertCardAccess(ctx, input.playerId, ["cards"]);
        if (input.sourceBase64 && !input.sourceBase64.startsWith("/9j/")) {
          throw new TRPCError({ code: "BAD_REQUEST", message: "Fotot måste vara JPEG" });
        }
        if (JSON.stringify(input.settings).length > 20_000) throw new TRPCError({ code: "BAD_REQUEST", message: "För många inställningar" });
        if (input.maskBase64 && !input.maskBase64.startsWith("iVBOR")) throw new TRPCError({ code: "BAD_REQUEST", message: "Masken måste vara PNG" });
        await saveCard(input.playerId, input.settings, input.sourceBase64, input.liveProfile, input.maskBase64);
        // Kortet är spelarens bild: ritas direkt (tar under en sekund)
        const profileUpdated = await refreshLiveProfile(input.playerId, true).catch((err) => {
          console.error("[cards.save] profilkort:", err);
          return false;
        });
        return { success: true, profileUpdated };
      }),
    delete: publicProcedure
      .input(z.object({ playerId: z.string().min(1).max(64) }))
      .mutation(async ({ ctx, input }) => {
        await assertCardAccess(ctx, input.playerId, ["cards"]);
        await deleteCard(input.playerId);
        return { success: true };
      }),
  }),

  // ─── Klubben: namn, lag, hallar m.m. (profil + inställningar) ─────────────

  club: router({
    /** Klubbens identitet – används av alla sidor och bilder (inga hemligheter). */
    get: publicProcedure.query(async () => ({ club: club(), overrides: await getClubOverrides(), features: await getFeatures() })),
    /** Slå på/av funktioner som är under uppbyggnad (beta). */
    setFeatures: adminProcedure
      .input(z.object({ opponents: z.boolean().optional() }))
      .mutation(({ input }) => setFeatures(input)),
    set: adminProcedure
      .input(z.object({
        name: z.string().trim().max(60).optional(),
        shortName: z.string().trim().max(10).optional(),
        fullName: z.string().trim().max(100).optional(),
        hubTitle: z.string().trim().max(40).optional(),
        hubSubtitle: z.string().trim().max(40).optional(),
        appUrl: z.string().trim().max(200).optional(),
        siteUrl: z.string().trim().max(200).regex(/^(https?:\/\/\S+)?$/, "Adressen ska börja med https://").optional(),
        hashtags: z.array(z.string().trim().min(2).max(40)).max(12).optional(),
        laget: z.object({ slug: z.string().trim().max(60).regex(/^[A-Za-z0-9_-]*$/, "Bara bokstäver a–z, siffror, - och _").optional() }).optional(),
        teams: z.object({
          white: z.object({ name: z.string().trim().max(20).optional(), shortName: z.string().trim().max(6).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }).optional(),
          green: z.object({ name: z.string().trim().max(20).optional(), shortName: z.string().trim().max(6).optional(), color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional() }).optional(),
        }).optional(),
      }))
      .mutation(async ({ input }) => {
        const saved = await saveClubOverrides(input);
        // Lagnamn och färger används även i sajtens medlemsregister
        notifySite("terms");
        return { club: saved };
      }),
    /** Ladda upp en logga (PNG/JPEG, base64) – ersätter profilens fil. */
    setLogo: adminProcedure
      .input(z.object({ key: z.enum(CLUB_ASSET_KEYS), base64: z.string().max(MAX_CLUB_ASSET_BASE64, "Bilden är för stor").regex(/^[A-Za-z0-9+/=]+$/) }))
      .mutation(async ({ input }) => {
        await setClubAsset(input.key, input.base64);
        return { club: await loadClub() };
      }),
    /** Ta bort uppladdad logga – profilens fil gäller igen. */
    resetLogo: adminProcedure
      .input(z.object({ key: z.enum(CLUB_ASSET_KEYS) }))
      .mutation(async ({ input }) => {
        await deleteClubAsset(input.key);
        return { club: await loadClub() };
      }),
    /** Vilka loggor som är uppladdade */
    logos: adminProcedure.query(() => listClubAssets()),
  }),

  // ─── Motståndare (matcher mot andra lag) ───────────────────────────────────
  // Loggan visas via GET /api/opponents/:id/logo (se server/_core/index.ts).

  opponents: router({
    list: moduleProcedure("media", "cards", "stats", "players", "matches", "report")
      .input(z.object({ includeArchived: z.boolean().optional() }).optional())
      .query(({ input }) => listOpponents(input?.includeArchived ?? false)),
    get: moduleProcedure("media", "cards", "stats", "players", "matches", "report").input(z.object({ id: z.number().int().positive() })).query(async ({ input }) => {
      const o = await getOpponent(input.id);
      if (!o) throw new TRPCError({ code: "NOT_FOUND", message: "Laget finns inte" });
      return o;
    }),
    save: adminProcedure
      .input(z.object({
        id: z.number().int().positive().optional(),
        name: z.string().trim().min(1, "Ange lagets namn").max(80),
        shortName: z.string().trim().max(10).nullable().optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        archived: z.boolean().optional(),
        logoBase64: z.string().max(MAX_OPPONENT_LOGO_BASE64, "Loggan är för stor").regex(/^[A-Za-z0-9+/=]+$/).nullable().optional(),
      }))
      .mutation(async ({ input }) => ({ id: await saveOpponent(input) })),
    delete: adminProcedure.input(z.object({ id: z.number().int().positive() })).mutation(async ({ input }) => {
      await deleteOpponent(input.id);
      return { success: true };
    }),
    addPlayer: adminProcedure
      .input(z.object({ opponentId: z.number().int().positive(), name: z.string().trim().min(1).max(80), number: z.string().trim().max(4).nullable().optional(), position: z.enum(["MV", "B", "C", "F", ""]).nullable().optional() }))
      .mutation(async ({ input }) => ({ id: await addOpponentPlayer(input.opponentId, { ...input, position: input.position || null }) })),
    updatePlayer: adminProcedure
      .input(z.object({ opponentId: z.number().int().positive(), id: z.number().int().positive(), name: z.string().trim().min(1).max(80).optional(), number: z.string().trim().max(4).nullable().optional(), position: z.enum(["MV", "B", "C", "F", ""]).nullable().optional(), active: z.boolean().optional() }))
      .mutation(async ({ input }) => {
        await updateOpponentPlayer(input.opponentId, input.id, { ...input, position: input.position === undefined ? undefined : input.position || null });
        return { success: true };
      }),
    deletePlayer: adminProcedure
      .input(z.object({ opponentId: z.number().int().positive(), id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        await deleteOpponentPlayer(input.opponentId, input.id);
        return { success: true };
      }),
    /** Lagets sparade uppställning (plats → spelar-id) – fylls i Lineup när laget väljs. */
    storedLineup: adminProcedure.input(z.object({ id: z.number().int().positive() })).query(({ input }) => getStoredOpponentLineup(input.id)),
    /** Lagets sparade lista (utan platser) – null = platser */
    storedList: adminProcedure.input(z.object({ id: z.number().int().positive() })).query(({ input }) => getStoredOpponentList(input.id)),
    setStoredList: adminProcedure
      .input(z.object({ id: z.number().int().positive(), ids: z.array(z.number().int().positive()).max(60).nullable() }))
      .mutation(async ({ input }) => { await setStoredOpponentList(input.id, input.ids); return { success: true }; }),
    /** Delningslänkar till laget */
    links: adminProcedure.input(z.object({ opponentId: z.number().int().positive() })).query(async ({ input }) => (await listOpponentLinks(input.opponentId)).map((l) => ({ ...l, ourView: ourViewOf(l) }))),
    createLink: adminProcedure
      .input(z.object({
        opponentId: z.number().int().positive(),
        /** Vad laget ser av vårt lag: uppställningen, bara spelarna eller inget */
        ourView: z.enum(["lineup", "players", "none"]).optional(),
        showOurTeam: z.boolean().optional(),
        days: z.number().int().min(1).max(60).default(7),
        /** Matchdagen: länken gäller till ett dygn efter (i stället för days) */
        matchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        try {
          return await createOpponentLink(input.opponentId, input.ourView ?? (input.showOurTeam ? "lineup" : "none"), { days: input.days, matchDate: input.matchDate });
        } catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message }); }
      }),
    /** Ändra vad laget ser av vårt lag och/eller matchdagen – länken är densamma */
    updateLink: adminProcedure
      .input(z.object({
        token: z.string().max(64),
        ourView: z.enum(["lineup", "players", "none"]).optional(),
        matchDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        try { return await updateOpponentLink(input.token, { ourView: input.ourView, matchDate: input.matchDate }); }
        catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message }); }
      }),
    revokeLink: adminProcedure.input(z.object({ token: z.string().max(64) })).mutation(async ({ input }) => {
      await revokeOpponentLink(input.token);
      return { success: true };
    }),
  }),

  // ─── Motståndarens delningslänk (utan inloggning, med token) ───────────────

  opponentLink: router({
    view: publicProcedure.input(z.object({ token: z.string().min(10).max(64) })).query(async ({ input }) => {
      try { return await linkView(input.token); } catch (e) { throw new TRPCError({ code: "NOT_FOUND", message: (e as Error).message }); }
    }),
    saveTeam: publicProcedure
      .input(z.object({
        token: z.string().min(10).max(64),
        name: z.string().trim().min(1).max(80),
        shortName: z.string().trim().max(10).nullable().optional(),
        color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
        logoBase64: z.string().max(MAX_OPPONENT_LOGO_BASE64, "Loggan är för stor").regex(/^[A-Za-z0-9+/=]+$/).nullable().optional(),
      }))
      .mutation(async ({ input }) => {
        const link = await resolveLink(input.token).catch((e) => { throw new TRPCError({ code: "NOT_FOUND", message: (e as Error).message }); });
        await saveOpponent({ id: link.opponentId, name: input.name, shortName: input.shortName, color: input.color, logoBase64: input.logoBase64 });
        return { success: true };
      }),
    addPlayer: publicProcedure
      .input(z.object({ token: z.string().min(10).max(64), name: z.string().trim().min(1).max(80), number: z.string().trim().max(4).nullable().optional(), position: z.enum(["MV", "B", "C", "F", ""]).nullable().optional() }))
      .mutation(async ({ input }) => {
        const link = await resolveLink(input.token).catch((e) => { throw new TRPCError({ code: "NOT_FOUND", message: (e as Error).message }); });
        const o = await getOpponent(link.opponentId);
        if ((o?.players.length ?? 0) >= 60) throw new TRPCError({ code: "BAD_REQUEST", message: "Max 60 spelare" });
        return { id: await addOpponentPlayer(link.opponentId, { ...input, position: input.position || null }) };
      }),
    updatePlayer: publicProcedure
      .input(z.object({ token: z.string().min(10).max(64), id: z.number().int().positive(), name: z.string().trim().min(1).max(80).optional(), number: z.string().trim().max(4).nullable().optional(), position: z.enum(["MV", "B", "C", "F", ""]).nullable().optional() }))
      .mutation(async ({ input }) => {
        const link = await resolveLink(input.token).catch((e) => { throw new TRPCError({ code: "NOT_FOUND", message: (e as Error).message }); });
        await updateOpponentPlayer(link.opponentId, input.id, { ...input, position: input.position === undefined ? undefined : input.position || null });
        await afterLinkPlayerChange(link.opponentId);
        return { success: true };
      }),
    /** Laget som lista (ids) eller platser (null) */
    setList: publicProcedure
      .input(z.object({ token: z.string().min(10).max(64), ids: z.array(z.number().int().positive()).max(60).nullable() }))
      .mutation(async ({ input }) => {
        try { await setLinkList(input.token, input.ids); } catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message }); }
        return { success: true };
      }),
    deletePlayer: publicProcedure
      .input(z.object({ token: z.string().min(10).max(64), id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        const link = await resolveLink(input.token).catch((e) => { throw new TRPCError({ code: "NOT_FOUND", message: (e as Error).message }); });
        // Tas ur uppställningen först (om spelaren står där)
        const view = await linkView(input.token);
        for (const [slot, pid] of Object.entries(view.lineup)) if (pid === input.id) await setLinkSlot(input.token, slot, null);
        if (view.list?.includes(input.id)) await setLinkList(input.token, view.list.filter((x) => x !== input.id));
        await updateOpponentPlayer(link.opponentId, input.id, { active: false });
        await afterLinkPlayerChange(link.opponentId);
        return { success: true };
      }),
    setSlot: publicProcedure
      .input(z.object({ token: z.string().min(10).max(64), slot: z.string().max(40), playerId: z.number().int().positive().nullable() }))
      .mutation(async ({ input }) => {
        try { await setLinkSlot(input.token, input.slot, input.playerId); } catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message }); }
        return { success: true };
      }),
  }),

  // ─── Mustaschkampen: medlemmarna laddar upp egna bilder ────────────────────
  // Öppen för alla 1 nov–5 dec, styrelsen (Media) hela året. Bilderna visas via
  // GET /api/campaign/entries/:id/photo (se server/_core/index.ts).
  campaign: router({
    /** Kampanjens logga (för märket i matchrapport, nyhet och Score Tracker under november) */
    badge: publicProcedure.query(async () => {
      const theme = await campaignTheme();
      return theme ? { name: theme.name, logo: themeLogoPath(theme) } : null;
    }),
    /** Startsidan: visa modulen? (öppen för alla, eller styrelsen) */
    visible: publicProcedure.query(async ({ ctx }) => {
      const theme = await campaignTheme();
      return { visible: !!theme && (campaignOpen() || hasModule(ctx.session, "media")), name: theme?.name ?? null, logo: themeLogoPath(theme), accent: theme?.accent ?? null, open: campaignOpen() };
    }),
    status: publicProcedure
      .input(z.object({ device: z.string().regex(/^[a-f0-9]{32}$/).optional() }).optional())
      .query(async ({ ctx, input }) => {
        const board = hasModule(ctx.session, "media");
        const open = campaignOpen();
        const theme = await campaignTheme();
        const canUse = !!theme && (open || board);
        // Inloggad medlem kopplad till en spelare: väljs automatiskt
        const players = canUse ? (await listPlayers()).filter((p) => p.active !== false) : [];
        const meP = ctx.member ? players.find((p) => p.externalId === String(ctx.member!.memberId)) : undefined;
        return {
          open, board, canUse, dates: campaignDates(),
          theme: theme ? { id: theme.id, name: theme.name, accent: theme.accent, slogan: theme.slogan, logo: themeLogoPath(theme) } : null,
          roster: players.map((p) => ({ id: p.id, name: p.name, number: p.number || null })),
          me: meP ? { id: meP.id, name: meP.name, number: meP.number || null } : null,
          mine: canUse && input?.device ? await myEntries(theme!.id, input.device) : [],
          limits: { perDevicePerDay: CAMPAIGN_LIMITS.perDevicePerDay },
        };
      }),
    upload: publicProcedure
      .input(z.object({
        device: z.string().regex(/^[a-f0-9]{32}$/),
        playerId: z.string().max(64).nullable(),
        name: z.string().max(60),
        number: z.string().regex(/^\d{0,2}$/).nullable(),
        imageBase64: z.string().max(CAMPAIGN_LIMITS.maxUploadBase64, "Bilden är för stor").regex(/^[A-Za-z0-9+/=]+$/),
      }))
      .mutation(async ({ ctx, input }) => {
        const theme = await campaignTheme();
        if (!theme || !(campaignOpen() || hasModule(ctx.session, "media"))) throw new TRPCError({ code: "FORBIDDEN", message: "Mustaschkampen är stängd just nu" });
        // Vald spelare: namn och nummer från truppen (inte från det som skickats)
        let { name, number } = input;
        let playerId: string | null = null;
        if (input.playerId) {
          const p = (await listPlayers()).find((x) => x.id === input.playerId && x.active !== false);
          if (!p) throw new TRPCError({ code: "BAD_REQUEST", message: "Spelaren finns inte – välj igen" });
          playerId = p.id; name = p.name; number = p.number || null;
        }
        const ip = String(ctx.req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || ctx.req.ip || "";
        try {
          const r = await addEntry({ themeId: theme.id, playerId, name, number: number || null, imageBase64: input.imageBase64, device: input.device, ip });
          if (!r.ok) {
            const msg = r.reason === "name" ? "Skriv ditt namn" : r.reason === "full" ? "Kampanjen har tagit emot så många bilder den kan" : `Max ${r.reason === "device" ? CAMPAIGN_LIMITS.perDevicePerDay : CAMPAIGN_LIMITS.perIpPerDay} bilder per dygn – prova igen i morgon`;
            throw new TRPCError({ code: r.reason === "name" ? "BAD_REQUEST" : "TOO_MANY_REQUESTS", message: msg });
          }
          return { id: r.id };
        } catch (e) {
          if (e instanceof TRPCError) throw e;
          throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message });
        }
      }),
    deleteMine: publicProcedure
      .input(z.object({ device: z.string().regex(/^[a-f0-9]{32}$/), id: z.number().int().positive() }))
      .mutation(async ({ input }) => ({ ok: await deleteEntry(input.id, input.device) })),
    /** Styrelsen (Media): alla bidrag, äldst först */
    entries: moduleProcedure("media").query(async () => {
      const theme = await campaignTheme();
      return theme ? allEntries(theme.id) : [];
    }),
    delete: moduleProcedure("media")
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => ({ ok: await deleteEntry(input.id) })),
  }),

  // ─── Omröstningar och intresseanmälningar (server/polls.ts) ────────────────
  polls: router({
    /** Startsidan: öppna omröstningar (rutan visas när det finns någon, eller för admin) */
    summary: publicProcedure.query(async () => openPollsSummary()),
    list: publicProcedure
      .input(z.object({ device: z.string().regex(/^[a-f0-9]{32}$/).optional() }).optional())
      .query(async ({ ctx, input }) => {
        const admin = isAdmin(ctx.session);
        const players = admin ? await listPlayers() : [];
        const byId = new Map(players.map((p) => [p.id, p.name]));
        return listPolls({ device: input?.device ?? null, memberId: ctx.member?.memberId ?? null, admin, playerName: (id) => byId.get(id) ?? null });
      }),
    vote: publicProcedure
      .input(z.object({ device: z.string().regex(/^[a-f0-9]{32}$/), pollId: z.number().int().positive(), choices: z.array(z.number().int().positive()).min(1).max(POLL_LIMITS.maxOptions) }))
      .mutation(async ({ ctx, input }) => {
        const memberId = ctx.member?.memberId ?? null;
        const playerId = memberId != null ? (await listPlayers()).find((p) => p.externalId === String(memberId))?.id ?? null : null;
        const ip = String(ctx.req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || ctx.req.ip || "";
        const r = await castVote({ ...input, memberId, playerId, ip });
        if (!r.ok) {
          const msg = { missing: "Omröstningen finns inte längre", closed: "Omröstningen är stängd", choices: "Välj ett alternativ", ip: "För många svar från samma nätverk" }[r.reason];
          throw new TRPCError({ code: r.reason === "ip" ? "TOO_MANY_REQUESTS" : "BAD_REQUEST", message: msg });
        }
        return { ok: true };
      }),
    unvote: publicProcedure
      .input(z.object({ device: z.string().regex(/^[a-f0-9]{32}$/), pollId: z.number().int().positive() }))
      .mutation(async ({ ctx, input }) => ({ ok: await removeVote(input.pollId, input.device, ctx.member?.memberId ?? null) })),
    save: adminProcedure
      .input(z.object({
        id: z.number().int().positive().optional(),
        kind: z.enum(["poll", "interest"]),
        title: z.string().max(120),
        description: z.string().max(2000).nullable(),
        options: z.array(z.object({ id: z.number().int().positive().nullable().optional(), text: z.string().max(120) })).max(POLL_LIMITS.maxOptions),
        multi: z.boolean(),
        closesAt: z.string().datetime({ offset: true }).nullable(),
      }))
      .mutation(async ({ input }) => {
        try {
          return { id: await savePoll({ ...input, closesAt: input.closesAt ? new Date(input.closesAt) : null }) };
        } catch (e) {
          throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message });
        }
      }),
    setClosed: adminProcedure
      .input(z.object({ id: z.number().int().positive(), closed: z.boolean() }))
      .mutation(async ({ input }) => ({ ok: await setPollClosed(input.id, input.closed) })),
    delete: adminProcedure
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => { await deletePoll(input.id); return { ok: true }; }),
  }),

  // ─── Media: egna Instagram-inlägg ──────────────────────────────────────────
  // Egen bild visas via GET /api/media/:id/photo (se server/_core/index.ts).

  media: router({
    list: moduleProcedure("media").query(async () => {
      const [posts, withPhoto, counts] = await Promise.all([listMediaPosts(), mediaPhotoIds(), mediaPhotoCounts()]);
      return posts.map((p) => ({ ...p, hasPhoto: withPhoto.has(p.id), photoCount: counts.get(p.id) ?? 0 }));
    }),
    save: moduleProcedure("media")
      .input(z.object({
        id: z.number().int().positive().optional(),
        type: z.enum(["lineup", "text", "cards", "stats", "result", "award", "image", "bill", "front", "article", "interview", "campaign"]),
        title: z.string().trim().min(1).max(120),
        settings: z.record(z.string(), z.unknown()),
        caption: z.string().max(3000),
        photoBase64: z.string().max(MAX_MEDIA_PHOTO_BASE64, "Bilden är för stor").regex(/^[A-Za-z0-9+/=]+$/).nullable().optional(),
        /** Kampanj: deltagarnas bilder i ordning (undefined = behåll som de är) */
        photos: z.array(z.union([
          z.object({ keep: z.number().int().min(0).max(MAX_POST_PHOTOS - 1) }),
          z.object({ data: z.string().max(MAX_POST_PHOTO_BASE64, "En bild är för stor").regex(/^\/9j\/[A-Za-z0-9+/=]+$/, "Bilderna måste vara JPEG") }),
        ])).max(MAX_POST_PHOTOS, `Högst ${MAX_POST_PHOTOS} bilder`).optional(),
      }))
      .mutation(async ({ input }) => {
        if (input.photoBase64 && !input.photoBase64.startsWith("/9j/")) throw new TRPCError({ code: "BAD_REQUEST", message: "Bilden måste vara JPEG" });
        if (JSON.stringify(input.settings).length > 200_000) throw new TRPCError({ code: "BAD_REQUEST", message: "För mycket data i inlägget" });
        const { photos, ...post } = input;
        const id = await saveMediaPost(post);
        if (photos) {
          try { await setPostPhotos(id, photos, !!input.id && input.id === id); }
          catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message }); }
        }
        return { id };
      }),
    // Kampanjteman (t.ex. Mustaschkampen) – gäller alla inlägg med temat
    themes: router({
      list: moduleProcedure("media").query(() => listThemes()),
      save: moduleProcedure("media")
        .input(z.object({
          id: z.number().int().positive().optional(),
          name: z.string().trim().min(1).max(60),
          accent: z.string().regex(/^#[0-9a-fA-F]{6}$/),
          title: z.string().trim().max(80),
          subtitle: z.string().trim().max(120),
          slogan: z.string().trim().max(80),
          tags: z.string().trim().max(200),
          background: z.string().max(20),
          dim: z.number().int().min(0).max(100),
          logo: z.string().max(MAX_THEME_LOGO_BASE64, "Loggan är för stor").regex(/^[A-Za-z0-9+/=]+$/).nullable().optional(),
          photo: z.string().max(MAX_THEME_PHOTO_BASE64, "Bilden är för stor").regex(/^[A-Za-z0-9+/=]+$/).nullable().optional(),
        }))
        .mutation(async ({ input }) => {
          if (input.logo && !imageMime(input.logo)) throw new TRPCError({ code: "BAD_REQUEST", message: "Loggan måste vara PNG eller JPEG" });
          if (input.photo && imageMime(input.photo) !== "image/jpeg") throw new TRPCError({ code: "BAD_REQUEST", message: "Bakgrunden måste vara JPEG" });
          return { id: await saveTheme(input) };
        }),
      delete: moduleProcedure("media")
        .input(z.object({ id: z.number().int().positive() }))
        .mutation(async ({ input }) => {
          await deleteTheme(input.id);
          return { success: true };
        }),
    }),
    delete: moduleProcedure("media")
      .input(z.object({ id: z.number().int().positive() }))
      .mutation(async ({ input }) => {
        await deleteMediaPost(input.id);
        return { success: true };
      }),
  }),

  // ─── Notiser (e-post) ───────────────────────────────────────────────────────

  // Externa källor (SHL-tabell och matcher) – nyckel och status i Inställningar
  external: router({
    status: adminProcedure.query(() => externalStatus()),
    set: adminProcedure
      .input(z.object({ apiKey: z.string().trim().max(200).nullable().optional(), rapidApi: z.boolean().optional(), enabled: z.boolean().optional(), dailyCap: z.number().int().min(5).max(1000).optional() }))
      .mutation(async ({ input }) => { await setExternalConfig(input); return externalStatus(); }),
    refresh: adminProcedure.mutation(async () => ({ ...(await refreshShl(true)), status: await externalStatus() })),
    shl: moduleProcedure("media").query(() => getShl()),
    leagues: adminProcedure.query(() => savedLeagues()),
    fetchLeagues: adminProcedure.mutation(() => fetchLeagues()),
  }),
  notifications: router({
    get: adminProcedure.query(async () => ({
      smtpConfigured: smtpConfigured(),
      from: ENV.smtpFrom || null,
      types: Object.entries(NOTIFICATION_TYPES).map(([id, label]) => ({ id, label })),
      recipients: await getRecipients(),
    })),
    set: adminProcedure
      .input(z.array(z.object({
        email: z.string().trim().email("Ogiltig e-postadress").max(200),
        types: z.array(z.enum(Object.keys(NOTIFICATION_TYPES) as [NotificationType, ...NotificationType[]])),
      })).max(30))
      .mutation(async ({ input }) => {
        await setRecipients(input);
        return { success: true };
      }),
    test: adminProcedure
      .input(z.object({ email: z.string().trim().email() }))
      .mutation(({ input }) => sendTestMail(input.email)),
  }),

  // ─── Sponsorer ─────────────────────────────────────────────────────────────

  sponsors: router({
    /** Alla sponsorer med logga och visningar denna och förra säsongen. Öppen – Score Tracker behöver den. */
    list: publicProcedure.query(async () => ({ ...(await listSponsors()), managedBySite: sponsorsManagedBySite() })),

    create: adminProcedure
      .input(z.object({ name: z.string().trim().min(1).max(120), logo: logoSchema.nullable(), active: z.boolean().default(true), slogan: z.string().trim().max(120).nullable().optional() }))
      .mutation(async ({ input }) => {
        assertSponsorsEditable();
        await createSponsor(input);
        return { success: true };
      }),

    update: adminProcedure
      .input(
        z.object({
          id: z.number().int(),
          name: z.string().trim().min(1).max(120).optional(),
          logo: logoSchema.nullable().optional(),
          active: z.boolean().optional(),
          /** Annonstext i Stålbladet */
          slogan: z.string().trim().max(120).nullable().optional(),
        })
      )
      .mutation(async ({ input }) => {
        assertSponsorsEditable();
        await updateSponsor(input);
        return { success: true };
      }),

    move: adminProcedure
      .input(z.object({ id: z.number().int(), direction: z.enum(["up", "down"]) }))
      .mutation(async ({ input }) => {
        assertSponsorsEditable();
        await moveSponsor(input.id, input.direction);
        return { success: true };
      }),

    delete: adminProcedure
      .input(z.object({ id: z.number().int() }))
      .mutation(async ({ input }) => {
        assertSponsorsEditable();
        await deleteSponsor(input.id);
        return { success: true };
      }),

    /** En nyhet ("Dagens lag") skapades med den här matchsponsorn. */
    recordNews: lineupProcedure
      .input(z.object({ sponsorId: z.number().int() }))
      .mutation(async ({ input }) => {
        await recordSponsorNews(input.sponsorId);
        return { success: true };
      }),
  }),

  // ─── Lineup State ──────────────────────────────────────────────────────────

  /**
   * Live (server/liveMatch.ts): en inloggad Score Tracker sänder, alla följer på /live.
   * Läktaren: hjärtan och kommentarer (Inställningar → Live).
   */
  /** Vilka som fyller år en viss dag (🎂 i Lineup och Live). Bara datum nära i tiden. */
  birthdays: router({
    on: publicProcedure
      .input(z.object({ date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }))
      .query(async ({ input }) => (await import("./birthdays")).birthdayIdsOn(input.date)),
  }),

  live: router({
    state: liveProcedure.query(async ({ ctx }) => {
      const ip = String(ctx.req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || ctx.req.ip || "";
      await touchViewer(ip, String(ctx.req.headers["user-agent"] ?? ""));
      // Samma svar till alla tittare: byggs högst var 2:a sekund (många tittare × var 4:e sekund)
      if (!liveStateCache || Date.now() - liveStateCache.at > 2_000) {
        liveStateCache = { at: Date.now(), value: await buildLiveState(ctx) };
      }
      const v = liveStateCache.value;
      return { ...v, watching: v.phase === "live" ? watchingNow() : 0 };
    }),

    /** Startsidan: pågår en livesändning just nu? */
    isLive: publicProcedure.query(async ({ ctx }) => {
      const { canLive } = await import("./publicAccess");
      return { live: (await canLive(ctx.session, ctx.member)) && isLive(await currentSession()) };
    }),
    heart: liveProcedure.input(z.object({ team: z.enum(["white", "green"]) })).mutation(async ({ ctx, input }) => {
      const ip = String(ctx.req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || ctx.req.ip || "";
      const viewer = await touchViewer(ip, String(ctx.req.headers["user-agent"] ?? ""));
      return { ok: viewer ? await sendHeart(viewer, input.team) : false };
    }),
    comment: liveProcedure
      .input(z.object({ name: z.string().max(60), text: z.string().min(1).max(500) }))
      .mutation(async ({ ctx, input }) => {
        const ip = String(ctx.req.headers["x-forwarded-for"] ?? "").split(",")[0].trim() || ctx.req.ip || "";
        const s = await currentSession();
        const viewer = (await touchViewer(ip, String(ctx.req.headers["user-agent"] ?? ""))) ?? (s && s.salt ? null : viewerCode(ip, String(ctx.req.headers["user-agent"] ?? ""), s?.id ?? "x"));
        if (!viewer) throw new TRPCError({ code: "BAD_REQUEST", message: "Läktaren är stängd" });
        const r = await postComment(viewer, input.name, input.text);
        if (!r.ok) {
          const msg = r.reason === "wait" ? `Vänta ${Math.ceil((r.waitMs ?? 0) / 1000)} s` : r.reason === "limit" ? "Max 50 kommentarer per match" : r.reason === "empty" ? "Skriv något" : "Läktaren är stängd";
          throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: msg });
        }
        const { viewer: _v, ...c } = r.comment;
        liveStateCache = null;
        return c;
      }),

    /** Score Tracker: läget för sändningen (min enhet, tittare, hjärtan, kommentarer inkl. dolda) */
    status: broadcastProcedure.input(z.object({ deviceId: z.string().max(64) })).query(async ({ input }) => {
      const s = await currentSession();
      const live = isLive(s);
      return {
        live,
        mine: live && s!.deviceId === input.deviceId,
        startedAt: live ? s!.startedAt : null,
        watching: live ? watchingNow() : 0,
        uniqueViewers: s ? s.viewerHashes?.length ?? s.uniqueViewers : 0,
        hearts: s?.hearts ?? { white: 0, green: 0 },
        comments: s && (live || isAfter(s)) ? await listComments(s.id, true) : [],
        laktaren: (await getLiveConfig()).laktaren,
        // Matchen som den sänds – hämtas av den som tar över (fortsätter där den andra slutade)
        match: live ? { whiteScore: s!.whiteScore, greenScore: s!.greenScore, goals: s!.goals, matchStartTime: s!.matchStartTime, endTime: s!.endTime, updatedAt: s!.updatedAt } : null,
        // Senaste sändningen avslutades automatiskt och sparades i matchhistoriken
        autoSaved: s && s.endedAt && s.autoSavedMatchId ? { sessionId: s.id, matchId: s.autoSavedMatchId } : null,
      };
    }),
    start: broadcastProcedure.input(z.object({ deviceId: z.string().min(8).max(64), takeover: z.boolean().optional() })).mutation(async ({ input }) => {
      const r = await startLive(input.deviceId, !!input.takeover);
      if (!r.ok) throw new TRPCError({ code: "CONFLICT", message: "Live sänds redan från en annan enhet" });
      return { id: r.session.id };
    }),
    push: broadcastProcedure
      .input(z.object({
        deviceId: z.string().max(64),
        whiteScore: z.number().int().min(0).max(99), greenScore: z.number().int().min(0).max(99),
        goals: z.array(z.object({
          team: z.enum(["white", "green"]), timestamp: z.string().max(40),
          scorer: z.string().max(80).optional(), scorerId: z.string().max(80).optional(),
          assist: z.string().max(80).optional(), assistId: z.string().max(80).optional(),
          other: z.string().max(400).optional(), sponsor: z.string().max(120).optional(),
        })).max(80),
        matchStartTime: z.string().max(40).nullable(), endTime: z.string().max(5).nullable(),
      }))
      .mutation(async ({ input }) => {
        const { deviceId, ...data } = input;
        const ok = await pushLive(deviceId, data);
        liveStateCache = null;
        if (!ok) throw new TRPCError({ code: "CONFLICT", message: "Den här enheten sänder inte längre" });
        return { ok };
      }),
    /** Styrelsen: avsluta livesändningen nu (bara sändningen – matchen och statistiken påverkas inte). */
    adminEnd: adminProcedure.mutation(async () => {
      const ok = await endLiveNow();
      liveStateCache = null;
      return { ok };
    }),
    /** Styrelsen: stäng livesidans slutvisning nu (statistiken påverkas inte). */
    dismiss: adminProcedure.mutation(async () => {
      const ok = await dismissLive();
      liveStateCache = null;
      return { ok };
    }),
    end: broadcastProcedure.input(z.object({ deviceId: z.string().max(64), force: z.boolean().optional() })).mutation(async ({ input }) => {
      const ok = await endLive(input.force ? null : input.deviceId);
      // Unika tittare och hjärtan sparas med matchen som just sparades (inom 15 min)
      if (ok) {
        const s = await currentSession();
        const latest = (await getAllMatchesIncludingUnreviewed()).find((m) => m.reviewStatus !== "rejected");
        if (s && latest && Date.now() - new Date(latest.createdAt).getTime() < 15 * 60_000) {
          const report = (latest as { report?: Record<string, unknown> | null }).report ?? {};
          await setMatchReport(latest.id, { ...report, live: { viewers: s.uniqueViewers, hearts: s.hearts } } as never).catch(() => undefined);
        }
      }
      return { ok };
    }),
    hide: lineupProcedure.input(z.object({ id: z.string().max(20), hidden: z.boolean() })).mutation(async ({ input }) => {
      liveStateCache = null;
      return { ok: await hideComment(input.id, input.hidden) };
    }),
    getConfig: adminProcedure.query(() => getLiveConfig()),
    setConfig: adminProcedure.input(z.object({ laktaren: z.boolean() })).mutation(async ({ input }) => {
      await setLiveConfig(input);
      return { success: true };
    }),
  }),

  lineup: router({
    /** Aktuell uppställning (öppen – visas i Score Tracker). */
    getState: scoreProcedure.query(async () => {
      const { doc, version, appliedPatchIds } = await getLineupSnapshot();
      return { ...doc, version, appliedPatchIds };
    }),

    /** Tillämpa en ändring (patch) på uppställningen. Skickas live till alla enheter. */
    patch: lineupProcedure
      .input(
        z.object({
          id: z.string().min(8).max(64),
          clientId: z.string().max(64).optional(),
          ops: z.array(lineupOpSchema).min(1).max(500),
        })
      )
      .mutation(async ({ ctx, input }) => {
        return applyLineupPatch(input.id, input.ops as LineupOp[], input.clientId, await changedByName(ctx.session, ctx.member));
      }),


    /**
     * Calculate the most-played position for each player from match history.
     * Returns a map: playerKey -> { mostPlayed: "B", stats: { B: 10, C: 2, ... } }
     */
    /** De senaste 30 matchernas vinnare (Vita/Gröna/oavgjort), äldst först – resultatraden under prediktionen. */
    recentResults: lineupProcedure.query(async () => recentWinners(await getAllMatchResults(), 30)),

    /** De tio senaste spelade matchernas uppställningar (från Score Tracker), för att hämta dem igen. */
    recentMatchLineups: lineupProcedure.query(async () => {
      const matches = (await getAllMatchResults())
        .filter((m) => (m.lineup as { lineup?: Record<string, unknown> } | null)?.lineup && Object.keys((m.lineup as { lineup: Record<string, unknown> }).lineup).length > 0)
        .sort((a, b) => new Date((b.matchStartTime ?? b.matchEndTime ?? b.createdAt) as unknown as string).getTime() - new Date((a.matchStartTime ?? a.matchEndTime ?? a.createdAt) as unknown as string).getTime())
        .slice(0, 10);
      return matches.map((m) => {
        const d = new Date((m.matchStartTime ?? m.matchEndTime ?? m.createdAt) as unknown as string);
        const wrap = m.lineup as { teamAName?: string; teamBName?: string; lineup: Record<string, unknown> };
        return {
          id: m.id,
          label: `Lagen ${d.getDate()}/${d.getMonth() + 1} – ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`,
          result: `${m.teamWhiteScore}–${m.teamGreenScore}`,
          teamAName: wrap.teamAName ?? defaultTeamNames().teamAName,
          teamBName: wrap.teamBName ?? defaultTeamNames().teamBName,
          lineup: wrap.lineup,
          playedAt: d.toISOString(),
        };
      });
    }),

    /**
     * Laget för Score Tracker: det låsta (efter publicerad nyhet) om spärren är
     * aktiv, annars det aktuella.
     */
    /**
     * Laget i Score Tracker. Inloggade ser alltid laget (det låsta efter publicerad
     * nyhet, annars Lineup). Andra ser det enligt scoreLineupView: publicerat lag,
     * annars live från 75 min före matchstart.
     */
    scoreState: scoreProcedure.query(async ({ ctx }) => {
      const lock = await getActiveLock();
      const { doc } = await getLineupSnapshot();
      let view: import("./scoreLineupView").ScoreLineupView | { mode: "staff" } = { mode: "staff" };
      // Styrelsen och Lineup-länkar ser alltid laget; andra (även delade modullänkar) enligt publiceringen
      if (!canLineup(ctx.session)) {
        const ev = await nextEvent().catch(() => null);
        view = scoreLineupView(lock, eventStart(ev?.date, ev?.time));
        if (view.mode === "scheduled" || view.mode === "hidden") {
          // Inget lag att visa än: tomma lag – men motståndaren (namn, logga, spelare) så att mål kan registreras
          const lag = await lagetEvent().catch(() => null);
          const base = doc.setup?.mode === "external" && !externalIsNext(doc.setup, lag?.date) ? await internalScoreState(doc) : doc;
          const o = base.setup?.mode === "external" && base.setup.opponentId ? await getOpponent(base.setup.opponentId).catch(() => null) : null;
          return {
            ...base, players: [], lineup: {}, locked: false, lockedAt: null, lockExpiresAt: null, view,
            ...(o ? { teamBName: o.name.toUpperCase() } : {}),
            opponent: o ? {
              id: o.id, name: o.name, shortName: o.shortName, color: o.color, logoUrl: o.logoUrl,
              players: o.players.filter((p) => p.active).map((p) => ({ id: opponentPlayerId(p.id), name: p.name, number: p.number ?? "", position: p.position ?? "" })),
            } : null,
          };
        }
      }
      let state = lock ? lock.doc : doc;
      // Lineup kan vara inställd på en extern match längre fram (t.ex. om en månad) medan
      // nästa evenemang är en internmatch: då gäller internmatchens sparade uppställning här
      let laterExternal: { name: string; date: string | null; emptyInternal: boolean } | null = null;
      if (!lock && state.setup?.mode === "external") {
        const lag = await lagetEvent().catch(() => null);
        if (!externalIsNext(state.setup, lag?.date)) {
          const o = state.setup.opponentId ? await getOpponent(state.setup.opponentId).catch(() => null) : null;
          const ext = state.setup;
          state = await internalScoreState(state);
          laterExternal = { name: o?.name ?? "motståndaren", date: ext.date ?? null, emptyInternal: Object.keys(state.lineup).length === 0 };
        }
      }
      // Mot motståndare: lagets namn, färg och logga till Score Tracker
      const opp = state.setup?.mode === "external" && state.setup.opponentId ? await getOpponent(state.setup.opponentId).catch(() => null) : null;
      return {
        ...state, locked: !!lock, lockedAt: lock?.lockedAt ?? null, lockExpiresAt: lock?.expiresAt ?? null,
        // Mot annat lag: motståndarens namn från registret (uppställningens lagnamn kan vara "MOTSTÅNDARE")
        ...(opp ? { teamBName: opp.name.toUpperCase() } : {}),
        // Lineup står på en extern match längre fram – Score Tracker visar dagens internmatch
        laterExternal,
        opponent: opp ? {
          id: opp.id, name: opp.name, shortName: opp.shortName, color: opp.color, logoUrl: opp.logoUrl,
          // Lagets sparade spelare – går att välja som målskytt även om de inte står i uppställningen
          players: opp.players.filter((p) => p.active).map((p) => ({ id: opponentPlayerId(p.id), name: p.name, number: p.number ?? "", position: p.position ?? "" })),
        } : null,
        view,
      };
    }),
    /** Spärrens läge för Lineup: låst, när, och om Lineup ändrats sedan dess. */
    lockStatus: lineupProcedure.query(async () => {
      const lock = await getActiveLock();
      if (!lock) return { locked: false as const };
      const { doc } = await getLineupSnapshot();
      return { locked: true as const, lockedAt: lock.lockedAt, expiresAt: lock.expiresAt, newsTitle: lock.newsTitle, changed: differsFromLock(doc, lock) };
    }),
    /** Lås upp: Score Tracker använder Lineup som den ser ut nu. */
    unlock: lineupProcedure.mutation(async () => {
      await unlockLineup();
      return { success: true };
    }),

    /** När uppställningen senast ändrades (visas som "Ändrad torsdag 18:43"). */
    /** Sparad uppställning för en match (internmatch eller mot ett lag) – se server/lineupContexts.ts */
    context: lineupProcedure.input(z.object({ key: z.string().regex(/^(internal|opp-\d+)$/) })).query(({ input }) => getLineupContext(input.key)),
    saveContext: lineupProcedure
      .input(z.object({
        key: z.string().regex(/^(internal|opp-\d+)$/),
        slots: z.record(z.string().max(40), z.string().max(80)),
        teamAConfig: z.any().optional(),
        teamBConfig: z.any().optional(),
      }))
      .mutation(async ({ input }) => {
        await saveLineupContext(input.key, { slots: input.slots, teamAConfig: input.teamAConfig, teamBConfig: input.teamBConfig });
        return { success: true };
      }),

    lastChanged: lineupProcedure.query(async () => {
      const { at, by } = await getLineupChanged();
      return { changedAt: at?.toISOString() ?? null, changedBy: by };
    }),

    positionHistory: lineupProcedure.query(async () => {
      const allMatches = await getAllMatchResults();
      const history = positionAndTeamHistory(allMatches);

      // Spelarbrickan: säsongens siffror (GP m.m.) och rutorna för Vita/Gröna räknas över samma period –
      // det pågående hockeyåret enligt Inställningar → Perioder (försäsong, säsong och slutspel).
      // Övriga delar av appen (spelarsidan, hockeykorten …) räknar säsongen som förut.
      const { getCurrentPeriods } = await import("./periodsConfig");
      const periods = await getCurrentPeriods();
      const seasonLabel = `${periods.preseasonFrom.slice(0, 4)}/${String((Number(periods.preseasonFrom.slice(0, 4)) + 1) % 100).padStart(2, "0")}`;
      const sum = (lines: Array<PlayerRecord & { teams: { white: number; green: number } }>) => {
        const r = { matches: 0, wins: 0, draws: 0, losses: 0, goals: 0, assists: 0, teams: { white: 0, green: 0 } };
        for (const l of lines) {
          r.matches += l.matches; r.wins += l.wins; r.draws += l.draws; r.losses += l.losses; r.goals += l.goals; r.assists += l.assists;
          r.teams.white += l.teams.white; r.teams.green += l.teams.green;
        }
        return r;
      };
      const yearLines = seasonHistory(matchesBetween(allMatches, periods.preseasonFrom, periods.playoffTo));
      const form = recentForm(allMatches, 10);
      const records: Record<string, { season: PlayerRecord & { label: string }; total: PlayerRecord; form: string }> = {};
      const yearTeams = new Map<string, { white: number; green: number }>();
      for (const [id, lines] of seasonHistory(allMatches)) {
        const { teams: _t, ...total } = sum(lines);
        const { teams, ...year } = sum(yearLines.get(id) ?? []);
        yearTeams.set(id, teams);
        records[id] = { season: { label: seasonLabel, ...year }, total, form: (form.players.get(id) ?? []).join("") };
      }

      const result: Record<string, { mostPlayed: string; stats: Record<string, number>; mostPlayedTeam?: string; teamStats?: Record<string, number>; record?: (typeof records)[string]; yearTeams?: { white: number; green: number } }> = {};
      for (const [playerKey, h] of Object.entries(history)) result[playerKey] = { ...h, record: records[playerKey], yearTeams: yearTeams.get(playerKey) };

      return result;
    }),
  }),

  // ─── Saved Lineups ────────────────────────────────────────────────────────

  savedLineups: router({
    /** Get all saved lineups */
    list: lineupProcedure.query(async () => {
      return getAllSavedLineups();
    }),

    /** En delad/sparad uppställning via länk. Öppen (skrivskyddad); delningslänkar går ut efter 48 h. */
    getByShareId: publicProcedure
      .input(z.object({ shareId: z.string().max(20) }))
      .query(async ({ input }) => {
        const row = await getSavedLineupByShareId(input.shareId);
        if (!row) return null;
        if (row.expiresAt && row.expiresAt.getTime() < Date.now()) return null;
        return row;
      }),

    /** Create a new saved lineup */
    create: lineupProcedure
      .input(
        z.object({
          name: z.string().min(1).max(200),
          teamAName: z.string(),
          teamBName: z.string(),
          lineup: z.record(z.string(), z.any()),
          /** true = delningslänk som går ut efter 48 h och inte syns bland sparade. */
          share: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const { share, ...data } = input;
        await deleteExpiredShares().catch(() => {});
        const result = await createSavedLineup({ ...data, expiresInHours: share ? 48 : undefined });
        if (share) return result;
        // Notify SSE clients
        sseManager.notifySavedLineupsChange({
          action: "created",
          shareId: result.shareId,
          id: result.id,
        });
        return result;
      }),

    /** Toggle favorite status */
    toggleFavorite: lineupProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await toggleSavedLineupFavorite(input.id);
        sseManager.notifySavedLineupsChange({
          action: "favoriteToggled",
          id: input.id,
        });
        return { success: true };
      }),

    /** Delete a saved lineup */
    delete: adminProcedure
      .input(z.object({ id: z.number() }))
      .mutation(async ({ input }) => {
        await deleteSavedLineup(input.id);
        sseManager.notifySavedLineupsChange({
          action: "deleted",
          id: input.id,
        });
        return { success: true };
      }),
  }),

  // ─── Settings ──────────────────────────────────────────────────────────────

  settings: router({
    /** Test laget.se connection with current credentials */
    testLagetSeConnection: adminProcedure.mutation(async () => {
      try {
        const result = await fetchAttendance();
        if (result.error && result.error.includes("Kontrollera användarnamn")) {
          return { success: false, error: "Felaktigt användarnamn eller lösenord" };
        }
        if (result.error) {
          return { success: false, error: result.error };
        }
        return {
          success: true,
          eventTitle: result.eventTitle,
          eventDate: result.eventDate,
          totalRegistered: result.totalRegistered,
        };
      } catch (err: any) {
        return { success: false, error: err.message || "Okänt fel" };
      }
    }),

    /** Get PIR settings (all granular toggles) */
    getPirSettings: lineupProcedure.query(async () => {
      const [enabled, showRating, showTrend, showTeamStrength, showPrediction, useForBalance] = await Promise.all([
        getConfigValue("pir_enabled"),
        getConfigValue("pir_show_rating"),
        getConfigValue("pir_show_trend"),
        getConfigValue("pir_show_team_strength"),
        getConfigValue("pir_show_prediction"),
        getConfigValue("pir_use_for_balance"),
      ]);
      return {
        enabled: enabled === "true",
        showRating: showRating !== "false",       // default true when PIR enabled
        showTrend: showTrend !== "false",         // default true when PIR enabled
        showTeamStrength: showTeamStrength !== "false", // default true
        showPrediction: showPrediction !== "false",     // default true
        useForBalance: useForBalance !== "false",       // default true (always use for balance)
      };
    }),

    /** Update PIR settings (requires admin password) */
    setPirSettings: adminProcedure
      .input(
        z.object({
          password: z.string().optional(),
          enabled: z.boolean().optional(),
          showRating: z.boolean().optional(),
          showTrend: z.boolean().optional(),
          showTeamStrength: z.boolean().optional(),
          showPrediction: z.boolean().optional(),
          useForBalance: z.boolean().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const updates: Promise<void>[] = [];
        if (input.enabled !== undefined) updates.push(setConfigValue("pir_enabled", input.enabled ? "true" : "false"));
        if (input.showRating !== undefined) updates.push(setConfigValue("pir_show_rating", input.showRating ? "true" : "false"));
        if (input.showTrend !== undefined) updates.push(setConfigValue("pir_show_trend", input.showTrend ? "true" : "false"));
        if (input.showTeamStrength !== undefined) updates.push(setConfigValue("pir_show_team_strength", input.showTeamStrength ? "true" : "false"));
        if (input.showPrediction !== undefined) updates.push(setConfigValue("pir_show_prediction", input.showPrediction ? "true" : "false"));
        if (input.useForBalance !== undefined) updates.push(setConfigValue("pir_use_for_balance", input.useForBalance ? "true" : "false"));
        await Promise.all(updates);
        return { success: true };
      }),

    // Keep backward compat aliases
    getPirEnabled: adminProcedure.query(async () => {
      const val = await getConfigValue("pir_enabled");
      return { enabled: val === "true" };
    }),
    setPirEnabled: adminProcedure
      .input(z.object({ enabled: z.boolean(), password: z.string().optional() }))
      .mutation(async ({ input }) => {
        await setConfigValue("pir_enabled", input.enabled ? "true" : "false");
        return { success: true };
      }),
  }),

  // ─── PIR (Player Impact Rating) ──────────────────────────────────────────

  pir: router({
    /** Get PIR ratings for all players (enhanced with trend, confidence, etc.) */
    getRatings: lineupOrModuleProcedure("stats", "cards", "players").query(async ({ ctx }) => {
      // Bara styrelsen ser PIR om inget annat valts (Inställningar → PIR) – övriga får en tom lista
      if (!(await canSeePir(ctx.session))) return [];
      // Räknas bara om när matcherna eller inställningarna har ändrats.
      return getPirRatings();
    }),

    /** Om den inloggade får se PIR (styr vad som visas i appen). */
    canSee: publicProcedure.query(({ ctx }) => canSeePir(ctx.session)),

    /** Vem som ser PIR (styrelsen). */
    getVisibility: adminProcedure.query(() => getPirVisibility()),
    setVisibility: adminProcedure
      .input(z.object({ visibility: z.enum(["board", "access"]) }))
      .mutation(async ({ input }) => {
        await setConfigValue(PIR_VISIBILITY_KEY, input.visibility);
        return { success: true };
      }),

    /** En spelares PIR med placering bland alla med betyg i samma roll (spelarprofilen). */
    player: moduleProcedure("players", "stats")
      .input(z.object({ id: z.string().min(1).max(64) }))
      .query(async ({ input, ctx }) => {
        if (!(await canSeePir(ctx.session))) return null;
        const all = await getPirRatings();
        const me = all.find((r) => r.playerKey === input.id);
        if (!me) return null;
        const rank = (key: "outfieldRating" | "goalkeeperRating") => {
          const mine = me[key];
          if (mine == null) return null;
          const rated = all.filter((r) => r[key] != null);
          return { rank: rated.filter((r) => (r[key] as number) > mine).length + 1, of: rated.length };
        };
        return { ...me, outfieldRank: rank("outfieldRating"), goalkeeperRank: rank("goalkeeperRating") };
      }),

    /** Vikter och manuella justeringar (styrelsen). */
    /** Varför spelaren har sitt betyg: lagresultat, individuella bonusar, justering och utveckling. */
    /** Spelarens PIR per roll efter var och en av hans matcher (kurvan på profilen). */
    history: moduleProcedure("players", "stats")
      .input(z.object({ id: z.string().min(1).max(64) }))
      .query(async ({ input, ctx }) => ((await canSeePir(ctx.session)) ? getPirHistory(input.id) : null)),

    explain: adminProcedure
      .input(z.object({ id: z.string().min(1).max(64) }))
      .query(({ input }) => explainPir(input.id)),

    getConfig: adminProcedure.query(async () => {
      const cfg = await loadPirConfig();
      return { ...cfg, defaults: DEFAULT_PIR_WEIGHTS, thresholdDefaults: DEFAULT_PIR_THRESHOLDS, thresholdLimits: PIR_THRESHOLD_LIMITS };
    }),

    /** Gränserna (för Lineup, prediktion och Auto i webbläsaren) – bara siffror, öppet. */
    thresholds: publicProcedure.query(async () => (await loadPirConfig()).thresholds),

    /** Ändra gränserna (styrelsen). Tomt objekt = standard. */
    setThresholds: adminProcedure
      .input(z.object({
        minMatchesShow: z.number().int(), fullConfidence: z.number().int(), newcomerMatches: z.number().int(),
        backtestWarmup: z.number().int(), minMatchesForSuggestion: z.number().int(),
      }).partial())
      .mutation(async ({ input }) => {
        await setConfigValue(PIR_THRESHOLDS_KEY, JSON.stringify(sanitizeThresholds(input)));
        await loadPirConfig();
        pirConfigVersion++;
        analysisCache = null;
        return { success: true };
      }),

    setWeights: adminProcedure
      .input(z.object({
        goal: z.number().min(0).max(20),
        assist: z.number().min(0).max(20),
        goalkeeper: z.number().min(0).max(20),
        halfLifeDays: z.number().min(14).max(730),
      }))
      .mutation(async ({ input }) => {
        await setConfigValue(PIR_WEIGHTS_KEY, JSON.stringify(sanitizeWeights(input)));
        pirConfigVersion++;
        return { success: true };
      }),

    /** Manuell justering av en spelares PIR (0 tar bort justeringen). */
    setAdjustment: adminProcedure
      .input(z.object({ playerKey: z.string().min(1).max(200), value: z.number().int().min(-500).max(500) }))
      .mutation(async ({ input }) => {
        const { adjustments } = await loadPirConfig();
        if (input.value === 0) delete adjustments[input.playerKey];
        else adjustments[input.playerKey] = input.value;
        await setConfigValue(PIR_ADJUSTMENTS_KEY, JSON.stringify(adjustments));
        pirConfigVersion++;
        return { success: true };
      }),

    /** Vinstchansen för laget i Lineup (plats → spelar-id). Null utan tillräckligt underlag. */
    predictMatch: lineupOrModuleProcedure("stats", "cards", "players")
      .input(z.object({ teamAName: z.string().max(60), slots: z.record(z.string().max(40), z.string().min(1).max(64)).refine((s) => Object.keys(s).length <= 80) }))
      .query(async ({ input, ctx }) => ((await canSeePir(ctx.session)) ? predictLineup(input.slots, input.teamAName) : null)),

    /** Autodela jämna lag: byten mellan lagen som ger en jämnare prognos (server/teamBalance.ts). Procenten bara för dem som ser PIR. */
    balanceTeams: lineupProcedure
      .input(z.object({
        teamAName: z.string().max(60),
        slots: z.record(z.string().max(40), z.string().min(1).max(64)).refine((s) => Object.keys(s).length <= 80),
        locked: z.array(z.string().max(64)).max(80),
      }))
      .mutation(async ({ input, ctx }) => {
        // Alla som får ändra i Lineup kan använda knappen; procenten visas bara för dem som ser PIR
        const r = await balanceLineup(input.slots, input.teamAName, input.locked);
        if (!r || (await canSeePir(ctx.session))) return r;
        return { swaps: r.swaps, before: null, after: null };
      }),

    /** Sparad vinstchans och utfall per match (styrelsen). */
    predictions: adminProcedure.query(() => listMatchPredictions()),

    /** Träffsäkerhet bakåt i tiden, med förslag på vikter om withSuggestion. */
    analysis: adminProcedure
      .input(z.object({ withSuggestion: z.boolean().default(false) }).optional())
      .query(async ({ input }) => {
        const { weights, thresholds } = await loadPirConfig();
        const withSuggestion = input?.withSuggestion ?? false;
        const key = `${await refreshMatchCacheVersion()}:${JSON.stringify(weights)}:${JSON.stringify(thresholds)}:${withSuggestion}`;
        if (!analysisCache || analysisCache.key !== key) {
          analysisCache = { key, result: await analyzePir(await getAllMatchResults(), weights, withSuggestion) };
        }
        return analysisCache.result;
      }),
  }),

  // ─── Stats Visibility ────────────────────────────────────────────────────

  statsConfig: router({
    /** Get stats visibility settings */
    getVisibility: moduleProcedure("media", "cards", "stats", "players", "matches", "report").query(async () => {
      const raw = await getConfigValue("stats_visibility");
      const defaults = {
        overview: true,
        leaders: true,
        awards: true,
        players: true,
        teams: true,
        showPir: false,
        minMatchesForStats: 3,
      };
      if (!raw) return defaults;
      try {
        return { ...defaults, ...JSON.parse(raw) };
      } catch {
        return defaults;
      }
    }),

    /** Update stats visibility settings (requires admin password) */
    setVisibility: adminProcedure
      .input(
        z.object({
          password: z.string().optional(),
          overview: z.boolean().optional(),
          leaders: z.boolean().optional(),
          awards: z.boolean().optional(),
          players: z.boolean().optional(),
          teams: z.boolean().optional(),
          showPir: z.boolean().optional(),
          minMatchesForStats: z.number().optional(),
        })
      )
      .mutation(async ({ input }) => {
        const { password: _ignored, ...settings } = input;
        // Merge with existing
        const raw = await getConfigValue("stats_visibility");
        let current: Record<string, any> = {};
        if (raw) {
          try { current = JSON.parse(raw); } catch { /* ignore */ }
        }
        const merged = { ...current, ...settings };
        await setConfigValue("stats_visibility", JSON.stringify(merged));
        return { success: true };
      }),
  }),
});

export type AppRouter = typeof appRouter;

publicScoreState = (ctx) => appRouter.createCaller(ctx).lineup.scoreState();

/**
 * Live som ingen avslutade (server/liveMatch.ts avslutar 30 min efter sluttid
 * eller efter 90 min utan uppdatering): matchen sparas i matchhistoriken som
 * väntande och "ej avslutad", med uppställningen och livesiffrorna. Avslutas därifrån.
 */
/** Laget som Score Tracker använder (som för inloggade) – sparas per träning, se trainingLineups.ts */
setPlayingLineupSource(async () => {
  const lock = await getActiveLock().catch(() => null);
  const { doc } = await getLineupSnapshot();
  let state = lock ? lock.doc : doc;
  // Lineup står på en extern match längre fram: dagens internmatch gäller
  if (!lock && state.setup?.mode === "external") {
    const lag = await lagetEvent().catch(() => null);
    if (!externalIsNext(state.setup, lag?.date)) state = await internalScoreState(state);
  }
  return state;
});

setLiveAutoEndHandler(async (s) => {
  if (s.goals.length === 0 && s.whiteScore === 0 && s.greenScore === 0) return null;
  const lock = await getActiveLock().catch(() => null);
  const { doc } = await getLineupSnapshot();
  const state = lock ? lock.doc : doc;
  const start = new Date(s.matchStartTime ?? s.startedAt);
  const { enrichMatchTime } = await import("./recentEvents");
  const timing = await enrichMatchTime({
    name: matchName(start, s.whiteScore, s.greenScore), teamWhiteScore: s.whiteScore, teamGreenScore: s.greenScore,
    matchStartTime: start, matchEndTime: new Date(s.updatedAt), location: null, plannedMinutes: null,
  });
  const id = await saveMatch({
    reviewStatus: "pending", reviewedAt: null,
    name: timing.name,
    teamWhiteScore: s.whiteScore, teamGreenScore: s.greenScore,
    goalHistory: s.goals as never,
    matchStartTime: timing.matchStartTime,
    location: timing.location,
    plannedMinutes: timing.plannedMinutes,
    opponentId: state.setup?.mode === "external" ? state.setup.opponentId ?? null : null,
    matchEndTime: timing.matchEndTime,
    // Laget från Lineup, annars det som sparades under träningen
    lineup: (hasTeam(state) ? state : (await trainingAt(timing.matchStartTime).catch(() => null))?.team ?? state) as never,
  });
  await saveMatchPrediction(id);
  await setMatchReport(id, { live: { viewers: s.uniqueViewers, hearts: s.hearts, unfinished: true } } as never);
  await unlockLineup().catch(() => undefined);
  return id;
});
