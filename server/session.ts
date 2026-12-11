// Hosted mode: one anonymous session per visitor (an HttpOnly cookie), holding the repo they opened.
// Requests run inside that repo's context, so visitors never see each other's repositories.
import { randomBytes } from "node:crypto";
import type { Request, Response, NextFunction } from "express";
import { CONFIG } from "./config.ts";
import { runWithRepo, type Repo } from "./repo.ts";

interface Session { repo: Repo | null; last: number }
const sessions = new Map<string, Session>();
const COOKIE = "rm_sid";
const ID = /^[A-Za-z0-9_-]{22}$/;

function readCookie(req: Request) {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === COOKIE) return v.join("=");
  }
  return null;
}

function prune() {
  const cutoff = Date.now() - CONFIG.sessionTtlMinutes * 60_000;
  for (const [id, s] of sessions) if (s.last < cutoff) sessions.delete(id);
  // Hard cap: drop the least recently used sessions first.
  while (sessions.size > CONFIG.maxSessions) sessions.delete(sessions.keys().next().value!);
}
if (CONFIG.hosted) setInterval(prune, 5 * 60_000).unref();

export function sessionMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!CONFIG.hosted) return next();
  let id = readCookie(req);
  let session = id && ID.test(id) ? sessions.get(id) : undefined;
  if (!session) {
    id = randomBytes(16).toString("base64url");
    session = { repo: null, last: Date.now() };
    sessions.set(id, session);
    const secure = req.secure ? "; Secure" : "";
    res.setHeader("Set-Cookie", `${COOKIE}=${id}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${CONFIG.sessionTtlMinutes * 60}${secure}`);
  }
  // Move to the end of the map so the size cap evicts the least recently used.
  sessions.delete(id!); session.last = Date.now(); sessions.set(id!, session);
  (req as Request & { sessionId?: string }).sessionId = id!;
  if (session.repo) return runWithRepo(session.repo, next);
  next();
}

export function setSessionRepo(req: Request, repo: Repo) {
  const id = (req as Request & { sessionId?: string }).sessionId;
  const s = id ? sessions.get(id) : undefined;
  if (s) s.repo = repo;
}

export const sessionCount = () => sessions.size;
