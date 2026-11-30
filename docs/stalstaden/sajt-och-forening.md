# Sajten (stalstadens.se) och föreningen – fakta och beslut

Samlat ur claude.ai-projektet "Stålstaden" 2026-11-30. Jerrys egna uppgifter och beslut. Detaljplanerna finns i docs/stalstaden/.

## Föreningen
- Stålstadens Sportförening, Luleå – ideell förening, rekreationsishockey. Org.nr 802468-8981.
- Ej momsregistrerad. Postadress Sjöbodsvägen 4, 975 95 Luleå.
- Jerry är ordförande och admin för föreningens Google Workspace; alla i styrelsen har egna @stalstadens.se-konton (även några som inte är styrelse, t.ex. revisorer).
- Verksamhetsår 1 juni–31 maj (skrivs 2026/27), räkenskapsår = kalenderår. Avgifterna följer verksamhetsåret (en inställning som allt läser från).
- Avgifter heter **medlemsavgift** (200 kr) och **träningsavgift** (600 kr, målvakter befriade). Alternativ: **flatrate** för friskvårdsbidrag, valfritt belopp min 1 500 kr, täcker alla träningar + matcher och andra aktiviteter; kan köpas ovanpå ordinarie avgift. Medlemsavgiften separat men på samma faktura.
- Obetald medlemsavgift → medlemmen tas bort automatiskt efter 6 månader (ofta manuellt tidigare); borttagen spelare frigör tröjnumret. Mjuka texter (att inte betala = eget val att lämna).
- Kvitton (medlemsavgift + träningsavgift, med logga) ska duga för friskvård. Shop- och avgiftskvitton ska se likadana ut; försäljning per artikel ska vara lätt att se.
- ~60–70 betalande medlemmar. Personnummer behövs för försäkring och IdrottOnline/Idrottsarenan. Inget LOK-stöd.
- Egen Swish Företag via Swedbank (Företagspaketet för idrottsföreningar). Shoppens kassa: Kustom (f.d. Klarna Checkout), avtalet i Jerrys/Stålstadens namn.
- Shopvaror skickas normalt inte – hämtas eller delas ut på träning; annat via order@stalstadens.se.
- Instagram @stalstadens.se sköts via Meta Business Suite (Jerrys privata Facebook). Jerry jobbar på Meta – föreningsappar hos developers.facebook.com ska registreras som orelaterade till hans anställning.
- Föreningens tre loggor: huvudloggan (grön och vit variant) och Städet-städet "Est. 2012". Färger grönt och vitt.

## Sajten
- Repo `ToFinToFun/stalstadens.se` (privat). Coolify-projektet "Stålstadens SF" (production), egen MySQL 8 "mysql-database-stalstadens.se", skild från appens databas. VPS hos Hetzner.
- Byggd custom (inte WordPress): enkel, snabb, responsiv, framför allt lätt att redigera.
- Inloggning med Google (@stalstadens.se); roller per person administreras på sajten.
- Medlemsregistret ersätter Google-arken; personnummer dolt tills man aktivt visar det (loggas).
- Sponsorer laddas bara upp på sajten och syns automatiskt i appen, aldrig tvärtom.
- **En källa för föreningsuppgifter:** adresser, org.nr, kontaktmejl m.m. ändras på ett ställe (Inställningar) och hämtas överallt. Webbadressen som visas är stalstadens.se (inte nya.).
- Integritetspolicy och köpvillkor publicerade; styrelsen antar formellt senare.

## Flytten (status november 2026)
- Simply kostar 2 798,10 kr/år, avtalet löper ut **2027-03-29** (deadline).
- **Styrelsen beslutade i november 2026 att genomföra flytten** – försiktigt. Ordning:
  1. DNS tillbaka till Loopia (ingen Cloudflare – färre konton)
  2. Flytta sajten
  3. E-postinloggning i appen
  4. Anmälningar/nyheter m.m.
  5. Säga upp laget.se sist, när allt ovan fungerar
- laget.se körs parallellt åtminstone året ut.
- DNSSEC är påslaget – se ordningen i docs/stalstaden/plan-flytt-hemsida.md (fas 2 punkt 2) så att domänen inte slutar svara.
