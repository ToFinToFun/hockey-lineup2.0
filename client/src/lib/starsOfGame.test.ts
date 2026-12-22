import { describe, expect, it } from "vitest";
import { starCandidates, autoStars, weightedStars, starLine, goalkeeperGoals, starCounts } from "./starsOfGame";

const lineup = {
  teamAName: "VITA",
  lineup: {
    "team-a-gk-1": { id: "gkW", name: "Linus Carbin" },
    "team-a-fwd-1-lw": { id: "p1", name: "Jerry Paasovaara", number: "63" },
    "team-a-def-1-1": { id: "p2", name: "Hampus Bergman" },
    "team-b-gk-1": { id: "gkG", name: "Robert Romanowski" },
    "team-b-fwd-1-c": { id: "p3", name: "Teddie Storm" },
  },
};

describe("Stars of the Game", () => {
  it("poäng, matchvinnande mål och målvakt med hållen nolla", () => {
    const goals = [
      { team: "white" as const, scorer: "Jerry Paasovaara #63", scorerId: "p1" },
      { team: "white" as const, scorer: "Hampus Bergman", assist: "Jerry Paasovaara #63", assistId: "p1" },
    ];
    const c = starCandidates({ teamWhiteScore: 2, teamGreenScore: 0, goalHistory: goals, lineup });
    const stars = autoStars(c, 1);
    // Hållen nolla = ★★★; Hampus GWG (8 p); förlorande målvakt med 2 insläppta (2,1 mål = 6,3 p)
    // går före Jerry med 1 mål + 1 assist i vinst (6 p)
    expect(stars).toEqual(["gkW", "p2", "gkG"]);
    const p1 = c.find((x) => x.key === "p1")!;
    expect(starLine(p1)).toBe("Jerry Paasovaara #63 (LW) 1G 1A 2P");
    // Hampus gjorde 1–0 = matchvinnande (slutet 2–0) och får dubbla poäng
    const p2 = c.find((x) => x.key === "p2")!;
    expect(p2.gwg).toBe(true);
    expect(starLine(p2, { position: false })).toBe("Hampus Bergman 1G 0A 1P GWG");
    expect(starLine(p1, { position: false, stats: false })).toBe("Jerry Paasovaara #63");
    expect(starLine(c.find((x) => x.key === "gkW")!)).toBe("Linus Carbin (G) 0 GA");
    expect(starLine(c.find((x) => x.key === "gkG")!)).toBe("Robert Romanowski (G) 2 GA");
  });

  it("fyller på med slumpade spelare, samma slump för samma match", () => {
    const c = starCandidates({ teamWhiteScore: 1, teamGreenScore: 1, goalHistory: [], lineup });
    expect(autoStars(c, 7)).toHaveLength(3);
    expect(autoStars(c, 7)).toEqual(autoStars(c, 7));
  });

  it("målskytt utanför uppställningen blir kandidat", () => {
    const c = starCandidates({ teamWhiteScore: 1, teamGreenScore: 0, goalHistory: [{ team: "white", scorer: "Gäst Spelare" }], lineup });
    expect(c.find((x) => x.name === "Gäst Spelare")?.goals).toBe(1);
  });
});


describe("namn och nummer", () => {
  it("nummer från uppställningen; utan nummer inget # (inte heller ett ensamt #)", () => {
    const lineup2 = { teamAName: "VITA", lineup: {
      "team-a-fwd-1-c": { id: "n1", name: "Med Nummer", number: "12" },
      "team-a-fwd-1-lw": { id: "n2", name: "Utan Nummer", number: "" },
    } };
    const c = starCandidates({ teamWhiteScore: 2, teamGreenScore: 0, lineup: lineup2, goalHistory: [
      { team: "white", scorer: "Utan Nummer #", scorerId: "n2" },
      { team: "white", scorer: "Gäst #7" },
    ] });
    expect(starLine(c.find((x) => x.key === "n1")!, { position: false, stats: false })).toBe("Med Nummer #12");
    expect(starLine(c.find((x) => x.key === "n2")!, { position: false, stats: false })).toBe("Utan Nummer");
    const guest = c.find((x) => x.name === "Gäst")!;
    expect(guest.number).toBe("7");
  });

  it("målvakt: insläppta räknas som gjorda mål, lite mer värt än samma antal mål", () => {
    expect([1, 2, 3, 4, 7].map(goalkeeperGoals)).toEqual([3.1, 2.1, 1.1, 0, 0].map((x) => expect.closeTo(x, 5)));
    const one = (n: number) => Array.from({ length: n }, () => ({ team: "white" as const, scorer: "Jerry Paasovaara #63", scorerId: "p1" }));
    // Vita vinner n–3 … målvakten (3 insläppta) mot en utespelare med 1 mål i en förlust/vinst
    for (const [ga, goals] of [[3, 1], [2, 2], [1, 3]] as const) {
      const green = Array.from({ length: ga }, () => ({ team: "green" as const, scorer: "Teddie Storm", scorerId: "p3" }));
      // Vita (gkW) vinner med 9 mål från olika håll – jämför gkW med Teddie som gjorde `ga` mål i förlust? Enklare: jämför poängen direkt
      const c = starCandidates({ teamWhiteScore: 9, teamGreenScore: ga, goalHistory: [...green, ...one(9)], lineup });
      const gk = c.find((x) => x.key === "gkW")!;
      expect(gk.score).toBeCloseTo(1 + 3 * (4.1 - ga), 5);
      // Lite mer än en utespelare i vinnande lag med samma antal mål (utan GWG)
      expect(gk.score).toBeGreaterThan(goals * 3 + 1);
    }
  });

  it("hållen nolla ger alltid ★★★, och vid två nollor avgör slumpen (samma för samma match)", () => {
    const goals = [1, 2, 3].map(() => ({ team: "white" as const, scorer: "Jerry Paasovaara #63", scorerId: "p1" }));
    const c = starCandidates({ teamWhiteScore: 3, teamGreenScore: 0, goalHistory: goals, lineup });
    expect(autoStars(c, 5)[0]).toBe("gkW"); // före hattricket
  });

  it("två nollor: båda målvakterna ★★★, ingen annan automatiskt; en tredje vald för hand får ★", () => {
    const zero = starCandidates({ teamWhiteScore: 0, teamGreenScore: 0, goalHistory: [], lineup });
    const auto = autoStars(zero, 11);
    expect([...auto].sort()).toEqual(["gkG", "gkW"]);
    const pick = (keys: string[]) => keys.map((k) => zero.find((c) => c.key === k)!);
    expect(starCounts(pick(auto))).toEqual([3, 3]);
    expect(starCounts(pick([...auto, "p1"]))).toEqual([3, 3, 1]);
    // Vanlig match: 3, 2, 1
    const c = starCandidates({ teamWhiteScore: 1, teamGreenScore: 0, goalHistory: [{ team: "white", scorer: "Jerry Paasovaara #63", scorerId: "p1" }], lineup });
    expect(starCounts(pick.call(null, []) as never)).toEqual([]);
    expect(starCounts(autoStars(c, 1).map((k) => c.find((x) => x.key === k)!))).toEqual([3, 2, 1]);
  });
});

describe("Viktade stjärnor", () => {
  // 3–2 till Vita: p1 gör 2 mål (6 p + vinst), p2 1 mål (GWG? nej), p3 2 mål för Gröna
  const goals = [
    { team: "white" as const, scorer: "Jerry Paasovaara #63", scorerId: "p1" },
    { team: "green" as const, scorer: "Teddie Storm", scorerId: "p3" },
    { team: "white" as const, scorer: "Hampus Bergman", scorerId: "p2" },
    { team: "green" as const, scorer: "Teddie Storm", scorerId: "p3" },
    { team: "white" as const, scorer: "Jerry Paasovaara #63", scorerId: "p1" },
  ];
  const c = starCandidates({ teamWhiteScore: 3, teamGreenScore: 2, goalHistory: goals, lineup });

  it("utan historik blir det som automatiskt", () => {
    expect(weightedStars(c, 5, {})).toEqual(autoStars(c, 5));
  });

  it("den som brukar få höga poäng får det svårare", () => {
    const auto = autoStars(c, 5);
    const top = auto[0];
    const w = weightedStars(c, 5, { [top]: 40 });
    expect(w[0]).not.toBe(top);
  });

  it("hållen nolla ger fortfarande ★★★", () => {
    const sh = starCandidates({ teamWhiteScore: 1, teamGreenScore: 0, goalHistory: [{ team: "white" as const, scorer: "Hampus Bergman", scorerId: "p2" }], lineup });
    expect(weightedStars(sh, 1, { gkW: 50 })[0]).toBe("gkW");
  });
});
