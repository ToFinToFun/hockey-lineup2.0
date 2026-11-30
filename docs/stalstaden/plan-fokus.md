# Grund och fokus – app och sajt

Skriven 2026-10-17. **Status:** fas 0–3 byggda och i drift samma dag (appen v3.2.0, sajten v0.16.0). Demo: demo-styrelsen.md. Integritetspolicy och köpvillkor uppdateras när allt är på plats. Hemsideflytten tas senare.

Styr ordningen för allt nytt i appen (app.stalstadens.se) och på sajten (stalstadens.se). Detaljplaner: plan-ersatta-laget-se.md (aktiviteter, avgifter), plan-integration-app.md (kopplingen).

## Varför

Vi hade byggt funktion för funktion (aktiviteter, medlemsinloggning, kallelser, chatt, meddelanden) utan en gemensam grund för **vem som är inloggad och vad den får göra**. Därför gäller nu:
- grunden först;
- ett spår i taget;
- varje spår byggs klart.

## Principer

1. **Tre saker hålls isär:**
   - **Medlem (registret)** – den som anmäler sig, chattar, får meddelanden och betalar avgifter.
   - **Behörighet i appen** – vad man får göra.
   - **Organisation-sidan** – vem årsmötet valt; publik text.
   Byte av styrelse eller borttaget konto påverkar aldrig anmälningar.
2. **Ett kontosätt i appen för alla:** medlemmen loggar in med e-postkod. Ingen Google-inloggning i appen.
3. **Behörigheter sköts i appen**, per medlem eller via länk för externa.
4. **Sajten äger personuppgifterna.**
   - Appen får bara medlems-id.
   - Undantag: medlemmens egna obetalda avgifter visas på Mina sidor. De hämtas från sajten när de visas och sparas inte i appen.
5. **Smarta standardval, nästan inga inställningar.** Varje ny inställning måste motiveras.
6. **laget.se fortsätter parallellt** och kan alltid användas igen.
7. **Bygg klart.**
   - Claude bygger varje spår helt och testar hela flödena själv.
   - Testet görs lokalt med sajt, app, mejl, push och en testserver för Kustom tillsammans.
   - Jerry demonstrerar när det är klart.

## Fas 0 – Städa (klar, v3.0.0)

- Lineup-länken (24 h) är nu en vanlig delad länk med Lineup.
- Mejlinställningarna på Mina sidor är borttagna och ersatta av regeln i fas 2.
- Tydligare inloggning: "Logga in" först, styrelsens lösenord bara som reserv, "Mina sidor" på startsidan.

## Fas 1 – Behörigheter per medlem (klar, v3.0.0–3.0.1)

**Inloggning:** alla loggar in som medlem (e-postkod). Behörigheten följer med.

**Behörigheter (Inställningar → Åtkomst):**
- Per medlem: *Admin* (allt) eller valda delar – Lineup, Aktiviteter, Media, Hockeykort, Statistik, Spelare, Matcher, Rapport.
- Visar vem som gav behörigheten, när, och när den senast användes.
- Ändringar gäller direkt. Man kan inte ta bort sin egen Admin.

**Externa:** delad länk med samma lista, giltig till ett datum eller tills vidare.

**Vägen in från sajten:** Registret → medlem → *Admin i appen: Ge Admin / Ta bort*. Kräver rollen styrelse. Loggas.

**Kontroll mot Organisation:** varning i appen om styrelsen enligt sidan och de som har Admin inte stämmer. Inget sker automatiskt.

**Medlem som slutar** (status Avslutad eller raderad):
- loggas ut från appen på alla enheter;
- förlorar sina behörigheter, sin kalenderlänk och sina notiser;
- kan inte logga in igen.

**Lösenordet (ADMIN_PASSWORD):** fungerar parallellt och är inte längre ett krav. Jerry tar bort variabeln när styrelsen har gått över.

## Fas 2 – Notiser (klar, v3.0.0)

- **En regel:** notis till den som har slagit på push, annars mejl. Gäller kallelser, påminnelser, inställda aktiviteter och meddelanden.
- **Chatten:** bara push. En notis vid första nya inlägget, sedan tyst tills man läst (högst en per kvart). Tystad chatt ger inga notiser.
- **Ingen inställning:** nycklarna skapas automatiskt, och utloggade enheter slutar få notiser.
- **iPhone:** appen måste ligga på hemskärmen (iOS 16.4+).
- **Testat lokalt** mot en testserver för push. Den riktiga telefonen provas vid demoförberedelsen.

## Fas 3 – Tillägg (klar)

**Kalenderprenumeration** (appen v3.1.0):
- Mina sidor → Inställningar → *Lägg till i kalendern*.
- Hemlig länk per medlem. *Ny länk* stänger den gamla.

**Medlemsavgifter** (sajten v0.16.0, appen v3.2.0) – redigeringen → *Avgifter*:
- **Nytt utskick.** Förval:
  - medlemsavgift 200 kr och aktivitetsavgift 600 kr;
  - målvakter befriade (de står med 0 kr, befriad);
  - sista betaldag om 30 dagar och påminnelse 7 dagar före;
  - period, övrig info och "Frågor till" (info@).
- **Sammanställning:**
  - alla som inte är avslutade, målvakter först, sedan i bokstavsordning;
  - bocka i eller ur medlem och aktivitetsavgift per rad;
  - totalsumma;
  - de som saknar e-post visas;
  - förhandsvisning av mejlet.
- **Mejlet:**
  - snyggt i HTML, med textversion;
  - belopp, period, knapp *Betala* och sista betaldag;
  - texten om utträde, nummer som blir ledigt och personuppgifter som raderas;
  - övrig info och kontaktadress.
- **Appen:** obetald avgift visas överst på Mina sidor med en *Betala*-knapp, plus en notis om push är påslaget.
- **Betalsidan** (`/avgift/<token>`):
  - aktivitetsavgiften kan bockas ur ("bara medlem");
  - betalning via Kustom, som dras direkt.
- **Efter betalning:**
  - automatisk avbockning i registret: medlemsavgiften Betald, aktivitetsavgiften Betald, Befriad eller "–";
  - kvitto till medlemmen.
- **Efter sista betaldag:**
  - listan "Ej betalt i tid";
  - *Sätt som Avslutad*, som loggar ut medlemmen ur appen;
  - raderingen görs som vanligt i registret.
- **Övrigt:**
  - export (CSV) för bokföringen;
  - avbockning för hand i undantagsfall.
- Swish används inte.

## Jerrys egna punkter

- Inför demon: e-post och spelarkoppling för styrelsen i registret, och ge dig själv Admin (se demo-styrelsen.md).
- Prova ett avgiftsutskick till dig själv i Kustoms testmiljö innan det skarpa.
- Kustom skarpt (`KUSTOM_ENV=live` och skarpa nycklar) när avgifterna ska gå ut på riktigt.
- Köpvillkor och integritetspolicy när allt är klart (avgifter, anmälan, chatt och notiser ska med).
- Organisation: "Hämta från sidans text" och spara.
- Byt Kustom-testnyckeln.
- Backup och en andra webbadmin.

## Beslut

- 2026-10-17: ordning fas 0 → 1 → 2 → 3.
- 2026-10-17: ingen Google-inloggning i appen. Alla loggar in som medlem. Behörigheter sköts i appen per medlem; länkar för externa.
- 2026-10-17: sajtens Google-inloggning och roller (webbadmin, styrelse, shop, övriga) gäller bara sajten. Revisorer med flera har Google-konto utan att vara styrelse.
- 2026-10-17: Organisation-sidan visar vem som sitter i styrelsen och används för "Kallas: Styrelsen" – aldrig för rättigheter.
- 2026-10-17: vägen in – styrelsen kan ge en medlem Admin i appen från registret på sajten.
- 2026-10-17: lösenordsvariabeln fungerar parallellt och tas bort eller görs oanvändbar när alla gått över.
- 2026-10-17: så få inställningar som möjligt. Notiser: push om påslaget, annars mejl.
- 2026-10-17: bygg klart och testa själv. Jerry demonstrerar för styrelsen när det är klart.
- 2026-10-17: avgifter – normalt till alla, 200 + 600 kr, målvakter befriade från aktivitetsavgiften men fakturerade med 0 kr; aktivitetsavgiften kan väljas bort; ej betald medlemsavgift i tid = utträde (styrelsen avslutar med ett klick, aldrig automatiskt). Bara Kustom, ingen Swish. Avgiften syns och kan betalas från appen.
- 2026-10-17: hemsideflytt, integritetspolicy och köpvillkor tas när allt är klart.
