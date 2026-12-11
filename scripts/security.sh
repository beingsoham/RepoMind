#!/usr/bin/env bash
# Run every security scanner RepoMind uses. Exits non-zero if any finds a problem.
#   semgrep      code vulnerabilities (OWASP Top 10, Node/Express/React/TS rules, secrets)
#   gitleaks     secrets in the working tree and git history
#   osv-scanner  known-vulnerable dependencies (OSV database)
#   npm audit    known-vulnerable dependencies (npm advisory database)
set -uo pipefail
cd "$(dirname "$0")/.."
fail=0
run() { echo; echo "▶ $1"; shift; "$@" || fail=1; }

need() { command -v "$1" >/dev/null || { echo "Missing $1. Install: $2"; fail=1; return 1; }; }

need semgrep "pipx install semgrep" && run "Semgrep" semgrep scan --metrics=off --error --quiet \
  --config p/javascript --config p/typescript --config p/nodejs --config p/expressjs \
  --config p/react --config p/owasp-top-ten --config p/secrets \
  --exclude node_modules --exclude dist .
need gitleaks "go install github.com/zricethezav/gitleaks/v8@latest" && {
  run "gitleaks (git history)" gitleaks git . --no-banner --redact
  run "gitleaks (working tree)" gitleaks dir . --no-banner --redact
}
OSV=$(command -v osv-scanner || echo "$HOME/go/bin/osv-scanner")
[ -x "$OSV" ] && run "osv-scanner" "$OSV" scan source -r . || { echo "Missing osv-scanner. Install: go install github.com/google/osv-scanner/v2/cmd/osv-scanner@latest"; fail=1; }
run "npm audit" npm audit --audit-level=low

echo
[ $fail -eq 0 ] && echo "✅ All security checks passed" || echo "❌ Security checks found problems"
exit $fail
