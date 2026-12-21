import { describe, expect, it } from "vitest";
import { trainMatchModel, type ModelMatch } from "./matchModel";
import { predictFromEarlier } from "./matchPredictions";

const OUT = ["def-1-1", "def-1-2", "fwd-1-c", "fwd-1-lw", "fwd-1-rw"];
const team = (t: "a" | "b", ids: string[], gk = `mv-${t}`) =>
  Object.fromEntries([[`team-${t}-gk-1`, { id: gk }], ...ids.map((id, i) => [`team-${t}-${OUT[i]}`, { id }])]);
const A = ["a1", "a2", "a3", "a4", "a5"], B = ["b1", "b2", "b3", "b4", "b5"];
const match = (id: number, diff: number, slots: ModelMatch["slots"]): ModelMatch => ({ id, date: new Date(2026, 8, id), diff, slots, teamAName: "VITA" });
const opts = { minMatches: 5, minPlayerMatches: 3 };
const even = Array.from({ length: 10 }, (_, i) => match(i + 1, i % 2 ? 3 : -3, { ...team("a", A), ...team("b", B) }));

describe("Matchprognosen", () => {
  it("jämna resultat ger nära 50 %, ett lag som brukar vinna ger mer", () => {
    const slots = even[0].slots;
    expect(trainMatchModel(even, opts)!.predict(slots, "VITA")!.whiteWin).toBeCloseTo(0.5, 1);
    const wins = even.map((m) => ({ ...m, diff: 4 }));
    expect(trainMatchModel(wins, opts)!.predict(slots, "VITA")!.whiteWin).toBeGreaterThan(0.6);
  });

  it("lagen kan byta plats i uppställningen utan att chansen ändras", () => {
    const wins = even.map((m) => ({ ...m, diff: 4 }));
    const model = trainMatchModel(wins, opts)!;
    const swapped = { ...team("a", B, "mv-b"), ...team("b", A, "mv-a") };
    expect(model.predict(swapped, "GRÖNA")!.whiteWin).toBeCloseTo(model.predict(even[0].slots, "VITA")!.whiteWin, 10);
  });

  it("en spelare som vinner när han är med höjer chansen, och mer ju mer han spelar", () => {
    // x är med varannan match, och då vinner Vita stort
    const data = Array.from({ length: 20 }, (_, i) => match(i + 1, i % 2 ? 6 : -4, { ...team("a", [i % 2 ? "x" : "y", ...A.slice(1)]), ...team("b", B) }));
    const model = trainMatchModel(data, opts)!;
    const p = (first: string, extraBacks: string[] = []) =>
      model.predict({ ...team("a", [first, ...A.slice(1)]), ...Object.fromEntries(extraBacks.map((id, i) => [`team-a-def-2-${i + 1}`, { id }])), ...team("b", B) }, "VITA")!.whiteWin;
    expect(p("x")).toBeGreaterThan(p("y") + 0.03);
    expect(p("x") - p("y")).toBeGreaterThan(p("x", ["n1", "n2"]) - p("y", ["n1", "n2"])); // 100 % mot 50 % speltid
  });

  it("bygger bara på tidigare matcher, och svarar inte utan underlag eller med ett tomt lag", () => {
    const p = predictFromEarlier(even[7], even);
    expect(p).toEqual(predictFromEarlier({ ...even[7], diff: 9 }, even.map((m) => (m.id >= 8 ? { ...m, diff: 9 } : m))));
    expect(p!.coverage).toBe(1);
    expect(predictFromEarlier(even[3], even)).toBeNull();
    expect(trainMatchModel(even, opts)!.predict(team("a", A), "VITA")).toBeNull();
  });
});
