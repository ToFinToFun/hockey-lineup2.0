import { describe, expect, it } from "vitest";
import { clearSuggestion, nameScore, suggestPlayers } from "./nameMatch";

const players = [
  { id: "1", name: "Karl Anka" },
  { id: "2", name: "Oskar Brännholm Kvenås" },
  { id: "3", name: "Jerry Paasovaara" },
  { id: "4", name: "Johan Sandman" },
  { id: "5", name: "Johan Schols" },
  { id: "6", name: "Simon Johansson", lagetName: "Simon Johansson Berg" },
];

describe("liknande namn från laget.se", () => {
  it("smeknamn, mellannamn och stavfel ger tydliga förslag", () => {
    expect(clearSuggestion(suggestPlayers("Kalle Anka", players))?.id).toBe("1");
    expect(clearSuggestion(suggestPlayers("Oskar Kvenås", players))?.id).toBe("2");
    expect(clearSuggestion(suggestPlayers("Jerry Paasovaar", players))?.id).toBe("3");
    expect(clearSuggestion(suggestPlayers("Simon Johansson-Berg", players))?.id).toBe("6"); // laget.se-namnet
  });
  it("ett helt nytt namn ger inget förval", () => {
    expect(clearSuggestion(suggestPlayers("Pelle Svensson", players))).toBeNull();
    expect(suggestPlayers("Pelle Svensson", players)).toEqual([]);
  });
  it("bara samma förnamn räcker inte, och två lika bra förslag ger inget förval", () => {
    expect(clearSuggestion(suggestPlayers("Johan Svensson", players))).toBeNull();
    expect(nameScore("Johan Sandman", "Johan Schols")).toBeLessThan(0.8);
  });
  it("accenter och versaler spelar ingen roll", () => {
    expect(nameScore("ludwig ryden", "Ludwig Rydén")).toBe(1);
  });
});
