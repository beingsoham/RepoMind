// Request guards for a server that must only ever be used by the RepoMind UI on this machine.
import type { Request, Response, NextFunction } from "express";
import helmet from "helmet";

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/**
 * Blocks DNS rebinding and cross-site requests.
 * - Host must be localhost: a rebinding attack reaches 127.0.0.1 but with the attacker's hostname.
 *   (Same-origin GETs carry no Origin header, so an Origin check alone does not stop it.)
 * - Origin, when present, must be localhost.
 * - Browsers mark cross-site requests with Sec-Fetch-Site; refuse those too.
 */
export function localOnly(req: Request, res: Response, next: NextFunction) {
  const host = req.headers.host ?? "";
  if (!LOCAL_HOST.test(host)) return res.status(403).json({ error: "Requests must be made to localhost." });

  const origin = req.headers.origin;
  if (origin && !LOCAL_ORIGIN.test(origin)) return res.status(403).json({ error: "Cross-origin requests are not allowed." });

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
  hsts: false, // served over plain http on localhost
});
