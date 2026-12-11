// Runtime configuration from environment variables.
//
// Local (default): one user, binds to 127.0.0.1, opens folders on this machine.
// Hosted (REPOMIND_MODE=hosted): a public website. Visitors paste links to PUBLIC repositories on an
// allow-listed git host; each visitor gets a session, clones are temporary and size-limited.
const env = process.env;
const list = (v: string | undefined, fallback: string) =>
  (v ?? fallback).split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
const num = (v: string | undefined, fallback: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : fallback);

/** Empty values (e.g. "REPOMIND_PORT=" in an env file) count as unset. */
const set = (v: string | undefined) => (v === undefined || v.trim() === "" ? undefined : v);

const hosted = env.REPOMIND_MODE === "hosted";

export const CONFIG = {
  mode: (hosted ? "hosted" : "local") as "hosted" | "local",
  hosted,
  version: "0.2.0",
  host: env.REPOMIND_HOST ?? (hosted ? "0.0.0.0" : "127.0.0.1"),
  // Local mode ignores the generic PORT variable: dev tools often set it for the web UI (Vite), and
  // the API must stay on 4317 where the UI's proxy expects it. Hosting platforms use PORT, so hosted honours it.
  port: num(set(env.REPOMIND_PORT) ?? (hosted ? set(env.PORT) : undefined), 4317),
  /** Domains the hosted site is served on, e.g. "repomind.dev,www.repomind.dev". Requests for other Host headers are refused. */
  publicHosts: list(env.REPOMIND_PUBLIC_HOSTS, ""),
  /** Set to 1 behind a reverse proxy (Caddy, nginx) so client IPs and HTTPS are detected correctly. */
  trustProxy: env.REPOMIND_TRUST_PROXY === "1",
  /** Git hosts visitors may clone from (HTTPS only). */
  gitHosts: list(env.REPOMIND_GIT_HOSTS, "github.com,gitlab.com,codeberg.org,bitbucket.org"),
  cloneDepth: num(env.REPOMIND_CLONE_DEPTH, 500),
  maxRepoMb: num(env.REPOMIND_MAX_REPO_MB, 500),
  maxConcurrentClones: num(env.REPOMIND_MAX_CLONES, 2),
  cloneTtlMinutes: num(env.REPOMIND_CLONE_TTL_MIN, 120),
  sessionTtlMinutes: num(env.REPOMIND_SESSION_TTL_MIN, 120),
  maxSessions: num(env.REPOMIND_MAX_SESSIONS, 5000),
  /** Hosted: let the server download the public OSV vulnerability database itself (ecosystem names only). */
  osvAutoDownload: hosted && env.REPOMIND_OSV_AUTO_DOWNLOAD !== "0",
  rate: {
    openPerHour: num(env.REPOMIND_RATE_OPEN, 20),
    apiPer10Min: num(env.REPOMIND_RATE_API, 1200),
    heavyPer10Min: num(env.REPOMIND_RATE_HEAVY, 60),
  },
};
