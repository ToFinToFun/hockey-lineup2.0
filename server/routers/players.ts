import { assertOwnOrModule } from "../ownAccess";
import { getAltPositions, setAltPosition } from "../altPositions";
import { getConfigValue } from "../scoreDb";
import { teamSuggestions, applyTeams } from "../teamRecovery";
import { z } from "zod";
import { hasHistory, membershipManaged, removeUnlinkedPlayer } from "../playerLink";
import { TRPCError } from "@trpc/server";
import { adminProcedure, lineupProcedure, router, moduleProcedure, publicProcedure } from "../_core/trpc";
import { seasonHistory, seasonOf } from "../playerHistory";
import { playerProfile } from "../playerProfile";
import { getAllMatchResults } from "../scoreDb";
import {
  createPlayer,
  createPlayers,
  updatePlayers,
  listPlayers,
  mergePlayers,
  normalizeName,
  updatePlayer,
  type PlayerFields,
  type RegistryPlayer,
} from "../playersDb";

/** Tom sträng = ingen position angiven. */
const positionSchema = z.enum(["MV", "B", "F", "C", "IB", ""]);
const fieldsSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  number: z.string().trim().max(10).optional(),
  position: positionSchema.optional(),
  teamColor: z.enum(["white", "green"]).nullable().optional(),
  captainRole: z.enum(["C", "A"]).nullable().optional(),
  /** Alternativ position (hybridspelare) */
  altPosition: z.enum(["MV", "B", "C", "F"]).nullable().optional(),
  isMember: z.boolean().optional(),
  active: z.boolean().optional(),
  lagetName: z.string().trim().max(150).nullable().optional(),
  externalId: z.string().trim().max(64).nullable().optional(),
  notes: z.string().max(2000).nullable().optional(),
});

/** En rad från en importerad fil (redan tolkad i webbläsaren). */
const importRowSchema = z.object({
  id: z.string().max(64).optional(),
  name: z.string().trim().min(1).max(120),
  number: z.string().trim().max(10).optional(),
  position: positionSchema.optional(),
  teamColor: z.enum(["white", "green"]).nullable().optional(),
  captainRole: z.enum(["C", "A"]).nullable().optional(),
  isMember: z.boolean().optional(),
  active: z.boolean().optional(),
  lagetName: z.string().trim().max(150).nullable().optional(),
  externalId: z.string().trim().max(64).nullable().optional(),
});
type ImportRow = z.infer<typeof importRowSchema>;

const COMPARED = ["name", "number", "position", "teamColor", "captainRole", "isMember", "active", "lagetName", "externalId"] as const;

interface PlannedChange {
  kind: "new" | "update" | "missing";
  id?: string;
  name: string;
  changes: Array<{ field: string; from: unknown; to: unknown }>;
  fields: PlayerFields & { name: string };
}

/** Jämför filen med registret. Ingenting ändras här. */
function planImport(rows: ImportRow[], registry: RegistryPlayer[], markMissingAsNonMember: boolean) {
  const live = registry;
  const byId = new Map(live.map((p) => [p.id, p]));
  const byName = new Map<string, RegistryPlayer | null>();
  for (const p of live) {
    for (const n of [p.name, p.lagetName]) {
      if (!n) continue;
      const k = normalizeName(n);
      byName.set(k, byName.has(k) && byName.get(k)?.id !== p.id ? null : p);
    }
  }

  const matched = new Set<string>();
  const plan: PlannedChange[] = [];
  const problems: string[] = [];

  rows.forEach((row, i) => {
    let target = row.id ? byId.get(row.id) : undefined;
    if (!target) {
      const hit = byName.get(normalizeName(row.name));
      if (hit === null) {
        problems.push(`Rad ${i + 2}: "${row.name}" matchar flera spelare – ange id i filen.`);
        return;
      }
      target = hit;
    }
    if (target && matched.has(target.id)) {
      problems.push(`Rad ${i + 2}: "${row.name}" förekommer flera gånger i filen.`);
      return;
    }
    const fields = { ...row } as PlayerFields & { name: string };
    delete (fields as { id?: string }).id;
    if (!target) {
      plan.push({ kind: "new", name: row.name, changes: [], fields });
      return;
    }
    matched.add(target.id);
    const changes = COMPARED.filter((f) => f in row && row[f] !== undefined)
      .filter((f) => String(row[f] ?? "") !== String((target as Record<string, unknown>)[f] ?? ""))
      .map((f) => ({ field: f, from: (target as Record<string, unknown>)[f] ?? null, to: row[f] ?? null }));
    if (changes.length) plan.push({ kind: "update", id: target.id, name: target.name, changes, fields });
  });

  if (markMissingAsNonMember) {
    for (const p of live) {
      if (!matched.has(p.id) && p.isMember) {
        plan.push({
          kind: "missing",
          id: p.id,
          name: p.name,
          changes: [{ field: "isMember", from: true, to: false }],
          fields: { name: p.name, isMember: false },
        });
      }
    }
  }
  const unchanged = rows.length - plan.filter((c) => c.kind !== "missing").length - problems.length;
  return { plan, problems, unchanged };
}

/** Medlem och koppling styrs av registret: de går inte att ändra här (oförändrade värden släpps igenom). */
async function guardRegisterFields(id: string, fields: PlayerFields) {
  const p = (await listPlayers()).find((x) => x.id === id);
  if (!p) return;
  if ("externalId" in fields && (fields.externalId ?? null) !== (p.externalId ?? null) && (p.externalId || membershipManaged())) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Kopplingen till medlemsregistret ändras på sajten." });
  }
  if (membershipManaged() && "isMember" in fields && fields.isMember !== p.isMember) {
    throw new TRPCError({ code: "FORBIDDEN", message: "Medlem styrs av medlemsregistret på sajten." });
  }
  // Kopplade spelare: namn och nummer ägs av medlemsregistret, och de kan inte tas ur truppen
  if (membershipManaged() && p.externalId) {
    if ("name" in fields && (fields.name ?? "").trim() !== p.name) throw new TRPCError({ code: "FORBIDDEN", message: "Namnet ändras i medlemsregistret på sajten." });
    if ("number" in fields && (fields.number ?? "").trim() !== p.number) throw new TRPCError({ code: "FORBIDDEN", message: "Tröjnumret ändras i medlemsregistret på sajten." });
    if ("active" in fields && fields.active === false) throw new TRPCError({ code: "FORBIDDEN", message: "Medlemmar finns alltid i truppen." });
  }
}

export const playersRouter = router({
  /** Alla spelare i registret (även inaktiva och ihopslagna). */
  list: moduleProcedure("media", "cards", "stats", "players", "matches", "report", "activities", "lineup").query(() => listPlayers()),

  /** Matcher, positioner, lag, mål och assist per säsong för en spelare. */
  history: publicProcedure
    .input(z.object({ id: z.string().min(1).max(64), includeExternal: z.boolean().optional() }))
    .query(async ({ ctx, input }) => {
      await assertOwnOrModule(ctx, input.id, ["players", "stats", "cards"]);
      const all = seasonHistory(await getAllMatchResults({ includeExternal: input.includeExternal }));
      return all.get(input.id) ?? [];
    }),

  /** Profil: matchlogg, form, rekord och kemi (kedjekamrater, lagkamrater, motståndare). */
  profile: publicProcedure
    .input(z.object({ id: z.string().min(1).max(64), includeExternal: z.boolean().optional(), from: z.string().max(10).optional(), to: z.string().max(10).optional() }))
    .query(async ({ ctx, input }) => {
      // Inloggad medlem: bara sin egen profil (Min profil)
      await assertOwnOrModule(ctx, input.id, ["players", "stats", "cards"]);
      const players = await listPlayers();
      const names = new Map(players.map((p) => [p.id, p.name] as [string, string]));
      // Perioden (Säsong, Slutspel … som i Statistik); utan from/to = totalt
      const { filterMatchesByDate } = await import("../matchDateFilter");
      return playerProfile(filterMatchesByDate(await getAllMatchResults({ includeExternal: input.includeExternal }), input.from, input.to), input.id, names);
    }),

  /** Antal matcher per spelare för en säsong (standard: innevarande). */
  seasonCounts: moduleProcedure("players", "stats", "cards")
    .input(z.object({ season: z.string().max(9).optional() }).optional())
    .query(async ({ input }) => {
      const season = input?.season ?? seasonOf(new Date());
      const all = seasonHistory(await getAllMatchResults());
      const counts: Record<string, number> = {};
      for (const [id, lines] of all) {
        const l = lines.find((x) => x.season === season);
        if (l) counts[id] = l.matches;
      }
      return { season, counts };
    }),

  update: moduleProcedure("players")
    .input(z.object({ id: z.string().max(64), fields: fieldsSchema }))
    .mutation(async ({ input }) => {
      await guardRegisterFields(input.id, input.fields as PlayerFields);
      const updated = await updatePlayer(input.id, input.fields as PlayerFields);
      if (!updated) throw new TRPCError({ code: "NOT_FOUND", message: "Spelaren finns inte" });
      return updated;
    }),

  create: moduleProcedure("players")
    .input(fieldsSchema.extend({ name: z.string().trim().min(1).max(120) }))
    .mutation(({ input }) => {
      // Styr registret medlemsmarkeringen är en spelare som skapas i appen aldrig medlem (och aldrig kopplad)
      const fields = { ...input } as PlayerFields & { name: string };
      if (membershipManaged()) {
        fields.isMember = false;
        fields.externalId = null;
      }
      return createPlayer(fields);
    }),

  /** Tar bort en spelare som inte är kopplad till medlemsregistret och saknar matcher. */
  remove: moduleProcedure("players")
    .input(z.object({ id: z.string().min(1).max(64) }))
    .mutation(async ({ input }) => {
      try {
        await removeUnlinkedPlayer(input.id);
      } catch (e) {
        throw new TRPCError({ code: "BAD_REQUEST", message: (e as Error).message });
      }
      return { success: true };
    }),

  /** Kan spelaren tas bort (okopplad och utan historik)? */
  canRemove: moduleProcedure("players")
    .input(z.object({ id: z.string().min(1).max(64) }))
    .query(async ({ input }) => {
      const p = (await listPlayers()).find((x) => x.id === input.id);
      if (!p) return { ok: false, reason: "Spelaren finns inte" };
      if (p.externalId) return { ok: false, reason: "Kopplad till medlemsregistret" };
      if (await hasHistory(p.id)) return { ok: false, reason: "Har matcher i historiken – inaktivera eller slå ihop i stället" };
      return { ok: true, reason: null };
    }),

  /** Styrs medlemsmarkeringen av sajtens register? */
  membershipManaged: moduleProcedure("players").query(() => ({ managed: membershipManaged() })),

  /** Samma person registrerad två gånger: matcher och mål flyttas till `intoId`, `fromId` tas bort. */
  merge: adminProcedure
    .input(z.object({ fromId: z.string().max(64), intoId: z.string().max(64) }))
    .mutation(async ({ input }) => {
      // Kopplingen till medlemsregistret följer med till spelaren som blir kvar
      const all = await listPlayers();
      const from = all.find((p) => p.id === input.fromId);
      const into = all.find((p) => p.id === input.intoId);
      if (from?.externalId && into?.externalId && from.externalId !== into.externalId) {
        throw new TRPCError({ code: "BAD_REQUEST", message: "Båda spelarna är kopplade till olika medlemmar i registret. Ändra kopplingen på sajten först." });
      }
      if (from?.externalId && into && !into.externalId) {
        await updatePlayer(into.id, { externalId: from.externalId, isMember: from.isMember });
      }
      await mergePlayers(input.fromId, input.intoId);
      return { success: true };
    }),

  /** Saker att se över: möjliga dubbletter, medlemmar utan nummer m.m. */
  issues: moduleProcedure("players").query(async () => {
    const live = await listPlayers();
    const byName = new Map<string, RegistryPlayer[]>();
    for (const p of live) {
      const k = normalizeName(p.name);
      byName.set(k, [...(byName.get(k) ?? []), p]);
    }
    return {
      duplicates: [...byName.values()].filter((g) => g.length > 1).map((g) => g.map((p) => ({ id: p.id, name: p.name, number: p.number, active: p.active }))),
      activeNonMembers: live.filter((p) => p.active && !p.isMember).map((p) => ({ id: p.id, name: p.name })),
      membersWithoutNumber: live.filter((p) => p.active && p.isMember && !p.number).map((p) => ({ id: p.id, name: p.name })),
    };
  }),

  /** Förhandsgranska en import (ändrar ingenting). */
  importPreview: adminProcedure
    .input(z.object({ rows: z.array(importRowSchema).max(2000), markMissingAsNonMember: z.boolean().default(false) }))
    .mutation(async ({ input }) => {
      const { plan, problems, unchanged } = planImport(input.rows, await listPlayers(), input.markMissingAsNonMember);
      return { plan: plan.map(({ fields: _f, ...rest }) => rest), problems, unchanged };
    }),

  /** Genomför importen. Planen räknas om på servern – klientens förhandsvisning litas inte på. */
  importApply: adminProcedure
    .input(z.object({ rows: z.array(importRowSchema).max(2000), markMissingAsNonMember: z.boolean().default(false) }))
    .mutation(async ({ input }) => {
      if (membershipManaged()) throw new TRPCError({ code: "BAD_REQUEST", message: "Spelarna kopplas till medlemsregistret på sajten – importen är avstängd." });
      const { plan, problems } = planImport(input.rows, await listPlayers(), input.markMissingAsNonMember);
      if (problems.length) throw new TRPCError({ code: "BAD_REQUEST", message: problems.join(" ") });
      const creates = plan.filter((c) => c.kind === "new").map((c) => ({ isMember: true, active: true, ...c.fields }));
      const updates = plan
        .filter((c) => c.kind !== "new" && c.id)
        .map((c) => ({ id: c.id!, fields: Object.fromEntries(c.changes.map((ch) => [ch.field, ch.to])) as PlayerFields }));
      await createPlayers(creates);
      await updatePlayers(updates);
      return { created: creates.length, updated: updates.length };
    }),

  /** Förslag på lag för spelare som saknar lag (efter oavsiktlig nollställning). */
  teamSuggestions: moduleProcedure("players").query(() => teamSuggestions()),

  /** Sätt lag för valda spelare (efter att förslagen godkänts). */
  applyTeams: moduleProcedure("players")
    .input(z.array(z.object({ playerId: z.string().min(1).max(64), teamColor: z.enum(["white", "green"]) })).max(200))
    .mutation(async ({ input }) => ({ updated: await applyTeams(input) })),

  /** Resultatet av engångsrättningen 30/9 (vilka spelare som fick tillbaka laget). */
  teamRestoreLog: moduleProcedure("players").query(async () => {
    const raw = await getConfigValue("fix_team_restore_20260930");
    return raw ? (JSON.parse(raw) as { at: string; matchName: string | null; restored: Array<{ id: string; name: string; team: string }> }) : null;
  }),

  /** Manuella alternativa positioner (hybridspelare): spelar-id → MV/B/C/F */
  altPositions: lineupProcedure.query(() => getAltPositions()),
  setAltPosition: lineupProcedure
    .input(z.object({ playerId: z.string().min(1).max(100), position: z.enum(["MV", "B", "C", "F"]).nullable() }))
    .mutation(async ({ input }) => ({ altPositions: await setAltPosition(input.playerId, input.position) })),
});
