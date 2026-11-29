/**
 * Laget vid varje träning.
 *
 * Telefonen som för Score Tracker sparar laget med matchen (MatchPage). Saknas det
 * – matchen sparas från en annan telefon, appen har rensats eller matchen förs in i
 * efterhand – används laget som servern sparade under träningen:
 *
 *  - Från 15 min före träningens start till 30 min efter slut sparas uppställningen
 *    som Score Tracker använder (låst efter publicerad nyhet, annars Lineup).
 *    Byten under träningen följer med; ett tomt lag skriver aldrig över ett sparat.
 *  - En match som sparas utan lag får träningens lag (match.save).
 *  - Matchhistorik → Lägg till match: träningar utan sparad match, med dag, tid,
 *    hall, längd och lag förifyllda.
 */
import { and, desc, eq, gte } from "drizzle-orm";
import { getDb } from "./db";
import { trainingLineups } from "../drizzle/schema";
import { eventStartDate, localDateString, trainingMinutes } from "../shared/matchTiming";
import type { KnownEvent } from "./recentEvents";

type Slot = { id: string; name?: string; number?: string; position?: string };
export interface SavedTeam {
  teamAName?: string;
  teamBName?: string;
  teamAConfig?: unknown;
  teamBConfig?: unknown;
  setup?: { mode?: string; opponentId?: number | null } | null;
  lineup: Record<string, Slot>;
}

/** Träningens start och slut (utan sluttid: 90 min; slut efter midnatt: nästa dag) */
export function eventWindow(ev: KnownEvent): { start: Date; end: Date } | null {
  const start = eventStartDate(ev.date, ev.time);
  if (!start) return null;
  const mins = trainingMinutes(ev.time, ev.endTime) ?? 90;
  return { start, end: new Date(start.getTime() + mins * 60_000) };
}

/** Sparas laget nu för träningen? 15 min före start till 30 min efter slut. */
export function isDuringTraining(ev: KnownEvent, now: Date): boolean {
  const w = eventWindow(ev);
  return !!w && now.getTime() >= w.start.getTime() - 15 * 60_000 && now.getTime() <= w.end.getTime() + 30 * 60_000;
}

/** Bara laget – inte resten av truppen. Null om ingen står i laget. */
export function teamOf(doc: { lineup?: Record<string, Slot | null | undefined> | null } & Partial<Omit<SavedTeam, "lineup">> | null | undefined): SavedTeam | null {
  const lineup: Record<string, Slot> = {};
  for (const [slot, p] of Object.entries(doc?.lineup ?? {})) {
    if (!p?.id || !/^team-[ab]-/.test(slot)) continue;
    lineup[slot] = { id: p.id, name: p.name ?? "", number: p.number ?? "", position: p.position ?? "" };
  }
  if (!Object.keys(lineup).length) return null;
  return {
    teamAName: doc?.teamAName, teamBName: doc?.teamBName,
    teamAConfig: doc?.teamAConfig, teamBConfig: doc?.teamBConfig,
    setup: doc?.setup ? { mode: doc.setup.mode, opponentId: doc.setup.opponentId ?? null } : null,
    lineup,
  };
}

export const hasTeam = (l: { lineup?: Record<string, unknown> | null } | null | undefined) =>
  !!l?.lineup && Object.keys(l.lineup).some((s) => /^team-[ab]-/.test(s));

/** Laget som Score Tracker använder just nu (sätts i routers.ts – undviker cirkulär import) */
let playingLineup: () => Promise<unknown> = async () => null;
export function setPlayingLineupSource(fn: () => Promise<unknown>) { playingLineup = fn; }

/** Evenemangen att spara för: de senast kända och nästa */
async function candidates(): Promise<KnownEvent[]> {
  const { candidateEvents } = await import("./recentEvents");
  return candidateEvents();
}

export async function saveTrainingLineup(ev: KnownEvent, team: SavedTeam): Promise<boolean> {
  const db = await getDb();
  if (!db) return false;
  const time = ev.time.slice(0, 5);
  const [row] = await db.select().from(trainingLineups).where(and(eq(trainingLineups.eventDate, ev.date), eq(trainingLineups.eventTime, time))).limit(1);
  const values = { endTime: ev.endTime?.slice(0, 5) ?? null, location: ev.location?.trim() || null, lineup: team as unknown as Record<string, unknown> };
  if (!row) {
    await db.insert(trainingLineups).values({ eventDate: ev.date, eventTime: time, ...values });
    return true;
  }
  if (JSON.stringify(row.lineup) === JSON.stringify(values.lineup) && row.location === values.location && row.endTime === values.endTime) return false;
  await db.update(trainingLineups).set(values).where(eq(trainingLineups.id, row.id));
  return true;
}

let running = false;
export async function trainingLineupTick(now = new Date()): Promise<void> {
  if (running) return;
  running = true;
  try {
    const events = (await candidates()).filter((ev) => isDuringTraining(ev, now));
    if (!events.length) return;
    const team = teamOf((await playingLineup()) as never);
    if (!team) return; // ett tomt lag skriver aldrig över det som sparats
    for (const ev of events) await saveTrainingLineup(ev, team);
  } catch (err) {
    console.error("[träningens lag]", err);
  } finally {
    running = false;
  }
}

export function startTrainingLineupSchedule() {
  setInterval(() => void trainingLineupTick(), 2 * 60_000).unref();
  setTimeout(() => void trainingLineupTick(), 60_000).unref();
}

export interface TrainingInfo {
  date: string;
  time: string;
  endTime: string | null;
  location: string | null;
  plannedMinutes: number | null;
  team: SavedTeam | null;
}

const toInfo = (r: { eventDate: string; eventTime: string; endTime: string | null; location: string | null; lineup: unknown }): TrainingInfo => ({
  date: r.eventDate, time: r.eventTime, endTime: r.endTime, location: r.location,
  plannedMinutes: trainingMinutes(r.eventTime, r.endTime),
  team: hasTeam(r.lineup as SavedTeam) ? (r.lineup as SavedTeam) : null,
});

/** Träningen som börjar exakt då (matchens starttid från träningen) */
export async function trainingAt(start: Date | null | undefined): Promise<TrainingInfo | null> {
  if (!start || Number.isNaN(start.getTime())) return null;
  const db = await getDb();
  if (!db) return null;
  const hh = `${String(start.getHours()).padStart(2, "0")}:${String(start.getMinutes()).padStart(2, "0")}`;
  const [row] = await db.select().from(trainingLineups)
    .where(and(eq(trainingLineups.eventDate, localDateString(start)), eq(trainingLineups.eventTime, hh))).limit(1);
  return row ? toInfo(row) : null;
}

/**
 * Träningar (senaste 60 dagarna) som saknar sparad match – för Lägg till match.
 * Kända evenemang utan sparat lag kommer också med (dag, tid och hall förifyllda).
 * En match räknas till träningen om den börjar inom 3 h från träningens start.
 */
export function trainingsWithoutMatch(
  saved: TrainingInfo[],
  known: KnownEvent[],
  matchStarts: Date[],
  now = new Date(),
): TrainingInfo[] {
  const byKey = new Map<string, TrainingInfo>();
  for (const t of saved) byKey.set(`${t.date} ${t.time}`, t);
  for (const ev of known) {
    const k = `${ev.date} ${ev.time.slice(0, 5)}`;
    if (!byKey.has(k)) byKey.set(k, { date: ev.date, time: ev.time.slice(0, 5), endTime: ev.endTime ?? null, location: ev.location ?? null, plannedMinutes: trainingMinutes(ev.time, ev.endTime), team: null });
  }
  const from = now.getTime() - 60 * 86_400_000;
  return [...byKey.values()]
    .filter((t) => {
      const s = eventStartDate(t.date, t.time);
      if (!s || s.getTime() < from || s.getTime() > now.getTime()) return false;
      return !matchStarts.some((m) => Math.abs(m.getTime() - s.getTime()) <= 3 * 3600_000);
    })
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
}

export async function listTrainingsWithoutMatch(matchStarts: Date[], now = new Date()): Promise<TrainingInfo[]> {
  const db = await getDb();
  const since = localDateString(new Date(now.getTime() - 60 * 86_400_000));
  const rows = db ? await db.select().from(trainingLineups).where(gte(trainingLineups.eventDate, since)).orderBy(desc(trainingLineups.eventDate)).limit(200) : [];
  const { recentEvents } = await import("./recentEvents");
  return trainingsWithoutMatch(rows.map(toInfo), await recentEvents(), matchStarts, now);
}

/**
 * Mål utan målskytt för ett resultat som läggs in i efterhand (målskyttarna kan fyllas
 * i senare i Redigera). Ordningen är okänd: vinnarens mål först, så att ingen
 * påhittad vändning hamnar i statistiken. Tidsordning (äldst först).
 */
export function unknownGoals(white: number, green: number): Array<{ team: "white" | "green"; scorer: string; timestamp: string }> {
  const goal = (team: "white" | "green") => ({ team, scorer: "", timestamp: "" });
  const w = Array.from({ length: white }, () => goal("white"));
  const g = Array.from({ length: green }, () => goal("green"));
  if (white > green) return [...w, ...g];
  if (green > white) return [...g, ...w];
  // Oavgjort: varannan, så att ingen leder med mer än ett mål
  return w.flatMap((x, i) => [x, g[i]]);
}
