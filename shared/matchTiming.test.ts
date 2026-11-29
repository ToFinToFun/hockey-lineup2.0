import { describe, expect, it } from "vitest";
import { resolveMatchStart, resolveMatchStartFromGoals, matchName, elapsedMinutes } from "./matchTiming";

describe("matchens starttid och namn", () => {
  const ev = { eventDate: "2026-09-29", eventTime: "22:15" };
  it("träningstiden används – även när Avsluta trycks efter midnatt", () => {
    const r = resolveMatchStart(ev, null, new Date(2026, 8, 30, 0, 40));
    expect(r.source).toBe("event");
    expect(matchName(r.start, 3, 2)).toBe("26-09-29 Tisdag 22:15 3-2");
  });
  it("evenemang för långt bort → första målet eller uppskattning", () => {
    const now = new Date(2026, 8, 29, 21, 10);
    expect(resolveMatchStart({ eventDate: "2026-10-01", eventTime: "20:00" }, null, now).source).toBe("estimate");
    expect(matchName(resolveMatchStart(null, null, now).start, 0, 0)).toBe("26-09-29 Tisdag 20:00 0-0");
    expect(resolveMatchStart(null, new Date(2026, 8, 29, 20, 7).toISOString(), now).source).toBe("goal");
  });
  it("Avsluta dagen efter: tiden räknas från första målet, inte från när matchen sparas", () => {
    const tue = { eventDate: "2026-11-17", eventTime: "22:15" };
    const firstGoal = new Date(2026, 10, 17, 22, 31).toISOString();
    const nextDay = new Date(2026, 10, 18, 13, 5);
    const r = resolveMatchStartFromGoals(tue, firstGoal, nextDay);
    expect(r.source).toBe("event");
    expect(matchName(r.start, 9, 6)).toBe("26-11-17 Tisdag 22:15 9-6");
    // Ingen träning känd (t.ex. offline): första målets tid, aldrig "onsdag 12:00"
    const g = resolveMatchStartFromGoals(null, firstGoal, nextDay);
    expect(g.source).toBe("goal");
    expect(matchName(g.start, 9, 6)).toBe("26-11-17 Tisdag 22:31 9-6");
    // Nästa träning (torsdag) passar inte en match som började på tisdagen
    expect(resolveMatchStartFromGoals({ eventDate: "2026-11-19", eventTime: "22:00" }, firstGoal, nextDay).source).toBe("goal");
  });
  it("uppskattningen efter midnatt får rätt dag", () => {
    const r = resolveMatchStart(null, null, new Date(2026, 8, 30, 0, 20));
    expect(matchName(r.start, 1, 1)).toBe("26-09-29 Tisdag 23:00 1-1");
  });
  it("minuter in i matchen, även över midnatt", () => {
    const start = new Date(2026, 8, 29, 22, 15);
    expect(elapsedMinutes("22:27:40", start)).toBe(12);
    expect(elapsedMinutes("00:05:00", start)).toBe(110);
    expect(elapsedMinutes("21:00:00", start)).toBeNull();
    expect(elapsedMinutes(undefined, start)).toBeNull();
  });
});

import { eventLocationFor } from "./matchTiming";

describe("platsen från laget.se på matchen", () => {
  const ev = { eventDate: "2026-10-01", eventTime: "20:00", eventLocation: "Coop Arena C-Hallen" };
  it("samma kväll (även när starttiden kom från första målet eller efter midnatt)", () => {
    expect(eventLocationFor(ev, new Date(2026, 9, 1, 20, 12))).toBe("Coop Arena C-Hallen");
    expect(eventLocationFor(ev, new Date(2026, 9, 2, 0, 30))).toBe("Coop Arena C-Hallen");
  });
  it("inte för en match en annan dag eller utan plats", () => {
    expect(eventLocationFor(ev, new Date(2026, 9, 3, 20, 0))).toBeUndefined();
    expect(eventLocationFor({ ...ev, eventLocation: "" }, new Date(2026, 9, 1, 20, 0))).toBeUndefined();
    expect(eventLocationFor(null, new Date())).toBeUndefined();
  });
});

import { trainingMinutes } from "./matchTiming";

describe("matchtid från träningen", () => {
  it("längd från start och slut, även över midnatt", () => {
    expect(trainingMinutes("22:15", "23:00")).toBe(45);
    expect(trainingMinutes("20:00", "21:30")).toBe(90);
    expect(trainingMinutes("23:30", "00:30")).toBe(60);
  });
  it("orimligt eller saknas → null", () => {
    expect(trainingMinutes("20:00", "20:05")).toBeNull();
    expect(trainingMinutes("20:00", undefined)).toBeNull();
  });
});

import { plannedMinutesFor } from "./matchTiming";

describe("utsatt matchlängd", () => {
  it("träningens längd samma kväll, annars ingen", () => {
    const ev = { eventDate: "2026-10-01", eventTime: "20:00", eventEndTime: "21:30" };
    expect(plannedMinutesFor(ev, new Date(2026, 9, 1, 20, 5))).toBe(90);
    expect(plannedMinutesFor(ev, new Date(2026, 9, 3, 20, 0))).toBeUndefined();
    expect(plannedMinutesFor({ eventDate: "2026-10-01", eventTime: "20:00" }, new Date(2026, 9, 1, 20, 0))).toBeUndefined();
  });
});

import { movedMatchTime, isAutoMatchName, localDateString } from "./matchTiming";

describe("ny dag och tid för en sparad match", () => {
  // Sparades dagen efter: onsdag 12:00, slut 13:05
  const orig = { start: new Date(2026, 10, 18, 12, 0), end: new Date(2026, 10, 18, 13, 5), createdAt: new Date(2026, 10, 18, 13, 5) };
  it("byter dag och tid, sluttiden flyttas lika mycket", () => {
    const r = movedMatchTime(orig, "2026-11-17", "22:15");
    expect(matchName(r.start, 9, 6)).toBe("26-11-17 Tisdag 22:15 9-6");
    expect(r.end).toEqual(new Date(2026, 10, 17, 23, 20));
    expect(localDateString(r.start)).toBe("2026-11-17");
  });
  it("bara dagen ändras: klockslaget består", () => {
    expect(matchName(movedMatchTime(orig, "2026-11-17", null).start, 1, 0)).toBe("26-11-17 Tisdag 12:00 1-0");
  });
  it("okänd starttid (första målet) förblir okänd när bara dagen ändras", () => {
    const o = { ...orig, start: new Date(2026, 10, 18, 22, 31, 17) };
    expect(movedMatchTime(o, "2026-11-17", null).start.getSeconds()).toBe(17);
    expect(movedMatchTime(o, null, "22:15").start.getSeconds()).toBe(0);
  });
  it("känner igen automatiska namn", () => {
    expect(isAutoMatchName("26-11-18 Onsdag 12:00 9-6")).toBe(true);
    expect(isAutoMatchName("Finalen")).toBe(false);
  });
});
