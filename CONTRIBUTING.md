# Contributing

Thanks for helping. This repository is a published copy of the GhostBee client code: we develop
in a private repository and sync here, so a merged pull request comes back in the next sync with
your authorship kept in the commit message (`Co-authored-by`).

- Open an issue first for anything bigger than a small fix.
- Keep the privacy rules: no analytics, no crash reporting, no third-party requests, no Google
  Play Services, no new permissions. CI fails on any of them it can see.
- Run `pnpm install && pnpm verify` before you push (deny-list check, typecheck, tests).
- Never commit secrets, env files, keystores or screenshots with personal data. `scripts/denylist.mjs`
  and gitleaks run on every push and pull request.
- By contributing you agree that your contribution is licensed under this repository's licence.

Security issues: see [SECURITY.md](SECURITY.md), not the issue tracker.
