import { describe, expect, it } from "vitest";
import { isSamePlayer } from "./goalPeople";

describe("målskytt och assist", () => {
  it("samma namn är samma spelare", () => {
    expect(isSamePlayer({ label: "Kalle Anka #12" }, { label: " kalle anka #12" })).toBe(true);
  });
  it("olika namn är olika spelare", () => {
    expect(isSamePlayer({ label: "Kalle Anka #12" }, { label: "Kajsa Anka #13" })).toBe(false);
  });
  it("tomt fält krockar aldrig", () => {
    expect(isSamePlayer({ label: "" }, { label: "" })).toBe(false);
    expect(isSamePlayer({}, { label: "Kalle Anka" })).toBe(false);
  });
  it("spelar-ID går före namn", () => {
    expect(isSamePlayer({ label: "Kalle", id: "1" }, { label: "Karl Anka", id: "1" })).toBe(true);
    expect(isSamePlayer({ label: "Kalle", id: "1" }, { label: "Kalle", id: "2" })).toBe(false);
  });
});
