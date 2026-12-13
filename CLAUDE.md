# BLACKOUT — agent instructions (provisional)

These cover setup-phase rules only. Architecture and development requirements are not finalized yet; do not implement product features until they are.

Read [docs/HANDOVER.md](docs/HANDOVER.md) first.

## Git
- Work only in this repository. It stays private.
- Conventional commits; commit meaningful completed units without asking.
- One feature branch and PR per substantial feature. Push follow-ups to the same PR.
- Small, tested maintenance changes may go straight to `main`.
- Leave substantial PRs open for Codex review and the owner's approval.
- Never force-push or rewrite shared history without permission.
- Run tests, lint and type checks before committing. Report results truthfully.

## Security
- Never commit tokens, credentials, `.env` files or dependencies.
- Do not read stored credentials. The owner authenticates manually.
- Do not enable paid services without approval.

## Usage report
At the end of every task, run `node tools/usage/report.mjs` and include its output.
Show unavailable metrics as unavailable; never estimate them.
Warn at 70% context, 85% context (consider compaction), 80% of a usage limit, and when paid usage may be required.
Before compaction or ending a substantial session, update `docs/HANDOVER.md`.
Read files selectively and keep progress reports short.
