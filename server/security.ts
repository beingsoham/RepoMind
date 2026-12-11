// Request guards for a server that must only ever be used by the RepoMind UI on this machine.
import type { Request, Response, NextFunction } from "express";
import helmet from "helmet";
import { CONFIG } from "./config.ts";

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Blocks DNS rebinding and cross-site requests.
 * - Host must be localhost (local mode), or one of REPOMIND_PUBLIC_HOSTS (hosted mode; localhost is
 *   still accepted for health checks from the machine itself). A rebinding attack reaches the server
 *   with the attacker's hostname, and same-origin GETs carry no Origin header, so Host is the real check.
 * - Origin, when present, must be one of those hosts.
 * - Browsers mark cross-site requests with Sec-Fetch-Site; refuse those too.
 */
const hostOf = (h: string) => h.toLowerCase().replace(/:\d+$/, "").replace(/^\[|\]$/g, "");
const isLocal = (h: string) => LOCAL_HOST.test(h);
function allowedHost(host: string) {
  if (isLocal(host)) return true;
  if (!CONFIG.hosted) return false;
  // Hosted without REPOMIND_PUBLIC_HOSTS: any host (useful for a first deploy, warned about at startup).
  return CONFIG.publicHosts.length === 0 || CONFIG.publicHosts.includes(hostOf(host));
}

export function localOnly(req: Request, res: Response, next: NextFunction) {
  const host = req.headers.host ?? "";
  if (!allowedHost(host)) return res.status(403).json({ error: CONFIG.hosted ? "Unknown host." : "Requests must be made to localhost." });

  const origin = req.headers.origin;
  if (origin) {
    let ok = LOCAL_ORIGIN.test(origin);
    if (!ok && CONFIG.hosted) {
      try { const o = new URL(origin); ok = (o.protocol === "https:" || o.protocol === "http:") && allowedHost(o.host) && hostOf(o.host) === hostOf(host); } catch { ok = false; }
    }
    if (!ok) return res.status(403).json({ error: "Cross-origin requests are not allowed." });
  }

  if (req.headers["sec-fetch-site"] === "cross-site") return res.status(403).json({ error: "Cross-site requests are not allowed." });
  next();
}

/** State-changing requests must be JSON, which browsers can't send cross-site without a CORS preflight. */
export function requireJson(req: Request, res: Response, next: NextFunction) {
  if (req.method !== "GET" && req.method !== "HEAD" && !req.is("application/json")) {
    return res.status(415).json({ error: "Content-Type must be application/json." });
  }
  next();
}

/** Security headers. The CSP allows only our own assets (plus data: images used by the glass effect). */
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      "default-src": ["'self'"],
      "script-src": ["'self'"],
      "style-src": ["'self'", "'unsafe-inline'"], // React inline style attributes
      "img-src": ["'self'", "data:", "blob:"],
      "font-src": ["'self'", "data:"],
      "connect-src": ["'self'"],
      "object-src": ["'none'"],
      "frame-ancestors": ["'none'"],
      "base-uri": ["'self'"],
      "form-action": ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
  // Local: plain http on localhost. Hosted: HTTPS is terminated by the reverse proxy, which should send HSTS.
  hsts: CONFIG.hosted ? { maxAge: 15552000, includeSubDomains: false } : false,
});
