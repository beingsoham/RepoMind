// Redaction: example values copied from a capture must never carry secrets or personal data.
// Keys that look sensitive, JWTs, provider tokens and long random strings are replaced; emails are anonymised.

const SENSITIVE_WORDS = new Set([
  "password", "passwd", "pwd", "pass", "passcode", "secret", "secrets", "token", "tokens", "authorization", "auth",
  "cookie", "cookies", "session", "sessions", "ssn", "cvv", "cvc", "otp", "credential", "credentials", "csrf", "xsrf",
  "bearer", "signature", "jwt", "apikey", "pin",
]);

export function isSensitiveKey(key: string): boolean {
  const ws = key.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (ws.some((w) => SENSITIVE_WORDS.has(w))) return true;
  return /(apikey|privatekey|secretkey|accesskey|accesstoken|refreshtoken)/.test(ws.join(""));
}

const JWT = /^eyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]*$/;
const PROVIDER = /^(?:(?:sk|pk|rk)_(?:live|test)_|gh[pousr]_[A-Za-z0-9]{20,}|xox[abprs]-|AKIA[0-9A-Z]{16}$|AIza[\w-]{30,})/;
const LONG_TOKEN = /^[A-Za-z0-9_\-+/=.]{32,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function looksSecret(s: string): boolean {
  if (JWT.test(s) || PROVIDER.test(s) || /^Bearer\s+\S{8,}/i.test(s)) return true;
  return LONG_TOKEN.test(s) && !UUID.test(s) && /\d/.test(s) && /[A-Za-z]/.test(s);
}

const MAX_DEPTH = 6;

/** A safe-to-share copy of a JSON value: short, shallow and free of secrets. */
export function redactExample(value: unknown, depth = 0, sensitive = false): unknown {
  if (typeof value === "string") {
    if (sensitive || looksSecret(value)) return "<redacted>";
    if (EMAIL.test(value)) return "user@example.com";
    return value.length > 120 ? `${value.slice(0, 117)}...` : value;
  }
  if (typeof value === "number") return sensitive ? 0 : value;
  if (typeof value === "boolean" || value === null) return value;
  if (Array.isArray(value)) return depth >= MAX_DEPTH ? [] : value.slice(0, 3).map((v) => redactExample(v, depth + 1, sensitive));
  if (value && typeof value === "object") {
    if (depth >= MAX_DEPTH) return {};
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).slice(0, 30).map(([k, v]) => [k, redactExample(v, depth + 1, sensitive || isSensitiveKey(k))]),
    );
  }
  return null;
}

/** Same rules for a single value whose name is known (query parameter, header, form field). */
export function redactNamed(name: string, value: string): string {
  return redactExample(value, 0, isSensitiveKey(name)) as string;
}
