import { describe, expect, it } from "vitest";
import { findBalance, slotKind } from "./teamBalance";

// Påhittad prognos: varje spelare har en styrka, lag A:s chans växer med skillnaden
const strength: Record<string, number> = { a1: 3, a2: 2, a3: 1, b1: 1, b2: 1, b3: 0, ga: 1, gb: 1 };
const predict = (s: Record<string, string>) => {
  let d = 0;
  for (const [slot, id] of Object.entries(s)) d += (slot.startsWith("team-a-") ? 1 : -1) * strength[id];
  return 1 / (1 + Math.exp(-d / 2));
};
const slots = {
  "team-a-gk-1": "ga", "team-a-fwd-1-c": "a1", "team-a-fwd-1-lw": "a2", "team-a-def-1-1": "a3",
  "team-b-gk-1": "gb", "team-b-fwd-1-c": "b1", "team-b-fwd-1-lw": "b2", "team-b-def-1-1": "b3",
};

describe("Autodela jämna lag", () => {
  it("platssorter", () => {
    expect(["team-a-gk-1", "team-b-def-2-1", "team-a-fwd-1-c", "team-a-fwd-2-rw"].map(slotKind)).toEqual(["gk", "def", "c", "w"]);
  });

  it("byter på samma sorts plats och kommer närmare 50/50", () => {
    const r = findBalance(slots, new Set(), () => undefined, predict)!;
    expect(r.before).toBeGreaterThan(0.85);
    expect(Math.abs(r.after - 0.5)).toBeLessThan(Math.abs(r.before - 0.5));
    for (const w of r.swaps) expect(slotKind(w.slotA)).toBe(slotKind(w.slotB));
  });

  it("C och A byter aldrig lag", () => {
    const r = findBalance(slots, new Set(["a1"]), () => undefined, predict)!;
    expect(r.swaps.some((w) => w.idA === "a1" || w.idB === "a1")).toBe(false);
  });

  it("lagfärgen hålls om bytet inte ger tillräckligt", () => {
    // Nästan jämnt redan: ett byte vore lite jämnare men flyttar två spelare från sin färg
    const even = { ...strength, a1: 1.1, a2: 1.2, a3: 0, b1: 1, b2: 1, b3: 0 }; // 54 %; bästa bytet ger 51,5 %
    const p = (s: Record<string, string>) => {
      let d = 0;
      for (const [slot, id] of Object.entries(s)) d += (slot.startsWith("team-a-") ? 1 : -1) * even[id];
      return 1 / (1 + Math.exp(-d / 2));
    };
    const home = (id: string) => (id.startsWith("a") || id === "ga" ? "a" : "b") as "a" | "b";
    expect(findBalance(slots, new Set(), home, p)!.swaps).toEqual([]);
    expect(findBalance(slots, new Set(), () => undefined, p)!.swaps.length).toBeGreaterThan(0);
  });
});
