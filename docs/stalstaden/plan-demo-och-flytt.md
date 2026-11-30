# Plan: klart → demo v46 → flytt

Skriven 2026-10-21. Ersätter tidplanen i plan-flytt-hemsida.md (avsnitt 5). Appen v3.5.0 och sajten v0.18.1 är i drift.

## Läget
- **Allt är byggt och körs parallellt med laget.se.** Det gäller inloggning, behörigheter, aktiviteter med chatt, notiser, kalender, avgifter, shop, register, Media, sökmotorer och delning.
- **laget.se lever kvar parallellt åtminstone året ut.** Ingenting stängs.
- **Google-företagsprofil saknas.** Föreningen hittas inte i Google Maps (kontrollerat 2026-10-21). Googles regler tillåter en profil utan synlig adress (servicearea), men de säger inget om föreningar utan egen lokal. Därför är det inte säkert att Google godkänner den.

## Fas A – förberedelser före demon (v43–45, till 8 nov)

### Claude
- **Sammanfattning för styrelsen:** varför, möjligheter, säkerhet och GDPR, och vilka beslut som behövs. Ingen ekonomidel. Jerry visar själv sajten och appen.
- Integritetspolicy och köpvillkor skrivs om först efter styrelsens beslut.

### Jerry
1. **Push på din egen telefon.** På iPhone måste appen ligga på hemskärmen. Det enda som inte är provat på riktigt.
2. **Ett avgiftsutskick till dig själv** i Kustoms testmiljö: mejl, betalning, avbockning i registret och notisen i appen.
3. **Styrelsen i registret:** e-post och koppling till spelare. Ge dig själv Admin i appen.
4. **Begär Kustoms skarpa nycklar**, så att de finns när det är dags. De sätts inte in än.
5. **Google OAuth:** lägg in `https://stalstadens.se/auth/google/callback` redan nu. Det skadar inget.
6. **Loopia:** ta reda på pris för LoopiaDNS och var DS-posten tas bort. Beställ inget än.
7. **DMARC i dagens DNS hos Simply** (valfritt): TXT `_dmarc` = `v=DMARC1; p=none`. Det är ofarligt och följer med vid flytten.

## Fas B – demo vecka 46 (9–15 nov)
- Styrelsen provar själva: logga in i appen, svara på en aktivitet, chatten, en ansökan på sajten, ett provköp och ett avgiftsutskick i testläge.
- **Beslut som behövs:**
  1. Ny sajt i stället för WordPress, och flytt av DNS till Loopia.
  2. Medlemmarna börjar logga in i appen (startdatum och infomeddelande).
  3. Kallelser i appen parallellt med laget.se, från och med när.
  4. Avgifter 2027 via sajten och Kustom: när utskicket ska gå och sista betaldag.
  5. Gallringstider, beslutet om personnummer och integritetspolicyn.
  6. Vem mer i styrelsen som får Admin i appen och rollen webbadmin på sajten.

## Fas C – flytt efter ja (v47–v50)
| Vecka | Vad | Vem |
|---|---|---|
| 47 | Säg upp Simply (produkten → Cancel). Beställ LoopiaDNS och lägg upp alla poster. Ta bort DS-posten. Vänta 48 h. | Jerry, Claude kontrollerar posterna |
| 47 | Infomeddelande till medlemmarna, så att de loggar in i appen | Styrelsen |
| 48 | Byt namnservrar till Loopia. Kontrollera webb, app och mejl i 1–2 dygn. Slå på DNSSEC. | Jerry, Claude kontrollerar |
| 48 | Omdirigeringar från gamla adresser (t.ex. /foreningen/medlemsansokan/ → /bli-medlem, shop.stalstadens.se/… → /shop). Stäng av testläget, peka @, www och shop mot VPS:n, byt `PUBLIC_URL`, sätt Kustoms skarpa nycklar, gör ett provköp och återbetala det. | Jerry och Claude |
| 48 | Search Console och sajtkartan. Google-företagsprofil (servicearea, adressen dold). | Jerry |
| 49 | Stäng formuläret och shoppen i WordPress. Radera Flamingo, WooCommerce-konton och mejl med personnummer. Ta bort `nya`, wildcard och `spf.simply.com`. | Jerry |
| 49–50 | Integritetspolicy och köpvillkor skrivs om efter beslut och publiceras | Claude skriver, styrelsen godkänner |
| Dec | Avgiftsutskicket 2027 (om styrelsen vill) | Styrelsen |
| Jan– | Kallelser och anmälan i appen parallellt med laget.se. Utvärdera vid årsskiftet. | Alla |

Marginal: Simply upphör 2027-03-29. Med plan C är allt klart i december, och januari–mars blir reserv.

## Senare (inget beslutat)
- Ta bort lösenordsvariabeln för appen när styrelsen loggar in som medlemmar.
- Kräva inloggning för Score Tracker.
- Eventuellt avveckla laget.se.

## Källor
- [Guidelines for representing your business on Google](https://support.google.com/business/answer/3038177?hl=en)
- [Manage your service areas (Google Business Profile Help)](https://support.google.com/business/answer/9157481?hl=en)
