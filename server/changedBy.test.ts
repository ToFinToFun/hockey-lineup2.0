import { describe, expect, it } from "vitest";
import { changedByName, shortName } from "./changedBy";

const s = (x: object) => ({ role: "admin", expiresAt: 0, ...x }) as never;

describe("Ändrad av", () => {
  it("visar styrelsen, länkens namn eller Claude", async () => {
    expect(await changedByName(s({ via: "password" }), null)).toBe("Styrelsen");
    expect(await changedByName(s({ via: "link", linkName: "Tränarna" }), null)).toBe("Tränarna");
    expect(await changedByName(s({ via: "claude" }), null)).toBe("Claude");
  });
  it("kortar medlemmens namn", () => {
    expect(shortName("Anna Berg Lund")).toBe("Anna B");
    expect(shortName("Anna")).toBe("Anna");
  });
});
