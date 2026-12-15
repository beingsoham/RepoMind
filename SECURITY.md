# Security policy

RepoMind reads untrusted code, so security reports are taken seriously.

## Reporting a vulnerability

**Please don't open a public issue.** Use GitHub's private reporting instead:
**Security → Report a vulnerability** on this repository. If that's not available, email
**mokashisoham2007@gmail.com** with "RepoMind security" in the subject.

Include what's affected, steps to reproduce, and the impact you expect. You'll get a reply within a
week. Please give a reasonable time to fix it before disclosing publicly.

## In scope

- Reading files outside the opened repository (path traversal, symlinks)
- Running code from an analysed repository
- Cross-site requests, DNS rebinding or other ways a website can reach the local API
- HTML or script injection from repository content
- Hosted mode: cloning non-public or internal URLs, escaping per-visitor sessions, bypassing rate limits
- Secrets appearing unredacted in any output

## Supported versions

Only the latest commit on `main` is supported.
