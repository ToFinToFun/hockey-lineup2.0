import { describe, expect, it } from "vitest";
import { appRouter } from "./routers";
import { saveMatch } from "./scoreDb";
import { createPlayer, listPlayers } from "./playersDb";
import { getCardSource, getCardMask } from "./playerCards";

const hasDb = !!process.env.DATABASE_URL;
const admin = { req: {} as never, res: {} as never, session: { role: "admin" as const, expiresAt: null } };
const lineupUser = { req: {} as never, res: {} as never, session: { role: "lineup" as const, expiresAt: Date.now() + 60_000 } };
// Minsta giltiga JPEG-huvud räcker för kontrollen i servern
const JPEG = "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AKp//2Q==";

describe.skipIf(!hasDb)("hockeykort", () => {
  it("statistik för kortet: säsong, karriär, form och målvakt", async () => {
    const existing = new Set((await listPlayers()).map((p) => p.id));
    for (const id of ["ka", "kb"]) if (!existing.has(id)) await createPlayer({ id, name: id.toUpperCase() });
    const now = new Date();
    await saveMatch({
      name: "kort-1", teamWhiteScore: 2, teamGreenScore: 0, reviewStatus: "approved", matchEndTime: now,
      goalHistory: [{ team: "white", timestamp: "20:00:00", scorer: "KA", scorerId: "ka" }],
      lineup: { teamAName: "VITA", teamBName: "GRÖNA", lineup: {
        "team-a-fwd-1-c": { id: "ka", name: "KA", number: "", position: "C" },
        "team-b-gk-1": { id: "kb", name: "KB", number: "", position: "MV" },
      } },
    } as never);
    const caller = appRouter.createCaller(admin as never);
    const a = await caller.cards.stats({ playerId: "ka" });
    expect(a.season.matches).toBeGreaterThanOrEqual(1);
    expect(a.season.goals).toBeGreaterThanOrEqual(1);
    expect(a.isGoalie).toBe(false);
    const b = await caller.cards.stats({ playerId: "kb" });
    expect(b.isGoalie).toBe(true);
    expect(b.season.goalie?.matches).toBeGreaterThanOrEqual(1);
  });

  it("sparar foto och val, uppdaterar bara valen, och är bara för styrelsen", async () => {
    const caller = appRouter.createCaller(admin as never);
    await caller.cards.save({ playerId: "ka", settings: { skin: "gron" }, sourceBase64: JPEG });
    await caller.cards.save({ playerId: "ka", settings: { skin: "svart" } });
    const list = await caller.cards.list();
    expect(list.find((c) => c.playerId === "ka")?.settings).toEqual({ skin: "svart" });
    expect((await getCardSource("ka"))?.image.length).toBeGreaterThan(10);
    await expect(caller.cards.save({ playerId: "kb", settings: {} })).rejects.toThrow(/foto/);
    await expect(appRouter.createCaller(lineupUser as never).cards.list()).rejects.toThrow();
    // Friläggningsmask: sparas, följer med när bara valen ändras, rensas av nytt foto
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNgAAAAAgABc3UBGAAAAABJRU5ErkJggg==";
    await caller.cards.save({ playerId: "ka", settings: { skin: "gron" }, maskBase64: PNG });
    expect(await getCardMask("ka")).not.toBeNull();
    await caller.cards.save({ playerId: "ka", settings: { skin: "vit" } });
    expect(await getCardMask("ka")).not.toBeNull();
    await caller.cards.save({ playerId: "ka", settings: { skin: "vit" }, sourceBase64: JPEG });
    expect(await getCardMask("ka")).toBeNull();
    await expect(caller.cards.save({ playerId: "ka", settings: {}, maskBase64: JPEG })).rejects.toThrow(/PNG/);
    await caller.cards.delete({ playerId: "ka" });
    expect(await getCardSource("ka")).toBeNull();
  });

  it("en inloggad medlem kan bara se och ändra sitt eget kort", async () => {
    const existing = new Set((await listPlayers()).map((p) => p.id));
    if (!existing.has("km")) await createPlayer({ id: "km", name: "Kort Medlem", externalId: "9301" } as never);
    if (!existing.has("ko")) await createPlayer({ id: "ko", name: "Kort Annan" });
    const member = appRouter.createCaller({ req: {} as never, res: {} as never, session: null, member: { sid: "s", memberId: 9301 } } as never);
    const mine = await member.cards.mine();
    expect(mine.player?.id).toBe("km");
    await member.cards.save({ playerId: "km", settings: { skin: "gron", name: "Kungen" }, sourceBase64: JPEG });
    expect((await member.cards.mine()).card?.settings).toEqual({ skin: "gron", name: "Kungen" });
    await member.cards.stats({ playerId: "km" });
    await expect(member.cards.save({ playerId: "ko", settings: {}, sourceBase64: JPEG })).rejects.toThrow(/eget/);
    await expect(member.cards.delete({ playerId: "ko" })).rejects.toThrow(/eget/);
    await expect(member.cards.stats({ playerId: "ko" })).rejects.toThrow(/eget/);
    await expect(member.cards.list()).rejects.toThrow();
    await member.cards.delete({ playerId: "km" });
    expect(await getCardSource("km")).toBeNull();
  });

  it("Min profil: en inloggad medlem ser bara sin egen profil och speltid", async () => {
    const existing = new Set((await listPlayers()).map((p) => p.id));
    if (!existing.has("km")) await createPlayer({ id: "km", name: "Kort Medlem", externalId: "9301" } as never);
    if (!existing.has("ko")) await createPlayer({ id: "ko", name: "Kort Annan" });
    const member = appRouter.createCaller({ req: {} as never, res: {} as never, session: null, member: { sid: "s", memberId: 9301 } } as never);
    await member.players.profile({ id: "km" });
    await member.players.history({ id: "km" });
    await expect(member.players.profile({ id: "ko" })).rejects.toThrow(/egna/);
    const ice = await member.scoreStats.iceTime({});
    expect(ice.every((r) => r.id === "km")).toBe(true);
    const anon = appRouter.createCaller({ req: {} as never, res: {} as never, session: null, member: null } as never);
    await expect(anon.scoreStats.iceTime({})).rejects.toThrow();
    await expect(anon.players.profile({ id: "km" })).rejects.toThrow();
  });
});
