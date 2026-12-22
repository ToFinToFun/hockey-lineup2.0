import { describe, expect, it } from "vitest";
import { matchStorylines, ordinal } from "./storylines";
import type { ExportMatch } from "./statsExport";

type G = [team: "white" | "green", scorer: string, minute?: number];
let nextId = 1;
/** Match med målen i tidsordning; lagen = de som nämns i white/green (forwards) plus valfri målvakt. */
function match(goals: G[], white: string[], green: string[], keepers: { white?: string; green?: string } = {}): ExportMatch {
  let w = 0, g = 0;
  const ws = goals.filter((x) => x[0] === "white").length, gs = goals.length - ws;
  const winner = ws > gs ? "white" : gs > ws ? "green" : null;
  const loser = Math.min(ws, gs);
  let gwgDone = false;
  const out = goals.map(([team, scorer, minute]) => {
    if (team === "white") w++; else g++;
    const gwg = !gwgDone && team === winner && (team === "white" ? w : g) === loser + 1;
    if (gwg) gwgDone = true;
    return { minute: minute ?? null, team, scorer, assist: "", type: "", score: `${w}–${g}`, gwg };
  });
  const line = (names: string[], keeper?: string) => [
    ...(keeper ? [{ label: "Målvakt", players: [{ name: keeper, pos: "G", minutes: 60 }] }] : []),
    { label: "Kedja 1", players: names.map((name) => ({ name, pos: "C", minutes: 30 })) },
  ];
  return { id: nextId++, start: "2026-10-01T20:00:00.000Z", location: "", opponent: null, title: "", white: ws, green: gs, minutes: 60,
    goals: out, stars: [], starCounts: [], teams: { white: line(white, keepers.white), green: line(green, keepers.green) } };
}
const quiet = (wName = "W", gName = "G") => match([["white", wName], ["green", gName]], [wName, "Vilmer"], [gName]);

describe("matchStorylines", () => {
  it("julmatchen: tre raka mål, första hattricket, genombrott, upphämtning, ett mål och sent avgörande", () => {
    const before = [1, 2, 3, 4, 5, 6, 7, 8].map((i) => match(i === 3 ? [["green", "Vilmer"], ["green", "X"]] : [["white", "W"], ["white", "W"]], ["W"], ["Vilmer"]));
    const jul = match([
      ["white", "Gyllemalm", 3], ["white", "Lindgren", 4], ["green", "Kvenås", 7], ["white", "Brännholm", 8], ["white", "Lindgren", 29],
      ["white", "Schilken", 33], ["white", "Rydén", 39], ["green", "Kvenås", 45], ["green", "Vilmer", 45], ["green", "Vilmer", 47],
      ["green", "Vilmer", 48], ["white", "Gyllemalm", 52], ["green", "Haraldsson", 57],
    ], ["Gyllemalm", "Lindgren", "Brännholm", "Schilken", "Rydén"], ["Kvenås", "Vilmer", "Haraldsson"]);
    const lines = matchStorylines([...before, jul]).get(jul.id)!;
    expect(lines).toContain("Vilmer: hattrick, 3 raka mål (45′, 47′, 48′) – första hattricket för säsongen");
    expect(lines).toContain("Vilmer: 3 mål, efter 1 mål på 8 matcher före kvällen");
    expect(lines).toContain("Gröna gjorde 4 raka mål (från 6–1 till 6–5)");
    expect(lines).toContain("Gröna reducerade från 6–1 till 6–5");
    expect(lines).toContain("Avgjord med ett mål – första matchen för säsongen som avgjorts så, av 9");
    expect(lines).toContain("Matchvinnande mål i 52′ av Gyllemalm (7–5)");
  });

  it("upphämtning till oavgjort och vändning till vinst", () => {
    const draw = match([...Array(6).fill(["white", "A"]), ...Array(6).fill(["green", "B"])] as G[], ["A"], ["B"]);
    const comeback = match([["green", "B"], ["green", "B"], ["white", "A"], ["white", "A"], ["white", "A"]], ["A"], ["B"]);
    const l = matchStorylines([draw, comeback]);
    expect(l.get(draw.id)).toContain("Gröna hämtade upp från 6–0 till 6–6");
    expect(l.get(comeback.id)).toContain("Vita vände från 0–2 till vinst");
  });

  it("första målet för säsongen, lagbyte, nolla och största segern", () => {
    const early = [1, 2, 3, 4, 5, 6].map(() => match([["white", "A"], ["green", "B"], ["white", "A"]], ["A", "Pierre"], ["B"]));
    const m = match([["green", "Pierre"], ...Array(5).fill(["green", "B"])] as G[], ["A"], ["B", "Pierre"], { white: "Robert", green: "Dan" });
    const lines = matchStorylines([...early, m]).get(m.id)!;
    expect(lines).toContain("Pierre: första målet för säsongen, i 7:e matchen");
    expect(lines).toContain("Pierre spelade i grönt för första gången för säsongen (6 matcher i vitt före)");
    expect(lines).toContain("Dan: nolla – första nollan för säsongen");
    expect(lines).toContain("Säsongens största seger hittills (0–6)");
  });

  it("säger inget om vanliga matcher och hoppar över matcher mot andra lag", () => {
    const a = quiet(), b = quiet();
    const ext = { ...match([["white", "A"], ["white", "A"], ["white", "A"]], ["A"], []), opponent: "Boden" };
    const l = matchStorylines([a, b, ext]);
    expect(l.get(b.id)).toEqual([]);
    expect(l.has(ext.id)).toBe(false);
  });

  it("ordningstal", () => {
    expect([1, 2, 3, 9, 11, 12, 21, 22, 23].map(ordinal)).toEqual(["1:a", "2:a", "3:e", "9:e", "11:e", "12:e", "21:a", "22:a", "23:e"]);
  });
});
