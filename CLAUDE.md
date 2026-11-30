# Regler för den här kodbasen

- **Målens ordning:** `goalHistory` (databasen, Score Tracker, live, API) sparas med det **senaste målet först** (index 0). Behövs tidsordning, första/sista mål eller matchvinnande mål: använd `shared/goalOrder.ts` (`goalsOldestFirst`, `firstGoal`, `lastGoal`, `winningGoalIndex`, `goalsForStorage`). Vänd aldrig själv – `test/goalOrder.test.ts` larmar.
- **Version och deploy:** varje version committas som `vX.Y.Z: …` (taggen sätts automatiskt av GitHub Actions), CHANGELOG.md uppdateras, och `main` pushas även till `production`.
- **Kontrollbilder (test/golden):** fingeravtrycken gäller CI (Ubuntu 24.04). I andra miljöer: jämför före/efter lokalt med `UPDATE_GOLDEN=1` i stället.

# Stålstaden – sammanhang (flyttat från claude.ai-projektet 2026-11-30)

Det här repot hör till **Stålstadens Sportförening** (Luleå, rekreationsishockey). Ordförande och beställare är Jerry. Planer och beslut från claude.ai-projektet "Stålstaden" ligger i `docs/stalstaden/`. Läs bara det som behövs för uppgiften.

## De två repona

| Del | Repo | Adress |
|---|---|---|
| Appen (Lineup, Score Tracker, Media, aktiviteter, medlemsinloggning) | `ToFinToFun/hockey-lineup2.0` | https://app.stalstadens.se |
| Sajten (publik sajt, register, ansökan, shop, avgifter) | `ToFinToFun/stalstadens.se` | https://stalstadens.se (test: nya.stalstadens.se) |

- Båda körs i Coolify-projektet "Stålstadens SF" på en VPS hos Hetzner. Coolify driftsätter automatiskt från grenen `production`. Databaserna är MySQL 8 med Drizzle.
- Repona pratar med varandra internt via portarna 3100/3101 och `INTEGRATION_KEY` (`docs/stalstaden/plan-integration-app.md`).
- Rör uppgiften båda delarna: klona det andra repot också. Gissa aldrig hur koden där ser ut.

## Läget (2026-11-30)

- Allt i `plan-fokus.md` (inloggning, behörigheter, aktiviteter, notiser, avgifter) är byggt och körs parallellt med laget.se.
- **Styrelsen har sagt ja till flytten.** Ordningen är:
  1. DNS från Simply till Loopia, utan Cloudflare. DNSSEC är påslaget: följ ordningen i `plan-flytt-hemsida.md`, fas 2 punkt 2, exakt.
  2. Sajten byter till stalstadens.se.
  3. E-postinloggning i appen.
  4. Anmälningar och nyheter i appen.
  5. laget.se sägs upp sist.
- Simply-avtalet går ut **2027-03-29**. laget.se ska fungera parallellt tills vidare.
- Fakta om föreningen (org.nr, avgifter, verksamhetsår) står i `docs/stalstaden/sajt-och-forening.md`.

## Hur Jerry vill jobba

- Svara **kort och rakt, på svenska**.
- **Diskutera först** när något är stort eller oklart. Ge ett rekommenderat alternativ, inte många oprioriterade.
- **Fråga i stället för att gissa.** Hitta aldrig på adresser, URL:er, belopp eller andra värden.
- **Vidga inte uppdraget.** Ändra bara det som efterfrågats. Fråga först om du vill göra mer.
- **Bygg klart och testa hela flöden själv** innan du säger att något är klart.
- **Samla småfixar** (texter och liknande) till nästa större version. Pusha dem inte var för sig.
- **En källa för föreningsuppgifter:** hämta dem från sajtens inställningar, hårdkoda aldrig. Standardvärden i appen ska vara variabler per klubb.
- Använd **officiella källor** (leverantörens dokumentation, avtal) före aggregatorer.
- Skriv **tider i 24-timmarsformat**. Appen använder NHL-förkortningar (GP, G, A, P, GAA, TOI; G/D/C/LW/RW, IB). Allt annat på svenska.
- Hemligheter ligger i Coolifys miljövariabler. De ska aldrig in i git.
- **Håll dokumenten aktuella:** när ett beslut fattas eller en plan ändras, uppdatera rätt fil i `docs/stalstaden/` i samma commit. Dokument som finns i båda repona uppdateras i båda.
