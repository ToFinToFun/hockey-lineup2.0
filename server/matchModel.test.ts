import { describe, expect, it } from "vitest";
import { trainMatchModel, type ModelMatch } from "./matchModel";
import { predictFromEarlier } from "./matchPredictions";

const OUT = ["def-1-1", "def-1-2", "fwd-1-c", "fwd-1-lw", "fwd-1-rw"];
const team = (t: "a" | "b", ids: string[], gk: string | null = `mv-${t}`) =>
  Object.fromEntries([...(gk ? [[`team-${t}-gk-1`, { id: gk }]] : []), ...ids.map((id, i) => [`team-${t}-${OUT[i]}`, { id }])]);
const A = ["a1", "a2", "a3", "a4", "a5"], B = ["b1", "b2", "b3", "b4", "b5"];
const goals = (id: string, n: number) => Array.from({ length: n }, () => ({ scorerId: id }));
/** a3 (skytten) gör fyra mål per match, alla andra ett var */
const season: ModelMatch[] = Array.from({ length: 10 }, (_, i) => ({
  id: i + 1, date: new Date(2026, 8, i + 1), white: 8, green: 5, teamAName: "VITA",
  slots: { ...team("a", A), ...team("b", B) },
  goals: [...goals("a3", 4), ...["a1", "a2", "a4", "a5", ...B].flatMap((id) => goals(id, 1))],
}));
const opts = { minMatches: 5, minPlayerMatches: 3 };
const model = trainMatchModel(season, opts)!;
const win = (a: Parameters<typeof model.predict>[0]) => model.predict(a, "VITA")!.whiteWin;

describe("Matchprognosen", () => {
  it("laget med skytten är favorit, och byter skytten lag följer favoritskapet med", () => {
    expect(win(season[0].slots)).toBeGreaterThan(0.6);
    const swapped = { ...team("a", ["a1", "a2", "b3", "a4", "a5"]), ...team("b", ["b1", "b2", "a3", "b4", "b5"]) };
    expect(win(swapped)).toBeLessThan(0.45);
  });

  it("lagfärgen spelar ingen roll: samma lag på andra sidan ger omvänd chans", () => {
    const other = model.predict({ ...team("a", B, "mv-b"), ...team("b", A, "mv-a") }, "VITA")!;
    expect(other.whiteWin).toBeCloseTo(1 - win(season[0].slots), 5);
    // Lagen på andra sidan i uppställningen men med samma färg: samma chans
    expect(model.predict({ ...team("a", B, "mv-b"), ...team("b", A, "mv-a") }, "GRÖNA")!.whiteWin).toBeCloseTo(win(season[0].slots), 5);
  });

  it("halva speltiden ger mindre utslag än hela", () => {
    const more = { "team-a-fwd-2-c": { id: "n1" }, "team-a-fwd-2-lw": { id: "n2" }, "team-a-fwd-2-rw": { id: "n3" } };
    const full = win(season[0].slots) - win({ ...season[0].slots, "team-a-fwd-1-c": { id: "n0" } });
    const half = win({ ...season[0].slots, ...more }) - win({ ...season[0].slots, ...more, "team-a-fwd-1-c": { id: "n0" } });
    expect(half).toBeGreaterThan(0);
    expect(half).toBeLessThan(full * 0.8);
  });

  it("assist räknas också: en framspelare gör laget bättre", () => {
    const passes = Array.from({ length: 3 }, () => ({ scorerId: "a3", assistId: "a4" }));
    const m = trainMatchModel(season.map((x) => ({ ...x, goals: [...x.goals.slice(3), ...passes] })), opts)!;
    const without = m.predict({ ...season[0].slots, "team-a-fwd-1-lw": { id: "ny" } }, "VITA")!.whiteWin;
    expect(m.predict(season[0].slots, "VITA")!.whiteWin).toBeGreaterThan(without + 0.03);
  });

  it("en back som släpper in mindre än laget brukar gör motståndarnas chans mindre", () => {
    // a1 spelar varannan match; då släpper Vita in 2 mål i stället för 8
    const alt = season.map((x, i) => ({ ...x, green: i % 2 ? 8 : 2, slots: { ...team("a", [i % 2 ? "a9" : "a1", ...A.slice(1)]), ...team("b", B) } }));
    const m = trainMatchModel(alt, opts)!;
    const goalsWith = (id: string) => m.predict({ ...team("a", [id, ...A.slice(1)]), ...team("b", B) }, "VITA")!.greenGoals;
    expect(goalsWith("a1")).toBeLessThan(goalsWith("a9"));
  });

  it("att bara tappa skytten är sämre än att få en vanlig center tillbaka", () => {
    const row = (t: "a" | "b", n: number, c: string) => ({ [`team-${t}-fwd-${n}-c`]: { id: c }, [`team-${t}-fwd-${n}-lw`]: { id: `${t}l${n}` }, [`team-${t}-fwd-${n}-rw`]: { id: `${t}r${n}` } });
    const backs = (t: "a" | "b") => ({ [`team-${t}-def-1-1`]: { id: `${t}d1` }, [`team-${t}-def-1-2`]: { id: `${t}d2` } });
    const lines = (a1: string, b1: string) => ({ ...backs("a"), ...backs("b"), ...row("a", 1, a1), ...row("a", 2, "ac2"), ...row("b", 1, b1), ...row("b", 2, "bc2") });
    const ids = [...new Set(Object.values(lines("star", "bc1")).map((p) => p.id))].filter((id) => id !== "star");
    const m = trainMatchModel(season.map((x) => ({ ...x, slots: lines("star", "bc1"), goals: [...goals("star", 4), ...ids.flatMap((id) => goals(id, 1))] })), opts)!;
    const chance = (s: Parameters<typeof m.predict>[0]) => m.predict(s, "VITA")!.whiteWin;
    const moved: Record<string, { id: string }> = { ...lines("star", "bc1"), "team-b-fwd-3-c": { id: "star" } };
    delete moved["team-a-fwd-1-c"];
    const now = chance(lines("star", "bc1")), swapped = chance(lines("bc1", "star"));
    expect(swapped).toBeLessThan(now);
    expect(chance(moved)).toBeLessThan(now - 0.05);
    // Samma lag utan skytten: en ersättare ska alltid vara bättre än ingen
    const alone: Record<string, { id: string }> = { ...lines("bc1", "ny") };
    const replaced = chance(alone);
    delete alone["team-a-fwd-1-c"];
    expect(chance(alone)).toBeLessThan(replaced);
  });

  it("tom målvaktsplats räknas som en genomsnittlig målvakt", () => {
    const empty = win({ ...team("a", A, null), ...team("b", B) });
    expect(empty).toBeCloseTo(win({ ...team("a", A, "ny"), ...team("b", B) }), 10);
    expect(Math.abs(empty - win(season[0].slots))).toBeLessThan(0.05);
  });

  it("bygger bara på tidigare matcher, och svarar inte utan underlag eller med ett tomt lag", () => {
    const p = predictFromEarlier(season[7], season);
    expect(p).toEqual(predictFromEarlier(season[7], season.map((m) => (m.id >= 8 ? { ...m, white: 0, goals: goals("b1", 20) } : m))));
    expect(p!.coverage).toBe(1);
    expect(predictFromEarlier(season[3], season)).toBeNull();
    expect(model.predict(team("a", A), "VITA")).toBeNull();
  });
});
