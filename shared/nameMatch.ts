/**
 * Liknande namn – för namn från laget.se som inte matchar någon i truppen exakt
 * ("Kalle Anka" / "Karl Anka", mellannamn, stavfel). Används för att föreslå
 * vilken spelare ett okänt namn kan vara. Hellre ett förslag för lite än ett fel.
 */

/** Gemener, utan accenter, smeknamn inom citattecken och skiljetecken */
export function plainName(s: string | null | undefined): string {
  return (s ?? "")
    .replace(/"[^"]*"/g, " ")
    .toLowerCase()
    .normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0];
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = prev[j];
      prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = tmp;
    }
  }
  return prev[b.length];
}

/** 0–1: hur troligt två namn är samma person */
export function nameScore(a: string, b: string): number {
  const x = plainName(a), y = plainName(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  const lev = 1 - levenshtein(x, y) / Math.max(x.length, y.length);
  const ta = x.split(" "), tb = y.split(" ");
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  const sameFirst = ta[0] === tb[0];
  const sameLast = ta[ta.length - 1] === tb[tb.length - 1];
  let s = lev;
  // Mellannamn eller dubbelt efternamn saknas: "Oskar Kvenås" / "Oskar Brännholm Kvenås"
  if (short.length >= 2 && short.every((t) => long.includes(t))) s = Math.max(s, 0.9);
  if (sameFirst && sameLast) s = Math.max(s, 0.9);
  // Samma efternamn och initial: "Kalle Anka" / "Karl Anka"
  if (sameLast && ta[0][0] === tb[0][0]) s = Math.max(s, 0.82);
  return s;
}

export interface NameCandidate { id: string; name: string; lagetName?: string | null }

/** Förslag (bäst först, minst 0,6) för ett namn bland spelarna */
export function suggestPlayers<T extends NameCandidate>(name: string, players: T[], limit = 3): Array<T & { score: number }> {
  return players
    .map((p) => ({ ...p, score: Math.max(nameScore(name, p.name), p.lagetName ? nameScore(name, p.lagetName) : 0) }))
    .filter((p) => p.score >= 0.6)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

/** Förvalt förslag: bara när det är tydligt (minst 0,8 och klart bättre än tvåan) */
export function clearSuggestion<T extends { score: number }>(sorted: T[]): T | null {
  const [best, second] = sorted;
  if (!best || best.score < 0.8) return null;
  if (second && best.score - second.score < 0.1) return null;
  return best;
}
