/**
 * Serverns del av live-synken för uppställningen.
 *
 * Lagring (lineup_state) innehåller bara:
 *   - slots:      plats → spelar-ID
 *   - attendance: spelar-ID → "registered" | "declined" (dagens match)
 *   - lagnamn och formation
 * All spelardata (namn, nummer, position, lag, C/A) finns bara i spelarregistret.
 * Truppen = aktiva spelare i registret som inte står på en plats.
 *
 * Klienterna får ett "dokument" med fullständiga spelare (se shared/lineupDoc)
 * och skickar små ändringar (patchar). Servern tillämpar dem en i taget,
 * skriver platser/anmälan till lineup_state och spelardata till registret,
 * och skickar patchen vidare till alla enheter.
 */
import { membershipManaged } from "./playerLink";
import { eq } from "drizzle-orm";
import { getDb, tableChecksum } from "./db";
import { lineupState, type PlayerRow } from "../drizzle/schema";
import { sseManager } from "./sse";
import { applyOps, emptyDoc, isValidSlot, type LineupDoc, type LineupOp, type Player } from "../shared/lineupDoc";
import { isOpponentPlayerId, normalizeSetup, type MatchSetup } from "../shared/matchSetup";
import { getOpponentPlayerMap } from "./opponents";
import { createPlayers, getRegistryMap, onRegistryChange, updatePlayers, type PlayerFields } from "./playersDb";

const STATE_ROW_ID = 1;
const RECENT_PATCH_LIMIT = 500;

interface Stored {
  /** Intern match eller mot motståndare */
  setup: MatchSetup;
  slots: Record<string, string>;
  // "local:<datum>" = kommer, satt bara i appen (spelaren finns inte på laget.se)
  attendance: Record<string, "registered" | "declined" | `local:${string}`>;
  teamAName: string;
  teamBName: string;
  teamAConfig: LineupDoc["teamAConfig"];
  teamBConfig: LineupDoc["teamBConfig"];
}

let stored: Stored | null = null;
let doc: LineupDoc | null = null;
let version = 0;
/** När en spelare senast placerades/flyttades/togs ur laget eller tillkom i truppen. */
let lineupChangedAt: Date | null = null;
/** Vem som gjorde den ändringen (medlemmens namn, "Styrelsen", länkens namn …). */
let lineupChangedBy: string | null = null;
const recentPatchIds: string[] = [];
let queue: Promise<unknown> = Promise.resolve();
let knownChecksum: string | null = null;
let lastExternalCheck = 0;
let watcher: ReturnType<typeof setInterval> | null = null;
const EXTERNAL_CHECK_MS = 5_000;

/** Kör uppgifter en i taget, i den ordning de kom in. */
function serialize<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

// ─── Från lagring + register till dokument ──────────────────────────────────

function toPlayer(row: PlayerRow, attendance: Stored["attendance"]): Player {
  const status = attendance[row.id];
  return {
    id: row.id,
    name: row.name,
    number: row.number,
    position: row.position as Player["position"],
    isMember: row.isMember,
    // Kopplad till sajtens medlemsregister: namn/nummer låsta och kan inte tas bort ur truppen
    ...(row.externalId && membershipManaged() ? { registerLinked: true } : {}),
    // Namnet på laget.se när det skiljer sig – anmälningarna matchas även mot det (läses bara)
    ...(row.lagetName ? { lagetName: row.lagetName } : {}),
    ...(row.teamColor ? { teamColor: row.teamColor as Player["teamColor"] } : {}),
    ...(row.captainRole ? { captainRole: row.captainRole as Player["captainRole"] } : {}),
    ...(status === "registered" ? { isRegistered: true } : {}),
    ...(status?.startsWith("local:") ? { isRegistered: true, registeredLocal: status.slice(6) } : {}),
    ...(status === "declined" ? { isDeclined: true } : {}),
  } as Player;
}

function hydrate(s: Stored, registry: Map<string, PlayerRow>, opponentPlayers: Map<string, Player> = new Map()): LineupDoc {
  const d: LineupDoc = { ...emptyDoc(), teamAName: s.teamAName, teamBName: s.teamBName, teamAConfig: s.teamAConfig, teamBConfig: s.teamBConfig, setup: s.setup };
  const placed = new Set<string>();
  for (const [slot, id] of Object.entries(s.slots)) {
    if (placed.has(id) || !isValidSlot(d, slot)) continue;
    // Motståndarens spelare (bara i matcher mot motståndare)
    if (isOpponentPlayerId(id)) {
      const opp = opponentPlayers.get(id);
      if (opp && s.setup.mode === "external") { d.lineup[slot] = opp; placed.add(id); }
      continue;
    }
    const row = registry.get(id);
    if (!row) continue;
    d.lineup[slot] = toPlayer(row, s.attendance);
    placed.add(id);
  }
  d.players = [...registry.values()]
    .filter((r) => r.active && !placed.has(r.id))
    .sort((a, b) => a.name.localeCompare(b.name, "sv"))
    .map((r) => toPlayer(r, s.attendance));
  return d;
}

function dehydrate(d: LineupDoc): Stored {
  const attendance: Stored["attendance"] = {};
  const slots: Record<string, string> = {};
  for (const [slot, p] of Object.entries(d.lineup)) slots[slot] = p.id;
  for (const p of [...d.players, ...Object.values(d.lineup)]) {
    if (p.isRegistered) attendance[p.id] = p.registeredLocal !== undefined ? `local:${p.registeredLocal}` : "registered";
    else if (p.isDeclined) attendance[p.id] = "declined";
  }
  return { setup: normalizeSetup(d.setup), slots, attendance, teamAName: d.teamAName, teamBName: d.teamBName, teamAConfig: d.teamAConfig, teamBConfig: d.teamBConfig };
}

async function readStored(): Promise<{ stored: Stored; version: number; changedAt: Date | null; changedBy: string | null }> {
  const db = await getDb();
  const row = db ? (await db.select().from(lineupState).where(eq(lineupState.id, STATE_ROW_ID)).limit(1))[0] : undefined;
  const base = emptyDoc();
  return {
    version: row?.version ?? 0,
    // Saknas tidpunkten (t.ex. inget placerats sedan kolumnen kom) används senaste sparningen
    changedAt: row?.lineupChangedAt ?? row?.updatedAt ?? null,
    changedBy: row?.lineupChangedBy ?? null,
    stored: {
      setup: normalizeSetup(row?.matchSetup as Partial<MatchSetup> | null),
      slots: (row?.slots as Stored["slots"]) ?? {},
      attendance: (row?.attendance as Stored["attendance"]) ?? {},
      teamAName: row?.teamAName ?? base.teamAName,
      teamBName: row?.teamBName ?? base.teamBName,
      teamAConfig: (row?.teamAConfig as Stored["teamAConfig"]) ?? base.teamAConfig,
      teamBConfig: (row?.teamBConfig as Stored["teamBConfig"]) ?? base.teamBConfig,
    },
  };
}

async function persist(s: Stored, nextVersion: number): Promise<void> {
  const db = await getDb();
  if (!db) return;
  const { setup, ...rest } = s;
  const values = { ...rest, matchSetup: setup, version: nextVersion, lineupChangedAt, lineupChangedBy };
  await db.insert(lineupState).values({ id: STATE_ROW_ID, ...values }).onDuplicateKeyUpdate({ set: values });
  knownChecksum = await tableChecksum("lineup_state");
}

async function load(): Promise<void> {
  if (doc) return;
  knownChecksum = await tableChecksum("lineup_state");
  const r = await readStored();
  stored = r.stored;
  version = r.version;
  lineupChangedAt = r.changedAt;
  lineupChangedBy = r.changedBy;
  doc = hydrate(stored, await getRegistryMap(), await getOpponentPlayerMap());
  lastExternalCheck = Date.now();
  startWatcher();
}

/** Bygger om dokumentet (efter ändring i registret eller direkt i databasen) och låter alla enheter hämta om. */
async function rebuild(reason: string, reread: boolean): Promise<void> {
  if (!doc) return;
  if (reread) {
    const r = await readStored();
    stored = r.stored;
    version = Math.max(version, r.version);
    lineupChangedAt = r.changedAt;
    lineupChangedBy = r.changedBy;
  }
  doc = hydrate(stored!, await getRegistryMap(), await getOpponentPlayerMap());
  version += 1;
  console.log(`[lineup] ${reason} – laddar om (version ${version})`);
  sseManager.notifyLineupReset({ version });
}

async function checkExternalChange(force = false): Promise<void> {
  if (!doc) return;
  if (!force && Date.now() - lastExternalCheck < EXTERNAL_CHECK_MS) return;
  lastExternalCheck = Date.now();
  const sum = await tableChecksum("lineup_state");
  if (sum == null || knownChecksum == null || sum === knownChecksum) return;
  knownChecksum = sum;
  await rebuild("Ändring direkt i databasen upptäckt", true);
}

function startWatcher() {
  if (watcher) return;
  watcher = setInterval(() => {
    void serialize(() => checkExternalChange(true)).catch(() => {});
    void getRegistryMap().catch(() => {}); // upptäcker ändringar direkt i spelarregistret
  }, EXTERNAL_CHECK_MS);
  watcher.unref?.();
}

// Ändringar i registret som inte kom från uppställningen (sidan Spelare,
// import, direkt i databasen) → bygg om dokumentet.
let applyingOwnRegistryWrite = false;
onRegistryChange(() => {
  if (applyingOwnRegistryWrite) return;
  void serialize(() => rebuild("Spelarregistret ändrades", false)).catch(() => {});
});

// ─── Publika funktioner ─────────────────────────────────────────────────────

export interface LineupSnapshot {
  doc: LineupDoc;
  version: number;
  /** Senast tillämpade patch-ID:n – klienten kan se vilka av dess ändringar som redan är med. */
  appliedPatchIds: string[];
}

export function getLineupSnapshot(): Promise<LineupSnapshot> {
  return serialize(async () => {
    await load();
    await checkExternalChange();
    return { doc: doc!, version, appliedPatchIds: [...recentPatchIds] };
  });
}

export interface PatchResult {
  version: number;
  duplicate: boolean;
}

const REGISTRY_FIELDS = ["name", "number", "position", "teamColor", "captainRole"] as const;

/** Tillämpar en patch, sparar och skickar den till alla enheter. */
export function applyLineupPatch(patchId: string, ops: LineupOp[], clientId?: string, by?: string | null): Promise<PatchResult> {
  return serialize(async () => {
    await load();
    await checkExternalChange();
    if (recentPatchIds.includes(patchId)) return { version, duplicate: true };

    const before = doc!;
    const next = applyOps(before, ops);

    // Spelardata → registret: nya spelare, ändrade uppgifter, borttagna ur truppen.
    const registry = await getRegistryMap();
    const inNext = new Map([...next.players, ...Object.values(next.lineup)].map((p) => [p.id, p]));
    const creates: Array<PlayerFields & { id: string; name: string }> = [];
    const updates: Array<{ id: string; fields: PlayerFields }> = [];
    for (const p of inNext.values()) {
      if (isOpponentPlayerId(p.id)) continue; // motståndarens spelare – aldrig i vårt register
      const row = registry.get(p.id);
      if (!row) {
        creates.push({
          id: p.id, name: p.name || "Ny spelare", number: p.number ?? "", position: p.position ?? "F",
          teamColor: p.teamColor ?? null, captainRole: p.captainRole ?? null, isMember: false, active: true,
        });
        continue;
      }
      const fields: PlayerFields = {};
      const src = p as unknown as Record<string, unknown>;
      const locked = Boolean(row.externalId) && membershipManaged();
      for (const key of REGISTRY_FIELDS) {
        // Namn och nummer på kopplade spelare ägs av medlemsregistret
        if (locked && (key === "name" || key === "number")) continue;
        // Saknas fältet ändras ingenting i registret. Lag och C/A tas bara bort när
        // de uttryckligen satts till null (t.ex. valt "Waivers" i spelarkortet) –
        // aldrig för att ett spelarobjekt (t.ex. från en gammal sparad uppställning
        // eller en spelad match) saknar fältet.
        const optional = key === "teamColor" || key === "captainRole";
        if (src[key] === undefined) continue;
        if (!optional && src[key] === null) continue;
        const value = src[key] ?? null;
        if ((row as unknown as Record<string, unknown>)[key] !== value) (fields as Record<string, unknown>)[key] = value;
      }
      if (!row.active) fields.active = true;
      if (Object.keys(fields).length) updates.push({ id: p.id, fields });
    }
    // Spelare som försvunnit helt (borttagna i Lineup) blir inaktiva – historiken finns kvar.
    // Kopplade spelare (medlemsregistret) kan inte tas bort ur truppen – de läggs tillbaka.
    let keptLinked = false;
    for (const p of [...before.players, ...Object.values(before.lineup)]) {
      const r = registry.get(p.id);
      if (!inNext.has(p.id) && r?.active && r.externalId && membershipManaged()) keptLinked = true;
      else if (!inNext.has(p.id) && r?.active) updates.push({ id: p.id, fields: { active: false } });
    }
    const removed = ops.find((o) => o.t === "field" && o.key === "deletedPlayerIds");
    if (removed && Array.isArray((removed as { value: unknown }).value)) {
      for (const id of (removed as { value: string[] }).value) {
        const r = registry.get(id);
        if (r?.active && !inNext.has(id) && r.externalId && membershipManaged()) keptLinked = true;
        else if (r?.active && !inNext.has(id)) updates.push({ id, fields: { active: false } });
      }
    }
    applyingOwnRegistryWrite = true;
    try {
      if (creates.length) await createPlayers(creates);
      if (updates.length) await updatePlayers(updates);
    } finally {
      applyingOwnRegistryWrite = false;
    }
    if (keptLinked) setTimeout(() => void serialize(() => rebuild("Kopplad spelare kan inte tas bort ur truppen", false)).catch(() => {}), 0);

    // "Ändrad …": en spelare placerad, flyttad eller tagen ur laget, eller ny i truppen
    const beforeIds = new Set([...before.players, ...Object.values(before.lineup)].map((p) => p.id));
    const lineupTouched = ops.some((o) =>
      (o.t === "slot" && (before.lineup[o.slot]?.id ?? null) !== (o.player?.id ?? null)) ||
      (o.t === "rosterUpsert" && !beforeIds.has(o.player.id))
    );
    if (lineupTouched) {
      lineupChangedAt = new Date();
      lineupChangedBy = by?.slice(0, 120) || null;
    }

    const nextStored = dehydrate(next);
    const nextVersion = version + 1;
    await persist(nextStored, nextVersion);
    stored = nextStored;
    doc = next;
    version = nextVersion;
    recentPatchIds.push(patchId);
    if (recentPatchIds.length > RECENT_PATCH_LIMIT) recentPatchIds.shift();

    sseManager.notifyLineupPatch({ version, patchId, clientId: clientId ?? null, ops });
    return { version, duplicate: false };
  });
}

/** När uppställningen senast ändrades (spelare placerade/flyttade/nya). */
export function getLineupChanged(): Promise<{ at: Date | null; by: string | null }> {
  return serialize(async () => {
    await load();
    await checkExternalChange();
    return { at: lineupChangedAt, by: lineupChangedBy };
  });
}

export function getLineupChangedAt(): Promise<Date | null> {
  return serialize(async () => {
    await load();
    await checkExternalChange();
    return lineupChangedAt;
  });
}

/** Endast för tester: glöm dokumentet i minnet. */
export function resetLineupCacheForTests() {
  if (watcher) clearInterval(watcher);
  watcher = null;
  knownChecksum = null;
  stored = null;
  doc = null;
  version = 0;
  recentPatchIds.length = 0;
}

/** Motståndarens spelare ändrades (namn/nummer) – bygg om uppställningen så att alla ser det. */
export function refreshOpponentPlayers(): Promise<void> {
  return serialize(async () => {
    await load();
    await rebuild("motståndarens spelare ändrades", false);
  });
}
