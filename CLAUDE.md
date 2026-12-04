# Regler för den här kodbasen

- **Målens ordning:** `goalHistory` (databasen, Score Tracker, live, API) sparas med det **senaste målet först** (index 0). Behövs tidsordning, första/sista mål eller matchvinnande mål: använd `shared/goalOrder.ts` (`goalsOldestFirst`, `firstGoal`, `lastGoal`, `winningGoalIndex`, `goalsForStorage`). Vänd aldrig själv – `test/goalOrder.test.ts` larmar.
- **Version och deploy:** varje version committas som `vX.Y.Z: …` (taggen sätts automatiskt av GitHub Actions), CHANGELOG.md uppdateras, och `main` pushas även till `production`.
- **Kontrollbilder (test/golden):** fingeravtrycken gäller CI (Ubuntu 24.04). I andra miljöer: jämför före/efter lokalt med `UPDATE_GOLDEN=1` i stället.

# Stålstaden – gemensamt sammanhang

Det här repot är en del av projektet Stålstaden. Det gemensamma – föreningen, de två repona, planerna i `docs/stalstaden/`, den lokala miljön och hur Jerry vill jobba – ligger i repot `ToFinToFun/stalstaden`. Det klonas som föräldramapp med det här repot i `app/` eller `sajt/`, och dess CLAUDE.md läses då automatiskt.

Saknas föräldramappen: klona `ToFinToFun/stalstaden` och lägg repona i `app/` (hockey-lineup2.0) och `sajt/` (stalstadens.se) innan du gör något större.
