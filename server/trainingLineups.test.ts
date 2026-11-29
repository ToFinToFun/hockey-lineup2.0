import { describe, expect, it } from "vitest";
import { hasTeam, isDuringTraining, teamOf, trainingsWithoutMatch, unknownGoals, type TrainingInfo } from "./trainingLineups";
import type { KnownEvent } from "./recentEvents";

const tue: KnownEvent = { date: "2026-11-17", time: "22:15", endTime: "23:00", location: "Coop Arena C-Hallen" };
const at = (s: string) => new Date(s);

describe("laget sparas under träningen", () => {
  it("från 15 min före start till 30 min efter slut", () => {
    expect(isDuringTraining(tue, at("2026-11-17T21:59:00"))).toBe(false);
    expect(isDuringTraining(tue, at("2026-11-17T22:00:00"))).toBe(true);
    expect(isDuringTraining(tue, at("2026-11-17T23:30:00"))).toBe(true);
    expect(isDuringTraining(tue, at("2026-11-17T23:31:00"))).toBe(false);
    // Dagen efter (då matchen sparades) – inget skrivs över
    expect(isDuringTraining(tue, at("2026-11-18T13:05:00"))).toBe(false);
  });
  it("utan sluttid: 90 min", () => {
    expect(isDuringTraining({ ...tue, endTime: null }, at("2026-11-18T00:15:00"))).toBe(true);
    expect(isDuringTraining({ ...tue, endTime: null }, at("2026-11-18T00:16:00"))).toBe(false);
  });
  it("bara laget sparas, inte truppen – och ett tomt lag blir inget", () => {
    const doc = {
      teamAName: "VITA", teamBName: "GRÖNA", players: [{ id: "x", name: "Bänken" }],
      lineup: { "team-a-gk-1": { id: "g", name: "Felix Johansson", number: "", position: "MV", isRegistered: true }, "team-b-def-1-1": { id: "j", name: "Jerry Paasovaara", number: "63", position: "B" } },
      setup: { mode: "internal" },
    };
    const t = teamOf(doc as never)!;
    expect(Object.keys(t.lineup)).toEqual(["team-a-gk-1", "team-b-def-1-1"]);
    expect(t.lineup["team-a-gk-1"]).toEqual({ id: "g", name: "Felix Johansson", number: "", position: "MV" });
    expect(JSON.stringify(t)).not.toContain("Bänken");
    expect(teamOf({ lineup: {} })).toBeNull();
    expect(hasTeam(t)).toBe(true);
    expect(hasTeam({ lineup: {} })).toBe(false);
    expect(hasTeam(null)).toBe(false);
  });
});

describe("träningar utan sparad match", () => {
  const now = at("2026-11-29T12:00:00");
  const saved: TrainingInfo[] = [
    { date: "2026-11-17", time: "22:15", endTime: "23:00", location: "Coop Arena C-Hallen", plannedMinutes: 45, team: { lineup: { "team-a-gk-1": { id: "g" } } } },
    { date: "2026-11-19", time: "22:00", endTime: "23:00", location: "Sunderby ishall", plannedMinutes: 60, team: { lineup: { "team-a-gk-1": { id: "g" } } } },
  ];
  const known: KnownEvent[] = [
    { date: "2026-11-24", time: "22:15", endTime: "23:00", location: "Coop Arena C-Hallen" },
    { date: "2026-12-01", time: "22:15", endTime: "23:00", location: "Coop Arena C-Hallen" }, // inte spelad än
    { date: "2026-11-17", time: "22:15", endTime: "23:00", location: "Coop Arena C-Hallen" }, // samma som sparad
  ];
  it("träningar med sparad match (inom 3 h) och kommande träningar tas bort, nyast först", () => {
    const r = trainingsWithoutMatch(saved, known, [at("2026-11-19T22:00:00")], now);
    expect(r.map((t) => `${t.date} ${t.time}`)).toEqual(["2026-11-24 22:15", "2026-11-17 22:15"]);
    expect(r[1].team).not.toBeNull(); // det sparade laget går före det kända evenemanget
    expect(r[0].team).toBeNull();
  });
  it("en match sparad med fel tid samma kväll räknas till träningen", () => {
    expect(trainingsWithoutMatch(saved, [], [at("2026-11-17T22:31:00"), at("2026-11-19T22:00:00")], now)).toEqual([]);
  });
  it("äldre än 60 dagar visas inte", () => {
    expect(trainingsWithoutMatch(saved, [], [], at("2027-02-01T12:00:00"))).toEqual([]);
  });
});

describe("resultat utan målskyttar", () => {
  const lead = (goals: { team: string }[]) => {
    let w = 0, g = 0, whiteTrailed = false, greenTrailed = false;
    for (const x of goals) { if (x.team === "white") w++; else g++; if (w < g) whiteTrailed = true; if (g < w) greenTrailed = true; }
    return { w, g, whiteTrailed, greenTrailed };
  };
  it("rätt antal mål, utan målskytt, och vinnaren ligger aldrig under (ingen påhittad vändning)", () => {
    const r = lead(unknownGoals(9, 6));
    expect([r.w, r.g, r.whiteTrailed]).toEqual([9, 6, false]);
    expect(unknownGoals(9, 6).every((x) => x.scorer === "" && x.timestamp === "")).toBe(true);
    expect(lead(unknownGoals(2, 5)).greenTrailed).toBe(false);
  });
  it("oavgjort: varannan, ingen leder med mer än ett", () => {
    expect(unknownGoals(2, 2).map((x) => x.team)).toEqual(["white", "green", "white", "green"]);
    expect(unknownGoals(0, 0)).toEqual([]);
  });
});
