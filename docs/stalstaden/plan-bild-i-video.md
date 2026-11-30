# Media-bild i video + Media i 9:16 — KLART (v2.69.0–v2.70.0, 2026-10-09)

## Vad som byggdes
- **Alla Media-mallar i 4:5 och 9:16** (v2.69.0). Formatval ovanför förhandsvisningen, sparas i inläggets settings (`format`). I 9:16 fyller bakgrund/egen bild/överlägg hela 1080×1920 och 4:5-innehållet läggs från y=240 (`STORY_TOP`), inom Instagrams säkra yta (client/src/lib/matchReportImages.ts, mediaImages.ts).
- **Mallen "Bild"** (`kind: "image"`): valfri bild hel i en ram (som hockeykorten), fria rubriker och info-rad. Bilden lagras i `media_posts.photo`.
- **Bild från Media i videon** (v2.69.0–v2.70.0): "Använd före ett videoklipp" i Media, ladda upp i Video, eller välj ett sparat inlägg direkt i Video (Media ritar det i dolt läge, `MediaApp renderPostId`). Bilden finns i båda formaten – rätt väljs automatiskt. Placering: **Först (standard)**, Efter introt, Efter klippet eller Sist. Längd 3,5 s (2–8 s).
- **Titelkortet (intro 2) kan stängas av.**
- **Tidslinjen** (delar, längder, klippets start, maxlängd) räknas på ett ställe: shared/videoTimeline.ts, för både webbläsare och server (ffmpeg i server/video/videoFfmpeg.ts).

## Kvar
Se plan-senare.md (bl.a. flera bilder i samma video).
