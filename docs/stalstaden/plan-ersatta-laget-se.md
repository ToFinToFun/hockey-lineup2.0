# Ersätta laget.se – plan

Påbörjad 2026-10-16. Status: **del 1 i drift för test (2026-10-17):** aktiviteter med serier, anmälan, medlemsinloggning (kod/länk), Mina aktiviteter, kallelse/påminnelse via mejl (valbart). Kvar i del 1: push-notiser, kalenderprenumeration. Ersätter planen att synka med laget.se (plan-laget-se.md, nedlagd 2026-10-16).

**Mål:** föreningen slutar använda laget.se. Det laget.se används till i dag – **kallelser och anmälan till träningar** och **fakturering av avgifter** – görs i stället i appen och på sajten, stabilare och på ett ställe. Appens nuvarande koppling till laget.se (anmälningar, nyheter) används tills de nya delarna är på plats.

## Princip: laget.se finns kvar (2026-10-17)

- **laget.se ska fungera bakom allt nytt, och det är möjligt att det aldrig stängs.** Allt nytt läggs till vid sidan av och kan slås av: Lineup hämtar anmälningar från laget.se som standard, kallelser via mejl är av som standard per aktivitet, och appens laget.se-delar (anmälningar, nyheter "Dagens lag") rörs inte. Del 3 (avveckla laget.se) blir ett beslut för senare, inte ett mål.

## Fakta från Jerry (2026-10-16)

- **Personnummer behövs** för försäkringen och för registrering i IdrottOnline (byter namn till Idrottsarenan i november och ska bli lättare att integrera – kanske automatiskt senare). Fångas i ansökan och sparas krypterat som i dag.
- Inget LOK-stöd (vuxna).
- **Kallelser endast till medlemmar.**
- Ca **60–70 betalande medlemmar**. **Medlemsavgift 200 kr**, **aktivitetsavgift 600 kr** för alla som spelar – **målvakter (position MV i registret) har ingen aktivitetsavgift**.
- Föreningen har **Kustom** (shoppens kassa) och troligen **Swish Företag** (Jerry undersöker pris och om man kan byta till eller ha Swish Handel också). Föreningens bank: Swedbank.
- Föreningen har **Google Workspace** (det styrelsen loggar in med). Mer av Google kan integreras gratis.

## Principer

- **Anmälan ska vara smidig:** ett tryck för Kommer / Kommer inte. Man kan ändra sitt svar fram till att anmälan stänger – och **avanmäla sig även efter att anmälan stängt**.
- **Notiser i appen** är huvudvägen; **mejl** (via Google Workspace) som val och för andra inbjudningar.
- **Påminnelser med försiktighet:** valbara per evenemang/utskick, aldrig automatiskt på som standard.
- **Egen text i kallelsen:** t.ex. *"Match Vita mot Gröna kl 21:00 i C-hallen"* i stället för laget.se:s standardtext. Mall per evenemangstyp, går att ändra per tillfälle.
- **Betalning via länk:** medlemmen väljer Swish eller Kustom. Betalningen ska kopplas till rätt medlem och avgift automatiskt – utan att någon matchar för hand.
- Appen får fortfarande aldrig personnummer, e-post, telefon eller avgifter. Mejl skickas av sajten (som har adresserna) på uppdrag av appen.
- En sak i taget; varje del körs parallellt med laget.se en kort tid innan laget.se stängs.

## Del 1 – Evenemang, kallelse och anmälan (först)

- **Var:** i appen – där finns spelarna, träningarna och Lineup.
- **Styrelsen lägger upp evenemang i förväg** (träning, match, annat): datum, tid, plats, rubrik/text, vilka som kallas (alla medlemmar / lag), **när kallelsen går ut** (X dagar före) och **när anmälan stänger**. Återkommande träningar läggs upp som serie.
- **Medlemmen svarar** Kommer / Kommer inte (+ ev. kommentar) på sin **medlemssida** i appen (se nedan). Kommer/Kommer inte kan ändras tills anmälan stänger; **Kommer → Kommer inte går alltid**.
- **Notiser:** appen installerad på hemskärmen kan få push-notiser (iPhone från iOS 16.4 – bara när webbappen lagts till på hemskärmen och användaren själv tackat ja). Den som inte vill ha push får mejl med samma länk. Påminnelse till den som inte svarat bara om styrelsen valt det.
- **Översikt:** vem som kommer, tackat nej och inte svarat – i appen och på sajten. **Lineup läser direkt** härifrån (ersätter inläsningen från laget.se). Sen avanmälan syns tydligt för den som gör laguppställningen.
- **Nyheten "Dagens lag":** ny officiell plats (sida/nyheter på sajten) i stället för laget.se.

### Medlemssidan och inloggning (beslutat 2026-10-16)

En egen sida per medlem i appen: kommande evenemang med Kommer/Kommer inte, senare avgifter att betala, och inloggade enheter.

- **Logga in med e-post.** Medlemmen skriver sin e-post. Sajten kontrollerar att adressen finns i registret och skickar ett mejl med **både en länk och en sexsiffrig kod**. Koden skrivs in i appen där man står – behövs på iPhone, där en länk öppnas i Safari och inte i hemskärmsappen som notiserna kräver. Länken leder till en sida med knappen *Logga in* och förbrukas först vid tryck, så e-postens virusskanning inte gör den ogiltig. Länk och kod gäller kort tid och bara en gång.
- **Appen får bara medlemmens id**, aldrig e-postadressen. Appen sparar sin egen inloggning, så den som redan är inloggad påverkas inte om sajten ligger nere.
- **Flera enheter:** en inloggning per enhet, långlivad. Medlemmen ser och kan logga ut sina enheter; styrelsen kan logga ut alla en medlems enheter.
- **Delad e-post** (två medlemmar med samma adress): man väljer vem man loggar in som.
- **Inga lösenord.** Personlig länk utan inloggning används inte (otryggt om den sprids).
- **Före start:** lista medlemmar som saknar e-post och adresser som används av flera. Kontrollera SPF, DKIM och DMARC för stalstadens.se (görs vid DNS-flytten till Loopia).

### Aktiviteter – beslut 2026-10-16

- **I appen.** Den dagliga driften (aktiviteter, anmälan, Lineup) sker i appen; sajten är mer statisk (info, ansökan, shop, register).
- **Styrelsen skapar** aktiviteter; behörigheten kan ges till fler (per medlem, när behörigheterna finns).
- **Typer:** Träning, Match, Möte (t.ex. årsmöte), Övrigt – med mall för text, plats och tider.
- **Återkommande:** veckodag(ar), tid, från–till; förhandsvisning där enstaka datum kan bockas ur. Ändra ett tillfälle eller alla kommande. Inställt tillfälle märks Inställd och de anmälda får notis.
- **Max antal** per aktivitet (valfritt). **Reservlista** som val, av som standard.
- **Bara medlemmar anmäler sig själva.** De som administrerar anmälningarna kan **lägga till spelare från truppen**, även icke-medlemmar (t.ex. en extern målvakt), så att alla ser vem som kommer.
- **Positionerna från truppen** visas i anmälan (t.ex. MV 1/2) – inga särskilda "tränare"-roller för målvakter som på laget.se.
- **Kalenderprenumeration** (iCal) för medlemmarna.

### Ordning så att inget som fungerar i dag går sönder

Appen har i dag lösenord för styrelsen, Lineup-länkar och åtkomstlänkar, och Lineup läser anmälningar från laget.se. Allt det ligger kvar tills det nya är på plats och provat.

1. **Aktiviteter i appen för styrelsen** (skapa, serier, ändra, ställa in). Syns inte för medlemmar än. Lineup läser fortfarande från laget.se.
2. **Anmälan som styrelsen sköter:** lägga till/ta bort spelare ur truppen på en aktivitet. **Lineup kan välja källa** per aktivitet: laget.se (som i dag) eller appen.
3. **Medlemsinloggning** (e-post via sajten, länk + kod) – nytt, vid sidan av dagens lösenord och länkar.
4. **Medlemssidan:** kommande aktiviteter, Kommer/Kommer inte, kalenderprenumeration.
5. **Notiser** (push och mejl) för kallelser och ändringar.
6. **Parallellkörning** med laget.se en period, sedan blir appen standardkälla och "Dagens lag" får ny plats.
7. **Behörigheter per medlem** (t.ex. Aktiviteter, Lineup, Score Tracker, Styrelse). Lösenordet och länkarna finns kvar som reserv tills alla har bytt.

### Behörigheter (direkt efter del 1)

- Behörigheter sätts **per medlem i registret** (t.ex. Lineup, Score Tracker, Media, Styrelse) och synkas till appen. Ersätter med tiden åtkomstlänkarna, som behålls för gäster.
- Styrelsens Google-inloggning på sajten finns kvar som reserv.

### Byggordning del 1

1. Kontroll av e-postadresserna i registret.
2. Inloggning: sajten skickar länk och kod, appen verifierar och sparar enheten (testas utan riktiga mejl tills Workspace är klart).
3. Medlemssidan med enheter.
4. Evenemang, kallelse och anmälan.
5. Notiser (push och mejl).

### Övergång och personuppgifter

- En tydlig startdag för kallelser via appen, med ett utskick som förklarar inloggningen, och en kort period parallellt med laget.se.
- Anmälningar och närvaro är nya personuppgifter: integritetspolicyn behöver nämna dem och hur länge de sparas (förslag: anmälningar raderas efter två säsonger, matchstatistiken finns kvar). Texten ändras först när Jerry ber om det.

## Del 2 – Avgifter och betalning

**Grund byggd 2026-10-16 (sajten v0.12.0):** Kustom-modulen (kassa, push, bekräfta, dra, makulera) och tabellen `orders` med `kind` shop/avgift, byggt för shoppen först. Mejl via Googles SMTP-relä. Avgifterna återanvänder samma delar.

- Styrelsen väljer säsong och avgift (medlemsavgift / aktivitetsavgift) och **skickar** till alla eller valda medlemmar. **Målvakter (position MV) får automatiskt Befriad** på aktivitetsavgiften; "–" hoppas över.
- Medlemmen får notis/mejl med **betalningslänk**: belopp, vad det gäller, betala med **Swish** eller **Kustom**.
- **Verifiering:** varje betalning bär en unik referens (medlem + avgift + säsong). Kustom bekräftar automatiskt; registret bockas av som *Betald*. Swish automatiskt bara med Swish Handel – med Swish Företag bockas Swish-betalningar av för hand (med referensen i meddelandet som hjälp). Kustom kan erbjuda Swish i sin kassa (kontakta Kustoms support) – då blir även Swish automatiskt.
- **Påminnelser** valbara (styrelsen väljer när/om); styrelsen ser status i registret som i dag.
- Kvitto per mejl/i appen. Bokföringsunderlag som för shoppen.

## Del 3 – Eventuell avveckling av laget.se

- Inget planerat. laget.se och appen kan köras parallellt så länge föreningen vill; laget.se-koden i appen ligger kvar.

## Öppet / att ta reda på

- **Swish:** Jerry undersöker Swish i Kustoms kassa, pris för Swish Handel och om föreningen kan ha både Swish Företag och Swish Handel (Swedbank).
- **Mejl via Google Workspace:** Workspace-admin ger sajten rätt att skicka från t.ex. info@ eller noreply@stalstadens.se (löser också SMTP för sajtens övriga notiser). Andra gratis Google-integrationer kan övervägas senare (t.ex. kalender).
- Hur länge anmälningar och närvaro sparas.
- Var styrelsen planerar evenemang – appen (förslag) eller sajten.

## Följer med i nästa push (registret)

- Avgiftsstatus **"Betald (MV)" → "Befriad"** (anteckningen MV tas bort). Aktivitetsavgiften kan vara Betald, Ej betald, Befriad eller "–".

## Källor

- [Web Push for Web Apps on iOS and iPadOS (WebKit)](https://webkit.org/?p=13878)
- [Swish Handel (SEB)](https://seb.se/foretag/digitala-tjanster/swish-foretag/swish-handel)
- [Swish i Kustom](https://help.kustom.co/en/articles/681727-swish)

## Beslut

- 2026-10-16: ersätta laget.se helt; synkplanen mot laget.se läggs ner. Appens nuvarande laget.se-del behålls tills den ersatts.
- 2026-10-16: personnummer behövs (försäkring, IdrottOnline/Idrottsarenan) – fångas i ansökan som i dag.
- 2026-10-16: kallelser bara till medlemmar; notiser i appen, mejl (Google Workspace) som val.
- 2026-10-16: avanmälan ska gå även efter att anmälan stängt.
- 2026-10-16: påminnelser är valbara, inte standard. Kallelsen får egen text (t.ex. "Match Vita mot Gröna kl 21:00 i C-hallen").
- 2026-10-16: målvakter (MV) har ingen aktivitetsavgift.
- 2026-10-16: betalning via länk med Swish eller Kustom, kopplad till medlem.
- 2026-10-16: "Dagens lag" får en ny officiell plats.
- 2026-10-16: aktiviteter i appen; styrelsen skapar, behörighet kan ges till fler; max antal, reservlista som val; bara medlemmar anmäler sig själva, administratörer kan lägga till spelare ur truppen (även externa).
- 2026-10-16: inloggning med e-post (länk + sexsiffrig kod), appen får bara medlemmens id, flera enheter per medlem. Behörigheter per medlem i registret direkt efter del 1.
