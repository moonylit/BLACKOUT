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
- Commit, push and manage PRs without asking. Group related commits into one meaningful PR per feature; push follow-ups to the existing PR instead of opening a new one. Small, tested maintenance may go to `main`.
- Before every commit: lint, type check, tests. Report results truthfully.
- Leave substantial PRs open for independent review and owner approval. Never force-push or rewrite published history without approval.

## GitHub presentation
Applies to commit messages, branch names, PR titles and PR descriptions.
- Commits: short, natural conventional commits (`feat(engine): add threshold matcher`). No internal task IDs.
- PR titles: short and natural, same style as commits.
- Add related changes to the existing open PR; open a new PR only for an independent change.
- Branches: short and descriptive (`feat/regression-engine`, `docs/architecture`).
- PR descriptions: usually 1–3 plain sentences saying what changed. No headings, checklists, emojis, summaries or review instructions unless the change truly needs them.
- Describe what changed, not how it was developed.
- Never mention phase numbers, milestones or other internal planning labels.
- Do not mention Claude, ChatGPT, Codex, prompts, token usage or AI collaboration unless directly relevant to the change or required for disclosure. Keep required AI-use disclosures and accurate attribution.
- Product-facing docs (README, PROJECT, ARCHITECTURE, DECISIONS, TESTING) stay about BLACKOUT. Agent instructions live only in AGENTS.md and CLAUDE.md.

## Security and cost
- Never commit tokens, credentials, `.env` files or `node_modules`.
- Do not read stored credentials; the owner authenticates manually.
- No paid services (including Forge LLM) without the owner's approval.
- Do not deploy to production, change distribution, or install on sites other than the dev site without the owner's approval.

## Session hygiene
- Update docs/HANDOVER.md before ending a substantial session or compacting.
- Read files selectively; keep progress reports short.
