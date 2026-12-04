/**
 * Claudes API-nyckel (beslut 2026-12-04, issue #25).
 *
 * Med "Authorization: Bearer <CLAUDE_API_KEY>" blir anropet admin, precis som styrelsens
 * lösenord, och går genom samma kod som appens egna sidor. Varje ändrande anrop
 * (allt utom GET) loggas i tabellen claude_log med adress, innehåll och svarskod.
 * Utan CLAUDE_API_KEY är nyckeln avstängd.
 */
import { createHash, timingSafeEqual } from "crypto";
import type { NextFunction, Request, Response } from "express";
import { ENV } from "./_core/env";
import { getDb } from "./db";
import { claudeLog } from "../drizzle/schema";

const hash = (s: string) => createHash("sha256").update(s).digest();

export function isClaudeRequest(req: Request): boolean {
  if (!ENV.claudeApiKey) return false;
  const auth = req.headers?.authorization;
  const m = /^Bearer (.+)$/.exec(typeof auth === "string" ? auth : "");
  return !!m && timingSafeEqual(hash(m[1]), hash(ENV.claudeApiKey));
}

/** Loggar Claudes ändrande anrop när svaret skickats. Ett fel i loggningen stoppar aldrig anropet. */
export function claudeLogMiddleware(req: Request, res: Response, next: NextFunction) {
  if (req.method === "GET" || req.method === "HEAD" || !isClaudeRequest(req)) return next();
  res.on("finish", () => {
    void (async () => {
      try {
        const db = await getDb();
        if (!db) return;
        const body = req.body && Object.keys(req.body).length ? JSON.stringify(req.body).slice(0, 20_000) : null;
        await db.insert(claudeLog).values({ method: req.method, path: req.originalUrl.slice(0, 255), body, status: res.statusCode });
      } catch (err) {
        console.error("[claude] kunde inte logga", err);
      }
    })();
  });
  next();
}
