# BLACKOUT — agent instructions

Shared by Claude Code and Codex. Claude Code loads this file through [CLAUDE.md](CLAUDE.md).

## Read first
1. [docs/HANDOVER.md](docs/HANDOVER.md): current state and next step.
2. [PROJECT.md](PROJECT.md): what we build. The idea is final; do not re-ideate.
3. [ARCHITECTURE.md](ARCHITECTURE.md): how. [DECISIONS.md](DECISIONS.md): why.
4. [TASKS.md](TASKS.md): what next, with acceptance criteria. [TESTING.md](TESTING.md): how to prove it.
5. [docs/COMPLIANCE.md](docs/COMPLIANCE.md): competition rules status.

Each fact has one home. Update the owning file instead of repeating it elsewhere.

## Roles
- Owner: approves decisions marked Proposed, merges PRs, authenticates.
- Claude Code: implements, tests, documents, commits.
- Codex: independent review, security audit, testing of milestone PRs.

## Engineering rules
- Follow the architecture. A change to it needs a DECISIONS.md entry; ask the owner if it affects scope, cost, permissions or data handling.
- Verify Forge modules, scopes, events and limits with the Forge MCP server or official docs before using them. Never invent manifest keys or APIs. Validate manifest changes with `forge lint`.
- Use the ADS MCP server for components, tokens and icons.
- TypeScript strict. Zod at every boundary (resolver payloads, events, action inputs, REST responses).
- `src/engine` stays pure: no I/O, no Forge imports, deterministic.
- Bump `EVALUATOR_VERSION` whenever evaluation behaviour changes.
- Tests first for engine and service logic. Report real results only.
- Keep dependencies minimal; justify each new one in the PR.
- Never store full page or incident text; never log content, tokens or personal data.
- Never auto-execute recovery commands.

## Git
- Work only in this repository; it stays private.
- Conventional commits, referencing task IDs (e.g. `feat(engine): threshold matcher (E3)`).
- One branch and PR per milestone or substantial feature; push follow-ups to the same PR. Small, tested maintenance may go to `main`.
- Before every commit: lint, type check, tests. Report results truthfully.
- Leave milestone PRs open for Codex review and owner approval. Never force-push or rewrite shared history.

## Security and cost
- Never commit tokens, credentials, `.env` files or `node_modules`.
- Do not read stored credentials; the owner authenticates manually.
- No paid services (including Forge LLM) without the owner's approval.
- Do not deploy to production, change distribution, or install on sites other than the dev site without the owner's approval.

## Session hygiene
- Update docs/HANDOVER.md before ending a substantial session or compacting.
- Read files selectively; keep progress reports short.
