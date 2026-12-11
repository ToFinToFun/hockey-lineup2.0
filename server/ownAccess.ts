/**
 * Behörighet för en spelares egna uppgifter: styrelsen/modulen får alla, en
 * inloggad medlem bara sin egen spelare (hockeykortet, Min profil).
 */
import { TRPCError } from "@trpc/server";
import { hasModule } from "./auth";
import { playerForMember } from "./activities";

type Ctx = { session: Parameters<typeof hasModule>[0]; member: { memberId: number } | null };
type Module = Parameters<typeof hasModule>[1];

export async function isOwnPlayer(ctx: Ctx, playerId: string): Promise<boolean> {
  return !!ctx.member && (await playerForMember(ctx.member.memberId))?.id === playerId;
}

export async function assertOwnOrModule(ctx: Ctx, playerId: string, modules: Module[], message = "Du kan bara se dina egna uppgifter") {
  if (hasModule(ctx.session, ...modules)) return;
  if (await isOwnPlayer(ctx, playerId)) return;
  throw new TRPCError({ code: "FORBIDDEN", message });
}
