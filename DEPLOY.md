# Self-hosting RepoMind as a website (optional)

Most people just run RepoMind on their own computer (see the README). This guide is for anyone who wants to put it online for others, analysing public repositories.

RepoMind runs in two modes:

| | Local (default) | Hosted website |
|---|---|---|
| Who uses it | You, on your computer | Anyone with the link |
| What it analyses | Any folder, private code included | **Public** repositories on GitHub, GitLab, Codeberg, Bitbucket |
| Where code goes | Nowhere: it stays on your disk | Cloned into a temporary folder on the server, deleted when idle |
| Start it | `npm run dev` | `docker compose up -d` (below) |

The hosted mode is switched on with `REPOMIND_MODE=hosted`. The Docker image sets it for you.

---

## What you need

1. **A domain**, e.g. `repomind.dev`.
2. **A small Linux server (VPS)** with a public IP. 2 vCPU / 4 GB RAM / 40 GB disk is plenty to start. Any provider works (Hetzner, DigitalOcean, Linode, AWS Lightsail, Vultr…).
3. **Docker** on that server: <https://docs.docker.com/engine/install/>.

Caddy (included) gets free HTTPS certificates from Let's Encrypt automatically. You don't need to buy one.

## Step by step

### 1. Point the domain at the server
In your domain registrar's DNS settings, add:

| Type | Name | Value |
|---|---|---|
| `A` | `@` | your server's IPv4 address |
| `A` | `www` | your server's IPv4 address |
| `AAAA` (optional) | `@` and `www` | your server's IPv6 address |

DNS changes can take a few minutes to an hour.

### 2. Get the code onto the server
```bash
ssh you@your-server
git clone https://github.com/beingsoham/RepoMind.git
cd RepoMind
```

### 3. Configure
```bash
cp .env.hosted.example .env.hosted
nano .env.hosted
```
Set at least:
```
DOMAIN=repomind.dev
REPOMIND_PUBLIC_HOSTS=repomind.dev,www.repomind.dev
```
Every other setting has a sensible default and is explained in `server/config.ts`.

### 4. Open the firewall
Allow ports **80** and **443** (HTTP for the certificate challenge, HTTPS for visitors). For example with `ufw`:
```bash
sudo ufw allow 80,443/tcp
```

### 5. Start it
```bash
docker compose --env-file .env.hosted up -d --build
```
The first build takes a few minutes. Then open `https://your-domain`. Caddy fetches the certificate on the first request.

### 6. Check it's healthy
```bash
docker compose ps                 # both services "running (healthy)"
docker compose logs -f repomind   # app logs
curl -s https://your-domain/healthz
```

## Updating
```bash
cd RepoMind
git pull
docker compose --env-file .env.hosted up -d --build
```

## What the hosted mode does to stay safe

- **Public repos only.** Links must be `https://` on an allow-listed host with a plain `owner/repo` path. No credentials, no custom ports, no local paths.
- **Safe clones.** Redirects are off (so a link can't bounce to an internal address), only HTTPS is allowed, clones are shallow (`REPOMIND_CLONE_DEPTH`), size-capped (`REPOMIND_MAX_REPO_MB`), limited to a few at a time (`REPOMIND_MAX_CLONES`), and deleted after `REPOMIND_CLONE_TTL_MIN` minutes without use.
- **Never runs code.** RepoMind only reads files and git history. No installs, builds or scripts, in either mode.
- **Isolated visitors.** Each browser gets an anonymous `HttpOnly` cookie session. A visitor only sees the repo they opened, and server paths are never shown.
- **Rate limits** per IP for the API, for opening repos and for heavy tools (`REPOMIND_RATE_*`).
- **Host checks.** Requests for any host other than `REPOMIND_PUBLIC_HOSTS` are refused, which blocks DNS rebinding. Cross-site requests are refused too.
- **Hardened container.** Non-root user, `no-new-privileges`, memory and process limits, HSTS via Caddy and the app.
- **Local-only features are off:** the recent-folders list, MCP setup (it has to run next to the user's AI tool), checks of the server's own tool versions, and visitor-triggered database downloads. The server downloads the public vulnerability database itself when an ecosystem is first seen; set `REPOMIND_OSV_AUTO_DOWNLOAD=0` to disable that.

## Costs and scaling

- One small VPS (about $5–12/month) handles a few dozen people analysing repos at the same time. Big repos are the main cost: lower `REPOMIND_MAX_REPO_MB` if the disk fills up.
- Sessions live in memory, so a restart signs everyone out of their open repo (they just paste the link again). Running several app instances needs sticky sessions at the load balancer.

## Without Docker

```bash
npm ci && npm run build
REPOMIND_PUBLIC_HOSTS=your-domain REPOMIND_TRUST_PROXY=1 npm run start:hosted
```
Install `git`, `ripgrep`, `gitleaks` and `osv-scanner` on the server, and put any HTTPS reverse proxy (Caddy, nginx) in front of port 4317.
