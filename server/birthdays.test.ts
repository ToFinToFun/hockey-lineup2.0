import { describe, expect, it } from "vitest";
import { birthdayIdsOn, saveBirthdays } from "./birthdays";

describe.skipIf(!process.env.DATABASE_URL)("födelsedagar", () => {
  it("svarar bara för datum nära i tiden och firar 29 feb den 28 feb", async () => {
    await saveBirthdays({ "p-a": "12-24", "p-b": "02-29", "p-c": "13-99x" } as Record<string, string>);
    const now = new Date("2026-12-20T12:00:00Z");
    expect(await birthdayIdsOn("2026-12-24", now)).toEqual(["p-a"]);
    expect(await birthdayIdsOn("2026-12-25", now)).toEqual([]);
    expect(await birthdayIdsOn("2027-06-24", now)).toEqual([]); // för långt fram
    const feb = new Date("2027-02-20T12:00:00Z");
    expect(await birthdayIdsOn("2027-02-28", feb)).toEqual(["p-b"]); // 2027 är inte skottår
    await saveBirthdays({});
  });
});
