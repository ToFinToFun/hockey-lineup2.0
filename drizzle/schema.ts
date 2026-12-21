import { int, json, mysqlEnum, mysqlTable, text, mediumtext, timestamp, varchar, boolean, bigint, index, uniqueIndex, double } from "drizzle-orm/mysql-core";

// ─── Lineup State ────────────────────────────────────────────────────────────
// Single-row table holding the current lineup state (replaces Firebase /lineup node)

export const lineupState = mysqlTable("lineup_state", {
  id: int("id").autoincrement().primaryKey(),
  /** Plats → spelar-ID. Spelardata (namn, nummer …) finns bara i `players`. */
  slots: json("slots").$type<Record<string, string>>(),
  /** Spelar-ID → anmälan till dagens match ("registered" | "declined"). */
  attendance: json("attendance").$type<Record<string, "registered" | "declined" | `local:${string}`>>(),
  /** Team A display name */
  teamAName: varchar("teamAName", { length: 100 }).notNull().default("VITA"),
  /** Team B display name */
  teamBName: varchar("teamBName", { length: 100 }).notNull().default("GRÖNA"),
  /** Team A formation config (goalkeepers, defensePairs, forwardLines) */
  teamAConfig: json("teamAConfig").$type<{ goalkeepers: number; defensePairs: number; forwardLines: number }>(),
  /** Team B formation config */
  teamBConfig: json("teamBConfig").$type<{ goalkeepers: number; defensePairs: number; forwardLines: number }>(),
  /** IDs of intentionally deleted players (prevents re-merge) */
  /** Monotonically increasing version number for optimistic concurrency */
  version: bigint("version", { mode: "number" }).notNull().default(0),
  /** Matchtyp: intern eller mot motståndare (shared/matchSetup.ts). Null = intern. */
  matchSetup: json("matchSetup"),
  /** Senast en spelare placerades/flyttades/togs ur laget eller lades till i truppen (visas som "Ändrad …") */
  lineupChangedAt: timestamp("lineupChangedAt"),
  /** Vem som gjorde ändringen */
  lineupChangedBy: varchar("lineupChangedBy", { length: 120 }),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type LineupState = typeof lineupState.$inferSelect;
export type InsertLineupState = typeof lineupState.$inferInsert;

// ─── Lineup Operations (Change Log) ─────────────────────────────────────────
// Each mutation is recorded as an operation for SSE-based real-time sync

// ─── Saved Lineups ──────────────────────────────────────────────────────────
// Named lineup snapshots that users can save, load, share, and favorite

export const savedLineups = mysqlTable("saved_lineups", {
  id: int("id").autoincrement().primaryKey(),
  /** Short unique ID for sharing URLs (replaces Firebase push-key) */
  shareId: varchar("shareId", { length: 20 }).notNull().unique(),
  /** User-given name, e.g. "Hemmaplan 5-3-2" */
  name: varchar("name", { length: 200 }).notNull(),
  /** Team A display name at time of save */
  teamAName: varchar("teamAName", { length: 100 }).notNull(),
  /** Team B display name at time of save */
  teamBName: varchar("teamBName", { length: 100 }).notNull(),
  /** JSON object mapping slotId → Player */
  lineup: json("lineup").notNull().$type<Record<string, any>>(),
  /** Whether this lineup is marked as a favorite */
  favorite: boolean("favorite").notNull().default(false),
  /** Unix timestamp in ms when saved (for display) */
  savedAt: bigint("savedAt", { mode: "number" }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  /** Delningslänkar går ut (48 h). Sparade uppställningar har inget utgångsdatum. */
  expiresAt: timestamp("expiresAt"),
});

export type SavedLineup = typeof savedLineups.$inferSelect;
export type InsertSavedLineup = typeof savedLineups.$inferInsert;

// ─── App Config (from match results site) ──────────────────────────────────
// Key-value config store for season/playoff dates etc.

export const appConfig = mysqlTable("app_config", {
  id: int("id").autoincrement().primaryKey(),
  key: varchar("key", { length: 100 }).notNull().unique(),
  value: text("value").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type AppConfig = typeof appConfig.$inferSelect;
export type InsertAppConfig = typeof appConfig.$inferInsert;

// ─── Match Results (from match results site) ───────────────────────────────
// Stores match scores, goal history, and lineup snapshots per match

export const matchResults = mysqlTable("match_results", {
  id: int("id").autoincrement().primaryKey(),
  /** Match name/title, e.g. "26-03-19 Torsdag 22:00 2-5" */
  name: varchar("name", { length: 255 }).notNull(),
  /** Team white (VITA) final score */
  teamWhiteScore: int("teamWhiteScore").notNull(),
  /** Team green (GRÖNA) final score */
  teamGreenScore: int("teamGreenScore").notNull(),
  /** JSON array of goal events: [{team, scorer, assist?, other?, sponsor?, timestamp}] */
  /** When the match started */
  matchStartTime: timestamp("matchStartTime"),
  /** When the match ended */
  matchEndTime: timestamp("matchEndTime").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  /** Last edit timestamp (null if never edited) */
  editedAt: timestamp("editedAt"),
  /**
   * Granskning: matcher sparade utan inloggning är "pending" tills styrelsen
   * godkänner ("approved") eller avvisar ("rejected"). Bara godkända räknas i statistiken.
   */
  /** Utsatt matchlängd i minuter (träningens längd på laget.se, eller satt i efterhand) – används för speltid */
  plannedMinutes: int("plannedMinutes"),
  /** Match mot ett annat lag (opponents.id); null = internmatch */
  opponentId: int("opponentId"),
  /** Plats från träningen på laget.se när matchen sparades, t.ex. "Coop Arena C-Hallen" */
  location: varchar("location", { length: 120 }),
  reviewStatus: mysqlEnum("reviewStatus", ["pending", "approved", "rejected"]).default("approved").notNull(),
  reviewedAt: timestamp("reviewedAt"),
  /**
   * Val i matchrapporten: Stars of the Game (1:a–3:e, spelar-ID eller namn) och
   * matchens sponsor ("presenteras av"). Null = räknas fram automatiskt.
   */
  report: json("report").$type<{ stars?: string[]; sponsor?: string | null; showStats?: boolean[]; title?: string | null }>(),
}, (t) => [
  index("match_results_review_idx").on(t.reviewStatus),
  index("match_results_end_idx").on(t.matchEndTime),
]);

export type MatchRow = typeof matchResults.$inferSelect;
export type InsertMatchResult = typeof matchResults.$inferInsert;

// ─── Spelarregister ──────────────────────────────────────────────────────────
// En rad per person. Fast ID som aldrig ändras – namn, nummer, position och lag
// kan ändras utan att historiken tappas. Uppställningen innehåller kopior av
// spelarna; registret är källan för spelardata och hålls i synk av servern.

export const players = mysqlTable("players", {
  /** Fast ID (samma som i uppställningen och matchernas uppställningar). */
  id: varchar("id", { length: 64 }).primaryKey(),
  name: varchar("name", { length: 120 }).notNull(),
  number: varchar("number", { length: 10 }).default("").notNull(),
  /** MV, B, F, C, IB */
  position: varchar("position", { length: 4 }).default("F").notNull(),
  /** white | green | null */
  teamColor: varchar("teamColor", { length: 10 }),
  /** C | A | null */
  captainRole: varchar("captainRole", { length: 2 }),
  /** Alternativ position (hybridspelare): MV, B, C eller F */
  altPosition: varchar("altPosition", { length: 4 }),
  /** Finns i klubbens medlemsregister. Spelare som inte gör det flaggas men finns kvar. */
  isMember: boolean("isMember").default(true).notNull(),
  /** Aktiv = ingår i truppen i Lineup. Inaktiva finns kvar för historiken. */
  active: boolean("active").default(true).notNull(),
  /** Namnet som det står i laget.se (om det skiljer sig), för anmälningsmatchning. */
  lagetName: varchar("lagetName", { length: 150 }),
  /** ID i ett externt medlemsregister (förberett för framtida synk). */
  externalId: varchar("externalId", { length: 64 }),
  notes: text("notes"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PlayerRow = typeof players.$inferSelect;
export type InsertPlayerRow = typeof players.$inferInsert;

// ─── Matchdeltagare och mål ──────────────────────────────────────────────────
// En rad per spelare som stod i uppställningen i en match, och en rad per mål.
// Allt pekar på spelarens fasta ID – namn och nummer hämtas från `players`.

export const matchPlayers = mysqlTable("match_players", {
  id: int("id").autoincrement().primaryKey(),
  matchId: int("matchId").notNull(),
  playerId: varchar("playerId", { length: 64 }).notNull(),
  team: mysqlEnum("team", ["white", "green"]).notNull(),
  /** Platsen i uppställningen, t.ex. "team-a-fwd-1-c". */
  slot: varchar("slot", { length: 40 }).notNull(),
  /** MV, B, C eller F (härlett från platsen). */
  position: varchar("position", { length: 4 }).notNull(),
}, (t) => [
  index("match_players_match_idx").on(t.matchId),
  index("match_players_player_idx").on(t.playerId),
]);

/**
 * Vinstchansen före matchen (server/matchModel.ts), en rad per internmatch. Egen tabell – bara
 * styrelsen ser den, och matchraderna läses av fler. Skrivs inte över, utom det
 * som räknats ut i efterhand (backfilled) när modellen ändras.
 */
export const matchPredictions = mysqlTable("match_predictions", {
  matchId: int("matchId").primaryKey(),
  /** Vitas vinstchans, 0–1 (Gröna = resten) */
  whiteWin: double("whiteWin").notNull(),
  /** Andel spelare med tillräckligt med matcher, 0–1 */
  coverage: double("coverage").notNull(),
  /** Väntade mål (null för modell 1) */
  whiteGoals: double("whiteGoals"),
  greenGoals: double("greenGoals"),
  /** MODEL_VERSION i server/matchModel.ts */
  model: int("model").default(1).notNull(),
  /** true = uträknad i efterhand, bara med matcher som spelats före */
  backfilled: boolean("backfilled").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export const matchGoals = mysqlTable("match_goals", {
  id: int("id").autoincrement().primaryKey(),
  matchId: int("matchId").notNull(),
  /** Ordning i matchen (0 = senaste målet, samma ordning som Score Tracker visar). */
  seq: int("seq").notNull(),
  team: mysqlEnum("team", ["white", "green"]).notNull(),
  scorerId: varchar("scorerId", { length: 64 }),
  assistId: varchar("assistId", { length: 64 }),
  /** Fritext för gästspelare som inte finns i registret. */
  scorerName: varchar("scorerName", { length: 120 }),
  assistName: varchar("assistName", { length: 120 }),
  /** Måltyp, t.ex. "Straff", "Självmål". */
  goalType: varchar("goalType", { length: 60 }),
  sponsor: varchar("sponsor", { length: 120 }),
  /** Klockslag när målet registrerades (HH:MM:SS). */
  time: varchar("time", { length: 20 }).notNull().default(""),
}, (t) => [
  index("match_goals_match_idx").on(t.matchId),
  index("match_goals_scorer_idx").on(t.scorerId),
  index("match_goals_assist_idx").on(t.assistId),
]);

/**
 * Matchen som resten av appen läser den: uppställning och mål sammanställda
 * från `match_players`/`match_goals` med spelarnas nuvarande namn från
 * `players` (se server/matchStore.ts).
 */
export type MatchResult = MatchRow & {
  lineup: {
    teamAName: string;
    teamBName: string;
    lineup: Record<string, { id: string; name: string; number: string; position: string }>;
  } | null;
  /** Senaste målet FÖRST (index 0). Tidsordning: shared/goalOrder.ts */
  goalHistory: Array<{
    team: "white" | "green";
    scorer?: string;
    scorerId?: string;
    assist?: string;
    assistId?: string;
    other?: string;
    sponsor?: string;
    timestamp: string;
  }> | null;
};

// ─── Sponsorer ───────────────────────────────────────────────────────────────
// Styrelsen lägger till sponsorer med namn och (valfritt) logga. Loggan sparas
// som PNG (data-URL) i databasen så att den följer med i backupen.

export const sponsors = mysqlTable("sponsors", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 120 }).notNull().unique(),
  /** PNG som data-URL, redan beskuren och skalad. Null = bara text. */
  logo: mediumtext("logo"),
  /** Inaktiva visas inte och väljs inte, men finns kvar i statistiken. */
  active: boolean("active").default(true).notNull(),
  sortOrder: int("sortOrder").default(0).notNull(),
  /** Kort annonstext i Stålbladet (Media i tidningsstil), t.ex. "Vi får regionen att röra sig." */
  slogan: varchar("slogan", { length: 120 }),
  /** Sponsorns id på sajten (stalstadens.se) när sponsorerna synkas därifrån. Null = bara i appen. */
  siteId: int("siteId").unique(),
  /** Vilken version av sajtens logga som hämtats (byts när loggan ändras där) */
  logoVersion: varchar("logoVersion", { length: 32 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SponsorRow = typeof sponsors.$inferSelect;

/**
 * En rad per nyhet ("Dagens lag") som skapats med en matchsponsor.
 * Målsponsorer räknas direkt från match_goals.
 */
export const sponsorNews = mysqlTable("sponsor_news", {
  id: int("id").autoincrement().primaryKey(),
  sponsorId: int("sponsorId").notNull(),
  /** "lineup" = nyhet med laguppställning, "media" = video i Media */
  kind: varchar("kind", { length: 16 }).default("lineup").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => [
  index("sponsor_news_sponsor_idx").on(t.sponsorId),
  index("sponsor_news_created_idx").on(t.createdAt),
]);

// ─── Spelarbilder ────────────────────────────────────────────────────────────
// Liten profilbild per spelare (kvadratisk JPEG, redan förminskad i webbläsaren).
// Egen tabell så att spelarlistan aldrig laddar bilderna; de hämtas bara när
// spelarkortet öppnas (GET /api/players/:id/photo).

export const playerPhotos = mysqlTable("player_photos", {
  playerId: varchar("playerId", { length: 64 }).primaryKey(),
  /** JPEG som base64 (utan data:-prefix). */
  image: mediumtext("image").notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// ─── Hockeykort ──────────────────────────────────────────────────────────────
// Max ett sparat kort per spelare: originalfotot (utan ram) och valen, så att
// kortet kan byggas om med ny statistik eller annan stil.

export const playerCards = mysqlTable("player_cards", {
  playerId: varchar("playerId", { length: 64 }).primaryKey(),
  /** Originalfotot som JPEG (base64, utan data:-prefix), förminskat till max ~1200 px. */
  source: mediumtext("source").notNull(),
  /** Stil, beskärning, bildjusteringar, texter och statistikval. */
  settings: json("settings").$type<Record<string, unknown>>().notNull(),
  /** Friläggningsmask (gråskala-PNG, base64): vitt = spelaren, svart = bakgrund. Null = ingen friläggning. */
  mask: mediumtext("mask"),
  /** Kortet används som profilbild och ritas om automatiskt när statistiken ändras */
  liveProfile: boolean("liveProfile").default(false).notNull(),
  /** Fingeravtryck av det senast ritade profilkortet – oförändrat = inget att göra */
  renderedHash: varchar("renderedHash", { length: 64 }),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// ─── Media (egna Instagram-inlägg) ───────────────────────────────────────────
// Sparade utkast: mall, val och bildtext – så att de kan öppnas och ändras igen.

export const mediaPosts = mysqlTable("media_posts", {
  id: int("id").autoincrement().primaryKey(),
  /** "lineup" (ett lags uppställning) eller "text" (rubrik, text, egen bild) */
  type: varchar("type", { length: 20 }).notNull(),
  /** Namn i listan över sparade inlägg */
  title: varchar("title", { length: 120 }).notNull(),
  settings: json("settings").$type<Record<string, unknown>>().notNull(),
  caption: text("caption"),
  /** Egen bakgrundsbild (JPEG, base64) – valfri */
  photo: mediumtext("photo"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** Kampanjinläggens bilder (deltagarna), i ordning – en rad per bild */
export const mediaPostPhotos = mysqlTable("media_post_photos", {
  postId: int("postId").notNull(),
  idx: int("idx").notNull(),
  /** JPEG, base64 */
  image: mediumtext("image").notNull(),
}, (t) => [uniqueIndex("media_post_photos_post_idx").on(t.postId, t.idx)]);

/**
 * Kampanjteman (t.ex. Movember): logga, bakgrund, färg och standardtexter.
 * Gäller alla inlägg med temat. builtin = temat har en inbyggd logga (används
 * när ingen egen logga är uppladdad).
 */
export const mediaThemes = mysqlTable("media_themes", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 60 }).notNull(),
  builtin: varchar("builtin", { length: 20 }),
  accent: varchar("accent", { length: 9 }).notNull().default("#2e9e44"),
  title: varchar("title", { length: 80 }).notNull().default(""),
  subtitle: varchar("subtitle", { length: 120 }).notNull().default(""),
  slogan: varchar("slogan", { length: 80 }).notNull().default(""),
  /** Hashtags som läggs till i bildtexten, t.ex. "#movember" */
  tags: varchar("tags", { length: 200 }).notNull().default(""),
  /** Bakgrund ur Medias lista (när ingen egen bild finns) */
  background: varchar("background", { length: 20 }).notNull().default("arena"),
  /** Mörkning av bakgrunden, 0–100 */
  dim: int("dim").notNull().default(55),
  /** Egen logga (PNG eller JPEG, base64) */
  logo: mediumtext("logo"),
  /** Egen bakgrundsbild (JPEG, base64) */
  photo: mediumtext("photo"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * Bidrag till en kampanj (Mustaschkampen): en bild per rad, uppladdad av
 * medlemmen själv i modulen. Raderas automatiskt efter tre månader.
 */
export const campaignEntries = mysqlTable("campaign_entries", {
  id: int("id").autoincrement().primaryKey(),
  themeId: int("themeId").notNull(),
  /** Spelaren i appen (valde sig själv i truppen) – annars bara namnet */
  playerId: varchar("playerId", { length: 64 }),
  name: varchar("name", { length: 60 }).notNull(),
  number: varchar("number", { length: 3 }),
  /** JPEG, base64 – nedskalad och utan metadata (t.ex. plats) */
  image: mediumtext("image").notNull(),
  width: int("width").notNull(),
  height: int("height").notNull(),
  /** Enhetens hemliga nyckel (hash) – så att man ser och kan ta bort sina egna bidrag */
  device: varchar("device", { length: 64 }).notNull(),
  /** Avsändarens IP (hash) – spärr mot massuppladdning */
  ipHash: varchar("ipHash", { length: 64 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => [index("campaign_entries_theme").on(t.themeId, t.createdAt), index("campaign_entries_device").on(t.device)]);

// ─── Klubbens loggor (uppladdade – går före klubbprofilens filer) ─────────────

export const clubAssets = mysqlTable("club_assets", {
  /** "club", "white", "green" eller "crest" */
  key: varchar("key", { length: 20 }).primaryKey(),
  /** Bilden som base64 (PNG eller JPEG) */
  image: mediumtext("image").notNull(),
  mime: varchar("mime", { length: 30 }).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

// ─── Motståndare (matcher mot andra lag – steg 3 i docs/PLAN-lag-och-motstandare.md) ─

export const opponents = mysqlTable("opponents", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 80 }).notNull(),
  /** Kortnamn, t.ex. "KHC" */
  shortName: varchar("shortName", { length: 10 }),
  /** Lagfärg (#rrggbb) för bilder och Score Tracker */
  color: varchar("color", { length: 7 }).notNull().default("#ef4444"),
  /** Logga (PNG/JPEG base64) – valfri */
  logo: mediumtext("logo"),
  logoMime: varchar("logoMime", { length: 30 }),
  archived: boolean("archived").notNull().default(false),
  /** Lagets egen uppställning (plats → opponent_players.id) – fylls i via länken eller i Lineup */
  lineup: json("lineup").$type<Record<string, number>>(),
  /** Laget som lista utan platser (opponent_players.id) – null = platser */
  lineupList: json("lineupList").$type<number[] | null>(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const opponentPlayers = mysqlTable("opponent_players", {
  id: int("id").autoincrement().primaryKey(),
  opponentId: int("opponentId").notNull(),
  name: varchar("name", { length: 80 }).notNull(),
  number: varchar("number", { length: 4 }),
  /** MV, B, C, F (samma koder som vårt register) */
  position: varchar("position", { length: 4 }),
  active: boolean("active").notNull().default(true),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => [index("opponent_players_opponent_idx").on(t.opponentId)]);

// ─── Aktiviteter och anmälan ─────────────────────────────────────────────────
// Ersätter på sikt laget.se:s kalender och anmälan. Tider sparas i UTC; datum och
// klockslag visas i svensk tid. Återkommande aktiviteter delar seriesId.

export const activities = mysqlTable(
  "activities",
  {
    id: int("id").autoincrement().primaryKey(),
    /** Samma id för alla tillfällen i en serie (återkommande). Null = enstaka. */
    seriesId: varchar("seriesId", { length: 36 }),
    /** training | match | meeting | other */
    type: varchar("type", { length: 16 }).notNull(),
    title: varchar("title", { length: 120 }).notNull(),
    startsAt: timestamp("startsAt").notNull(),
    endsAt: timestamp("endsAt"),
    location: varchar("location", { length: 120 }).default("").notNull(),
    description: text("description"),
    /** Vilka som kallas: all (alla medlemmar) | board (styrelsen) | none (bara valda) */
    invite: varchar("invite", { length: 16 }).default("all").notNull(),
    /** Valda spelare som kallas utöver (eller i stället för) gruppen – även icke-medlemmar */
    invitedPlayerIds: json("invitedPlayerIds").$type<string[]>(),
    /** Extra avgift som visas tydligt i kallelsen, t.ex. 50 kr för försäsongen via Swish */
    feeEnabled: boolean("feeEnabled").default(false).notNull(),
    feeAmount: int("feeAmount"),
    feeReason: varchar("feeReason", { length: 120 }).default("").notNull(),
    feeSwish: varchar("feeSwish", { length: 40 }).default("").notNull(),
    /** Kallelse via mejl när anmälan öppnar (av som standard – laget.se kan sköta kallelsen) */
    notifyEmail: boolean("notifyEmail").default(false).notNull(),
    /** Påminnelse till kallade som inte svarat, X timmar innan anmälan stänger (null = ingen) */
    reminderHours: int("reminderHours"),
    notifiedAt: timestamp("notifiedAt"),
    remindedAt: timestamp("remindedAt"),
    /** Mejl om att aktiviteten ställts in (till de anmälda) */
    cancelNotifiedAt: timestamp("cancelNotifiedAt"),
    /** Max antal som kan anmäla sig (null = obegränsat) */
    maxParticipants: int("maxParticipants"),
    /** Reservlista när det är fullt (annars stoppas anmälan) */
    waitlist: boolean("waitlist").default(false).notNull(),
    /** Anmälan öppnar X dagar före start (null = direkt) */
    opensDaysBefore: int("opensDaysBefore"),
    /** Anmälan stänger X timmar före start (null = vid start). Avanmälan går alltid. */
    closesHoursBefore: int("closesHoursBefore"),
    cancelled: boolean("cancelled").default(false).notNull(),
    cancelledNote: varchar("cancelledNote", { length: 200 }).default("").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [index("activities_starts_idx").on(t.startsAt), index("activities_series_idx").on(t.seriesId)],
);

export type ActivityRow = typeof activities.$inferSelect;

export const activityAttendance = mysqlTable(
  "activity_attendance",
  {
    id: int("id").autoincrement().primaryKey(),
    activityId: int("activityId").notNull(),
    playerId: varchar("playerId", { length: 64 }).notNull(),
    /** yes = kommer, no = kommer inte, reserve = på reservlistan */
    status: varchar("status", { length: 10 }).notNull(),
    /** self = medlemmen själv, admin = lagd av den som administrerar */
    source: varchar("source", { length: 10 }).default("admin").notNull(),
    comment: varchar("comment", { length: 200 }).default("").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  (t) => [uniqueIndex("activity_attendance_uniq").on(t.activityId, t.playerId)],
);

// ─── Medlemsinloggning ───────────────────────────────────────────────────────
// En rad per inloggad enhet. Medlemmen loggar in med e-post via sajten; appen får bara
// medlemmens id (samma som players.externalId för kopplade spelare).

export const memberSessions = mysqlTable(
  "member_sessions",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    memberId: int("memberId").notNull(),
    /** T.ex. "iPhone · Safari" – så att medlemmen känner igen sina enheter */
    device: varchar("device", { length: 120 }).default("").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    lastSeenAt: timestamp("lastSeenAt").defaultNow().notNull(),
    revokedAt: timestamp("revokedAt"),
  },
  (t) => [index("member_sessions_member_idx").on(t.memberId)],
);

// ─── Meddelanden och chatt per aktivitet ─────────────────────────────────────


/** Meddelanden från styrelsen. Mottagarna sparas som de var när meddelandet skickades. */
export const memberMessages = mysqlTable(
  "member_messages",
  {
    id: int("id").autoincrement().primaryKey(),
    title: varchar("title", { length: 160 }).notNull(),
    body: text("body").notNull(),
    /** Beskrivning av mottagarna, t.ex. "Alla medlemmar" eller "Anmälda: Träning tis 20 okt" */
    audienceLabel: varchar("audienceLabel", { length: 200 }).notNull(),
    activityId: int("activityId"),
    /** Till alla medlemmar (även de som inte loggat in i appen än) */
    toAll: boolean("toAll").default(false).notNull(),
    recipientMemberIds: json("recipientMemberIds").$type<number[]>().notNull(),
    emailed: int("emailed").default(0).notNull(),
    /** Antal medlemmar som fick push */
    pushed: int("pushed").default(0).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [index("member_messages_created_idx").on(t.createdAt)],
);

export const memberMessageReads = mysqlTable(
  "member_message_reads",
  {
    messageId: int("messageId").notNull(),
    memberId: int("memberId").notNull(),
    readAt: timestamp("readAt").defaultNow().notNull(),
  },
  (t) => [uniqueIndex("member_message_reads_uniq").on(t.messageId, t.memberId)],
);

/** Chatt per aktivitet: öppen från att anmälan öppnar till 12 h efter slut, raderas sedan. */
export const activityChat = mysqlTable(
  "activity_chat",
  {
    id: int("id").autoincrement().primaryKey(),
    activityId: int("activityId").notNull(),
    /** Spelaren som skrev, eller null = styrelsen */
    playerId: varchar("playerId", { length: 64 }),
    text: varchar("text", { length: 1000 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  (t) => [index("activity_chat_activity_idx").on(t.activityId, t.id)],
);

export const activityChatState = mysqlTable(
  "activity_chat_state",
  {
    activityId: int("activityId").notNull(),
    memberId: int("memberId").notNull(),
    muted: boolean("muted").default(false).notNull(),
    lastReadId: int("lastReadId").default(0).notNull(),
    /** Senaste push-notisen om chatten (högst en per kvart medan det finns olästa) */
    notifiedAt: timestamp("notifiedAt"),
  },
  (t) => [uniqueIndex("activity_chat_state_uniq").on(t.activityId, t.memberId)],
);

/** Behörigheter i appen per medlem (sajtens medlems-id). Admin = allt. */
export const memberGrants = mysqlTable("member_grants", {
  memberId: int("memberId").primaryKey(),
  admin: boolean("admin").default(false).notNull(),
  modules: json("modules").$type<string[]>().notNull(),
  grantedBy: varchar("grantedBy", { length: 120 }).default("").notNull(),
  grantedAt: timestamp("grantedAt").defaultNow().notNull(),
  lastUsedAt: timestamp("lastUsedAt"),
});
export type MemberGrantRow = typeof memberGrants.$inferSelect;

/** Push-notiser: en prenumeration per enhet (kopplad till medlemmens inloggning på enheten). */
export const pushSubscriptions = mysqlTable(
  "push_subscriptions",
  {
    id: int("id").autoincrement().primaryKey(),
    memberId: int("memberId").notNull(),
    /** member_sessions.id – loggas enheten ut tas prenumerationen bort */
    sessionId: varchar("sessionId", { length: 64 }).notNull(),
    endpoint: varchar("endpoint", { length: 700 }).notNull(),
    p256dh: varchar("p256dh", { length: 200 }).notNull(),
    auth: varchar("auth", { length: 100 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    lastOkAt: timestamp("lastOkAt"),
  },
  (t) => [uniqueIndex("push_endpoint_uniq").on(t.endpoint), index("push_member_idx").on(t.memberId)],
);

/** Kalenderprenumeration: hemlig länk per medlem (kalenderappar kan inte logga in). */
export const memberCalendars = mysqlTable("member_calendars", {
  memberId: int("memberId").primaryKey(),
  token: varchar("token", { length: 64 }).notNull().unique(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  lastFetchedAt: timestamp("lastFetchedAt"),
});

// ─── Omröstningar och intresseanmälningar ─────────────────────────────────────
// Öppna för alla (utan inloggning). En röst per telefon (hemlig nyckel); är man
// inloggad sparas också vem man är, så att det följer med när alla loggar in.

export type PollOption = { id: number; text: string };

export const polls = mysqlTable("polls", {
  id: int("id").autoincrement().primaryKey(),
  /** "poll" = omröstning, "interest" = intresseanmälan */
  kind: varchar("kind", { length: 12 }).notNull(),
  title: varchar("title", { length: 120 }).notNull(),
  description: text("description"),
  /** Svarsalternativen med fasta id:n (rösterna pekar på id:t) */
  options: json("options").$type<PollOption[]>().notNull(),
  multi: boolean("multi").default(false).notNull(),
  /** Stänger automatiskt (valfritt) */
  closesAt: timestamp("closesAt"),
  /** Stängd för hand */
  closed: boolean("closed").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export const pollVotes = mysqlTable("poll_votes", {
  id: int("id").autoincrement().primaryKey(),
  pollId: int("pollId").notNull(),
  /** Telefonens hemliga nyckel (hash) */
  device: varchar("device", { length: 64 }).notNull(),
  /** Inloggad medlem och dess spelare (annars tomt) */
  memberId: int("memberId"),
  playerId: varchar("playerId", { length: 64 }),
  /** Valda alternativ (id:n) */
  choices: json("choices").$type<number[]>().notNull(),
  /** Avsändarens IP (hash) – spärr mot massröstning */
  ipHash: varchar("ipHash", { length: 64 }).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (t) => [uniqueIndex("poll_votes_device").on(t.pollId, t.device), index("poll_votes_member").on(t.pollId, t.memberId)]);

// ─── Lag per träning ─────────────────────────────────────────────────────────
// Uppställningen som gällde vid varje träning (sparas av servern under träningen).
// Används när en match sparas utan lag från telefonen och när en match läggs in i efterhand.

export const trainingLineups = mysqlTable("training_lineups", {
  id: int("id").autoincrement().primaryKey(),
  /** Träningens dag och starttid (lokal tid), "YYYY-MM-DD" och "HH:MM" */
  eventDate: varchar("eventDate", { length: 10 }).notNull(),
  eventTime: varchar("eventTime", { length: 5 }).notNull(),
  endTime: varchar("endTime", { length: 5 }),
  location: varchar("location", { length: 120 }),
  /** Laget (lagnamn, formation, plats → spelare, matchtyp) – utan resten av truppen */
  lineup: json("lineup").$type<Record<string, unknown>>().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (t) => [uniqueIndex("training_lineups_event").on(t.eventDate, t.eventTime)]);

export type TrainingLineupRow = typeof trainingLineups.$inferSelect;

// ─── Claudes ändringar ───────────────────────────────────────────────────────
// Varje ändrande anrop som görs med Claudes API-nyckel (CLAUDE_API_KEY), se server/claudeApi.ts.

export const claudeLog = mysqlTable("claude_log", {
  id: int("id").autoincrement().primaryKey(),
  method: varchar("method", { length: 10 }).notNull(),
  /** Adressen, för tRPC med procedurens namn (t.ex. /api/trpc/players.update) */
  path: varchar("path", { length: 255 }).notNull(),
  /** Det som skickades (förkortat) */
  body: text("body"),
  status: int("status").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (t) => [index("claude_log_created").on(t.createdAt)]);
