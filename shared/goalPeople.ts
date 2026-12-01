/**
 * Målskytt och assist får inte vara samma spelare.
 * Samma spelare = samma spelar-ID om båda har ett, annars samma namn (skiftlägesokänsligt).
 */
export type GoalPerson = { label?: string; id?: string };

export function isSamePlayer(a: GoalPerson, b: GoalPerson): boolean {
  if (a.id && b.id) return a.id === b.id;
  const norm = (s?: string) => (s ?? "").trim().toLowerCase();
  return norm(a.label) !== "" && norm(a.label) === norm(b.label);
}
