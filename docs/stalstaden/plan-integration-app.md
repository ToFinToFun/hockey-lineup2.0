# Integration sajt ↔ app – plan

Påbörjad 2026-10-14. Status 2026-10-15: **steg 1–5 byggda** – sajten v0.10.0, appen v2.85.0→v2.86.0. Sponsorsynken och lag/positioner är på (Jerry). Spelare: Jerry kopplar i guiden (skuggläge) och slår sedan på (På = medlemsmarkering + fältsynk). Nästa: steg 6, statistik till registret. Sajten = stalstadens.se (repo `ToFinToFun/stalstadens.se`), appen = app.stalstadens.se (repo `ToFinToFun/hockey-lineup2.0`). Båda körs i Coolify på samma Hetzner-server.

**Mål:** sponsorer och spelare hanteras på ett ställe och syns överallt. Robust (tål att ena sidan är nere), så internt som möjligt och skalbart (appen kan bli generell för fler klubbar).

## 1. Grund (gäller allt)

- **Internt nätverk:** båda tjänsterna i samma Docker-nätverk i Coolify. Integrationen går på en **separat intern port** som inte exponeras via Traefik – den går inte att nå från internet.
- **Delad nyckel** (`INTEGRATION_KEY`) som miljövariabel i båda tjänsterna. Kan bytas utan driftstopp (två giltiga nycklar under bytet).
- **Signal + avstämning:** den som ändrar säger till direkt (inom sekunder); en avstämning var 5:e minut fångar det som missats.
- **Synkstatus** i båda adminvyerna. **Av/skugga/på per område** – båda kan köra fristående.
- **Versionerat API** (`/internal/v1/…`). Inga Stålstaden-specifika antaganden i kontraktet.
- **Minsta möjliga data:** appen får aldrig personnummer, e-post, telefon eller avgifter.

## 2. Sponsorer

- **Sajten äger sponsorerna.** Per sponsor under Sponsorer → **I appen**: *Kort namn*, *Ta bort vit bakgrund*, *Gör loggan vit* – med förhandsvisning på mörk bakgrund.
- Appen hämtar hela listan när sajten säger till och var 5:e minut; loggor sparas i appen. Raderad/inaktiv på sajten → **pausas** i appen, tas aldrig bort.
- Ihopparning (en gång) i skuggläge (`sponsors.siteId`). När synken är på är appens sponsorsida skrivskyddad.
- Namnbyte följer med till registrerade mål. Sajtens sponsorlista visar appens räknare (mål, lagnyheter, videor) per säsong.

## 3. Spelare

### Modell
- **Registret innehåller bara medlemmar.** Antingen finns man i listan eller inte (avgiften kan vara obetald). Den som slutar raderas (papperskorg 30 dagar). Inga statusar vilande/avslutad, ingen kö-markering på medlemmar.
- **Länk:** `members.app_player_id` på sajten och `players.externalId` (= medlemmens id) i appen.
- **Alla medlemmar ska finnas som spelare i appen och alltid i truppen.** Saknas spelaren skapas den.
- **Ingenting tas bort automatiskt i appen.** Okopplade spelare kan tas bort i appen om de saknar matcher; har de matcher inaktiveras eller slås de ihop. Kopplade spelare kan inte tas bort, inaktiveras eller tas ur truppen.
- **Medlem i appen (vitt/grått namn i Lineup):** kopplad = medlem; allt annat grått. Bara i Lineup för inloggade.

### Flöden
- **Guiden Koppla spelare** (styrelsen): förslag per medlem (★ säkert/förvalt, ? osäkert), välj spelare, skapa ny eller ingen; fält som skiljer väljs per fält (förvalt: appens). Flikar: Att koppla, Kopplade, Bara i appen.
- **Ansökan / Ny medlem:** *"Ja, det är Kalle Anka #17 (Gröna, F, senast spelat …)" / "Nej – skapa en ny spelare"*. Ja hämtar lag, position, roll och tröjnummer från appen.
- **Köande ansökan:** kryssrutan *"Om aktiviteten ishockey är full vill jag stå i kö och bli kontaktad när det finns plats. Mina uppgifter sparas då tills ansökan hanteras och raderas inte automatiskt."* Bara då kan styrelsen välja **Sätt i kö (fullt)**. Köande raderas aldrig automatiskt. Flikar: Nya, Köande, Hanterade.
- **Tidigare medlem som kommer tillbaka** kopplas till sin gamla spelare via frågan – historiken följer med.
- **Slå ihop i appen:** kopplingen följer med; sajten följer efter automatiskt.
- **Medlem raderas:** hamnar i **papperskorgen** (Medlemmar → Papperskorg) i 30 dagar med alla uppgifter, avgifter och kopplingen; **Återställ** kopplar tillbaka till samma spelare. Under tiden är spelaren okopplad (grå). Efter 30 dagar raderas den automatiskt.

### Vem äger vad (när Spelare = På)

| Uppgift | Ägs av |
| --- | --- |
| Medlemskap | Registret → appen |
| **Namn** | **Registret** (låst i appen överallt: Spelare, Lineup) |
| **Tröjnummer** | **Registret** (låst i appen överallt) |
| Lag, position, alternativ position, roll (C, A, –) | Båda håll; senaste ändring vinner. Loggas i Synkstatus → Spelare. |
| Begreppen (lagens/positionernas namn, förkortning, färg) | Appen → registret |
| Närvaro och spelade positioner per säsong | Appen → registret (steg 6) |

- **OBS vid påslag:** avstämningen ger appen registrets namn och tröjnummer. Smeknamn/annan ordning i appen ersätts av registrets namn.

## 4. Steg (ett i taget)

1. **Grund** — klart 2026-10-15.
2. **Sponsorer** — klart 2026-10-15, påslaget.
3. **Begrepp: lag och positioner** — klart 2026-10-15, påslaget.
4. **Spelarlänk** — byggt 2026-10-15. Kvar för Jerry: koppla alla i guiden (skuggläge).
5. **Fältsynk** — byggt 2026-10-15 (sajten v0.10.0, appen v2.86.0). Gäller när Spelare = På.
6. **Statistik till registret:** närvaro och spelade positioner per säsong.

### Byggt – teknik

- **Steg 1:** sajten intern port 3100, appen 3101; Coolify-alias `stalstadens-web` / `stalstaden-app`; `INTEGRATION_KEY`, `APP_INTERNAL_URL=http://stalstaden-app:3101`, `SITE_INTERNAL_URL=http://stalstadens-web:3100`. Nyckelbyte: `INTEGRATION_KEY_PREVIOUS`.
- **Steg 2:** sajten `server/integration/sponsors.ts` (0011); appen `server/sponsorSync.ts` (0028).
- **Steg 3:** sajten `shared/terms.ts`, `server/terms.ts` (0012); appen `GET /internal/v1/terms`, `shared/positions.ts`.
- **Steg 4:** sajten `members.app_player_id` (0013), `shared/playerMatch.ts`, `shared/playerFields.ts`, `server/players.ts`, admin Koppla spelare; appen `server/playerLink.ts`, grått namn (`client/src/lib/memberMarking.tsx`), *Ta bort spelaren* för okopplade utan matcher. Registret bara medlemmar + köande ansökningar (0014).
- **Steg 5:** sajten `pushMemberToApp` (vid varje sparning), `receiveFromApp` (`POST /internal/v1/players/changed`), `reconcileFields` (var 5:e minut, tidsstämplar avgör för lag/position/roll), logg i audit (`sync_app_to_register`, `sync_register_to_app`) visas i Synkstatus. Appen: `setPlayerChangeHook` i `playersDb` (säger till sajten), låsning av namn/nummer/aktiv för kopplade (`guardRegisterFields`, Lineup `registerLinked`, `lineupSync` ignorerar namn/nummer och ta-bort för kopplade).
- **Samma push:** papperskorg (`deleted_members`, 0015; restore/purge-routes, gallring efter 30 dagar), Laget.se som kryssruta ("✓"; gamla fritextvärden flyttades till kommentaren, 0016), kö-texten i formuläret, två meningar i integritetspolicyn (0016, bara de meningarna).
- Testat lokalt med båda servrarna: namn/tröjnr/lag registret → appen, lag/position/roll appen → registret, låsningar i appen (namn, nummer, inaktivera, Lineup ta bort/byt namn), avstämning åt båda håll, papperskorg med avgifter och återkoppling, konverteringar.

## 5. Beslut

- 2026-10-14: sponsorer bara på sajten; visningar tillbaka till sajten.
- 2026-10-14: gammal medlem som kommer tillbaka får nytt medlemsnummer.
- 2026-10-14: lag, position, alternativ position och roll synkas åt båda håll när spelaren är kopplad. Roll = C, A eller –.
- 2026-10-14: lagens och positionernas namn, förkortning och färg kommer från appen.
- 2026-10-14: från appen till registret: närvaro och spelade positioner per säsong.
- 2026-10-14: kopplingen spelare ↔ medlem bekräftas i registret. Appen kan inte se eller söka i registret.
- 2026-10-14: varje område går via skuggläge innan det slås på.
- 2026-10-15: sponsorer styrs bara från sajten; Kort namn (appen); slogan synkas inte. Loggan för appen ställs in på sajten.
- 2026-10-15: visningar tillbaka = appens räknare (mål, lagnyheter, videor). Inga egna visningar på sajten, ingen livesida.
- 2026-10-15: **appen är facit för lag och positioner** (Vita, Gröna, Waivers; F inte FW; saknar lag → Waivers, saknar position → IB).
- 2026-10-15: alla i registret ska finnas i appen och alltid i truppen; inget tas bort automatiskt i appen; okopplade kan tas bort där.
- 2026-10-15: medlem i appen = kopplad till registret (inte betald avgift). Grått namn bara i Lineup.
- 2026-10-15: **registret innehåller bara medlemmar**; den som slutar raderas. Köande ansökan med sökandes samtycke.
- 2026-10-15: **namn och tröjnummer ägs av registret** för kopplade spelare och är låsta i hela appen. Kopplade spelare kan inte tas bort ur truppen.
- 2026-10-15: Laget.se i registret är en kryssruta (tillagd eller inte).
- 2026-10-15: radering av medlem går att ångra i 30 dagar (papperskorg).
- 2026-10-15: småfixar samlas i nästa större uppdatering, ingen egen push för dem.

## 6. Öppet

- Inget just nu.

## Senare (inte del av integrationen)

- **Google-inloggning i appen** med föreningens konton (@stalstadens.se). Står även i plan-senare.md.
