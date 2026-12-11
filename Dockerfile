# RepoMind, hosted web mode. Build: docker build -t repomind .
# See DEPLOY.md for running it behind Caddy with HTTPS on your domain.

# 1) Security scanners, built from source with pinned versions (checksums verified by the Go module proxy).
FROM golang:1.26-bookworm AS scanners
# osv-scanner needs a newer Go than the image ships; let Go fetch it (toolchains are checksum-verified).
ENV GOTOOLCHAIN=auto
RUN go install github.com/zricethezav/gitleaks/v8@v8.30.1 \
 && go install github.com/google/osv-scanner/v2/cmd/osv-scanner@v2.7.1

# 2) App build.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

# 3) Runtime: git + ripgrep for analysis, the scanners, the built app, a non-root user.
FROM node:22-bookworm-slim
RUN apt-get update \
 && apt-get install -y --no-install-recommends git ripgrep ca-certificates \
 && rm -rf /var/lib/apt/lists/*
COPY --from=scanners /go/bin/gitleaks /go/bin/osv-scanner /usr/local/bin/
WORKDIR /app
COPY --from=build /app /app
RUN useradd --create-home --uid 10001 repomind && mkdir -p /data && chown repomind:repomind /data
ENV NODE_ENV=production \
    REPOMIND_MODE=hosted \
    REPOMIND_HOST=0.0.0.0 \
    REPOMIND_PORT=4317 \
    REPOMIND_DATA_DIR=/data \
    REPOMIND_TRUST_PROXY=1 \
    OSV_SCANNER_LOCAL_DB_CACHE_DIRECTORY=/data/osv
USER repomind
EXPOSE 4317
HEALTHCHECK --interval=30s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://localhost:4317/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node_modules/.bin/tsx", "server/index.ts"]
