// Lokalt: läs .env om den finns (i Coolify kommer variablerna från miljön).
try {
  process.loadEnvFile();
} catch {
  /* ingen .env – helt normalt i produktion */
}
// Svensk tid för allt som räknas i lokal tid (träningstider, tidsinställda nyheter, säsonger)
process.env.TZ ||= "Europe/Stockholm";
import { linkUnlinkedGoals } from "../scoreDb";
import express from "express";
import helmet from "helmet";
import { createServer } from "http";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { hasModule } from "../auth";
import { effectiveSession } from "../session";
import { getPlayerPhoto } from "../playerPhotos";
import { getCardSource, getCardMask } from "../playerCards";
import { startLiveProfileSchedule } from "../cardProfile";
import { runOneTimeFixes } from "../oneTimeFixes";
import { loadClub } from "../clubConfig";
import { getClubAsset } from "../clubAssets";
import { getOpponentLogo } from "../opponents";
import { startAutoNewsSchedule } from "../autoNews";
import { startTrainingLineupSchedule } from "../trainingLineups";
import { startAutoLineupSchedule } from "../autoLineup";
import { startExternalSchedule } from "../externalSources";
import { getMediaPhoto, getPostPhoto } from "../mediaPosts";
import { getThemeImage } from "../mediaThemes";
import { registerVideoRoutes } from "../video/videoJobs";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { serveStatic, setupVite } from "./vite";
import { sseManager } from "../sse";
import crypto from "crypto";
import { assertRequiredEnv } from "./env";
import { startIntegrationServer } from "../integration";
import { claudeLogMiddleware } from "../claudeApi";
import { startSponsorSync } from "../sponsorSync";
import { loadPlayerLinkState } from "../playerLink";
import { readFileSync } from "fs";
import path from "path";

function readVersion(): string {
  try {
    return JSON.parse(readFileSync(path.resolve(process.cwd(), "package.json"), "utf-8")).version;
  } catch {
    return "okänd";
  }
}
const APP_VERSION = readVersion();

async function startServer() {
  assertRequiredEnv();
  const app = express();
  // Bakom Traefik i Coolify: behövs för korrekt klient-IP och säkra cookies.
  app.set("trust proxy", 1);
  const server = createServer(app);
  // Videouppladdning från ishallen kan ta tid på dålig täckning (Nodes standard är 5 min)
  server.requestTimeout = 20 * 60 * 1000;
  // Säkerhetsheaders (endast produktion – Vites dev-server behöver inline-skript).
  if (process.env.NODE_ENV === "production") {
    app.use(
      helmet({
        contentSecurityPolicy: {
          directives: {
            defaultSrc: ["'self'"],
            // wasm-unsafe-eval: friläggningsmodellen (WebAssembly) i Hockeykort
            scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
            styleSrc: ["'self'", "'unsafe-inline'"],
            imgSrc: ["'self'", "data:", "blob:"],
            // Media → Video: förhandsvisning av klipp och färdig video
            mediaSrc: ["'self'", "blob:"],
            fontSrc: ["'self'", "data:"],
            connectSrc: ["'self'"],
            workerSrc: ["'self'"],
            manifestSrc: ["'self'"],
            objectSrc: ["'none'"],
            frameAncestors: ["'none'"],
            baseUri: ["'self'"],
            formAction: ["'self'"],
          },
        },
        crossOriginEmbedderPolicy: false,
      })
    );
  }
  // Media → Video före den vanliga JSON-tolkningen (egen storleksgräns för grafiken)
  registerVideoRoutes(app);
  app.use(express.json({ limit: "8mb" })); // nyhetsbilden till laget.se skickas som base64
  app.use(express.urlencoded({ limit: "2mb", extended: true }));
  // Claudes API-nyckel: logga varje ändring (server/claudeApi.ts)
  app.use(claudeLogMiddleware);

  // SSE endpoint for real-time lineup sync
  app.get("/api/sse/lineup", async (req, res) => {
    // Samma regel som Score Tracker (öppen eller bara inloggade)
    const { session, member } = await effectiveSession(req);
    const { canScore } = await import("../publicAccess");
    if (!(await canScore(session, member))) return res.status(401).end();
    // Use client-provided clientId so echo prevention works correctly.
    // The client sends the same clientId with saveState mutations.
    const clientId = (req.query.clientId as string) || crypto.randomUUID();
    const lastSeq = parseInt(req.query.lastSeq as string) || 0;
    sseManager.addClient(clientId, res, lastSeq);
    req.on("close", () => {
      // Client cleanup is handled in sseManager.addClient
    });
  });


  // Spelarbild – bara för inloggade (styrelsen/tillfällig länk). Hämtas först när
  // spelarkortet öppnas; ETag gör att webbläsaren återanvänder bilden tills den byts.
  app.get("/api/players/:id/photo", async (req, res) => {
    try {
      const { session, member } = await effectiveSession(req);
      // Bilden är hockeykortet: inloggade medlemmar får se sin egen (Mina sidor)
      if (!session && !(member && (await import("../activities").then((m) => m.playerForMember(member.memberId)))?.id === String(req.params.id))) return res.status(401).end();
      const photo = await getPlayerPhoto(String(req.params.id).slice(0, 64));
      if (!photo) return res.status(404).end();
      const etag = `"${photo.updatedAt.getTime()}"`;
      res.setHeader("Cache-Control", "private, no-cache");
      res.setHeader("ETag", etag);
      if (req.headers["if-none-match"] === etag) return res.status(304).end();
      res.type("image/jpeg").send(photo.image);
    } catch {
      res.status(500).end();
    }
  });

  // Hockeykortets originalfoto – bara styrelsen (hockeykorten är en styrelsemodul)
  app.get("/api/players/:id/card-source", async (req, res) => {
    try {
      const { session, member } = await effectiveSession(req);
      // Medlemmen får sitt eget foto (för att redigera sitt kort)
      if (!hasModule(session, "cards", "media") && !(member && (await import("../activities").then((m) => m.playerForMember(member.memberId)))?.id === String(req.params.id).slice(0, 64))) return res.status(401).end();
      const src = await getCardSource(String(req.params.id).slice(0, 64));
      if (!src) return res.status(404).end();
      const etag = `"${src.updatedAt.getTime()}"`;
      res.setHeader("Cache-Control", "private, no-cache");
      res.setHeader("ETag", etag);
      if (req.headers["if-none-match"] === etag) return res.status(304).end();
      res.type("image/jpeg").send(src.image);
    } catch {
      res.status(500).end();
    }
  });

  // Hockeykortets friläggningsmask (gråskala-PNG) – bara styrelsen
  app.get("/api/players/:id/card-mask", async (req, res) => {
    try {
      const { session, member } = await effectiveSession(req);
      // Medlemmen får sitt eget foto (för att redigera sitt kort)
      if (!hasModule(session, "cards", "media") && !(member && (await import("../activities").then((m) => m.playerForMember(member.memberId)))?.id === String(req.params.id).slice(0, 64))) return res.status(401).end();
      const m = await getCardMask(String(req.params.id).slice(0, 64));
      if (!m) return res.status(404).end();
      const etag = `"m${m.updatedAt.getTime()}"`;
      res.setHeader("Cache-Control", "private, no-cache");
      res.setHeader("ETag", etag);
      if (req.headers["if-none-match"] === etag) return res.status(304).end();
      res.type("image/png").send(m.image);
    } catch {
      res.status(500).end();
    }
  });

  // Klubbens uppladdade loggor – öppna för alla (visas på startsidan, delningslänkar, bilder)
  app.get("/api/club/logo/:key", async (req, res) => {
    try {
      const a = await getClubAsset(String(req.params.key).slice(0, 20));
      if (!a) return res.status(404).end();
      const etag = `"c${a.updatedAt.getTime()}"`;
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.setHeader("ETag", etag);
      if (req.headers["if-none-match"] === etag) return res.status(304).end();
      res.type(a.mime).send(a.image);
    } catch {
      res.status(500).end();
    }
  });

  // Motståndarens logga – öppen (visas i uppställning, delningslänkar och bilder)
  app.get("/api/opponents/:id/logo", async (req, res) => {
    try {
      const a = await getOpponentLogo(Number(req.params.id));
      if (!a) return res.status(404).end();
      res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
      res.type(a.mime).send(a.image);
    } catch {
      res.status(500).end();
    }
  });

  // Media: egen bild i ett sparat inlägg – bara styrelsen
  app.get("/api/media/:id/photo", async (req, res) => {
    try {
      const { session } = await effectiveSession(req);
      if (!hasModule(session, "media")) return res.status(401).end();
      const p = await getMediaPhoto(Number(req.params.id));
      if (!p) return res.status(404).end();
      res.setHeader("Cache-Control", "private, no-cache");
      res.type("image/jpeg").send(p.image);
    } catch {
      res.status(500).end();
    }
  });

  // Media: kampanjinläggens bilder (deltagarna) – samma behörighet
  app.get("/api/media/:id/photos/:idx", async (req, res) => {
    try {
      const { session } = await effectiveSession(req);
      if (!hasModule(session, "media")) return res.status(401).end();
      const img = await getPostPhoto(Number(req.params.id), Number(req.params.idx));
      if (!img) return res.status(404).end();
      res.setHeader("Cache-Control", "private, no-cache");
      res.type("image/jpeg").send(img);
    } catch {
      res.status(500).end();
    }
  });

  // Media: kampanjtemats logga (öppen – visas i modulen Mustaschkampen) och bakgrund (styrelsen)
  app.get("/api/media/themes/:id/:which", async (req, res) => {
    try {
      if (req.params.which !== "logo" && req.params.which !== "photo") return res.status(404).end();
      const { session } = await effectiveSession(req);
      if (req.params.which === "photo" && !hasModule(session, "media")) return res.status(401).end();
      const img = await getThemeImage(Number(req.params.id), req.params.which as "logo" | "photo");
      if (!img) return res.status(404).end();
      res.setHeader("Cache-Control", "private, max-age=86400");
      res.type(img.mime).send(img.image);
    } catch {
      res.status(500).end();
    }
  });

  // Mustaschkampen: bidragets bild – styrelsen (Media), eller enheten som laddade upp den (?device=)
  app.get("/api/campaign/entries/:id/photo", async (req, res) => {
    try {
      const { entryImage } = await import("../campaignEntries");
      const { session } = await effectiveSession(req);
      const id = Number(req.params.id);
      const device = typeof req.query.device === "string" && /^[a-f0-9]{32}$/.test(req.query.device) ? req.query.device : null;
      const img = hasModule(session, "media") ? await entryImage(id) : device ? await entryImage(id, device) : null;
      if (!img) return res.status(404).end();
      res.setHeader("Cache-Control", "private, max-age=86400");
      res.type("image/jpeg").send(img);
    } catch {
      res.status(500).end();
    }
  });

  // Kalenderprenumeration (hemlig länk per medlem, för kalenderappar)
  app.get("/api/kalender/:token.ics", async (req, res) => {
    try {
      const { calendarFeed } = await import("../calendar");
      const ics = await calendarFeed(req.params.token);
      if (!ics) return res.status(404).type("text/plain").send("Länken gäller inte längre. Hämta en ny under Mina sidor.");
      res.setHeader("Content-Type", "text/calendar; charset=utf-8");
      res.setHeader("Cache-Control", "private, max-age=900");
      res.setHeader("X-Robots-Tag", "noindex");
      res.send(ics);
    } catch {
      res.status(500).end();
    }
  });

  // Health check endpoint for Coolify / Docker
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", version: APP_VERSION, timestamp: Date.now() });
  });

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
    })
  );

  // development mode uses Vite, production mode uses static files
  if (process.env.NODE_ENV === "development") {
    await setupVite(app, server);
  } else {
    serveStatic(app);
  }

  const port = parseInt(process.env.PORT || "3000");

  // Klubbens profil och inställningar innan något ritas eller hämtas från laget.se
  await loadClub().catch((err) => console.error("[klubb] kunde inte läsa inställningarna:", err));

  server.listen(port, () => {
    // Profilkort som följer statistiken: kontroll efter start och sedan var sjätte timme
    // Engångsrättning: återställ lag för spelarna från 29/9 (körs bara en gång)
    void runOneTimeFixes();
    // Mål/assist som bara sparats med namn kopplas till rätt spelar-ID
    setTimeout(() => void linkUnlinkedGoals(), 10_000);
    startLiveProfileSchedule();
    // Automatisk nyhet till laget.se (gör bara något om den är påslagen)
    startAutoNewsSchedule();
    startTrainingLineupSchedule();
    startAutoLineupSchedule();
    // SHL-tabell och matcher (bara med API-nyckel under Inställningar → Externa källor)
    startExternalSchedule();
    // Intern port för sajten (bara med INTEGRATION_KEY; allt avstängt tills vidare)
    startIntegrationServer(APP_VERSION);
    // Sponsorer från sajten (gör inget förrän synken slås på där)
    startSponsorSync();
    // Kallelser via mejl för Aktiviteter (bara aktiviteter där det är påslaget)
    void import("../activityMail").then((m) => m.startActivityMail());
    void import("../campaignEntries").then((m) => m.startCampaignPurge());
    void loadPlayerLinkState();
    console.log(`Stålstadens v${APP_VERSION} kör på port ${port}`);
  });
}

startServer().catch((err) => {
  console.error(err);
  process.exit(1);
});
