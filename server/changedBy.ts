/** Namnet som visas efter "Ändrad …" i Lineup. */
import type { Session } from "./auth";
import type { MemberSession } from "./memberAuth";
import { playerForMember } from "./activities";

/** "Anna Berg Lund" → "Anna B": ryms bredvid klubbnamnet på mobilen */
export function shortName(name: string): string {
  const [first, last] = name.trim().split(/\s+/);
  return last ? `${first} ${last[0]}` : first;
}

/** Inloggad medlem går före styrelsens lösenord. */
export async function changedByName(session: Session, member: MemberSession): Promise<string | null> {
  if (session?.via === "claude") return "Claude";
  if (member) {
    const p = await playerForMember(member.memberId).catch(() => null);
    if (p?.name) return shortName(p.name);
  }
  if (session?.via === "password") return "Styrelsen";
  if (session?.via === "link") return session.linkName ?? "Delad länk";
  if (session?.via === "invite") return "Lineup-länk";
  return member ? "Medlem" : null;
}
