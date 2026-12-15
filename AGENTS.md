# BLACKOUT — contributor and coding-agent instructions

This file guides contributors and AI coding agents working in this repository.

## Read first
1. [PROJECT.md](PROJECT.md): what BLACKOUT is and its scope.
2. [ARCHITECTURE.md](ARCHITECTURE.md): how it works. [DECISIONS.md](DECISIONS.md): why.
3. [TESTING.md](TESTING.md): how behaviour is proven.
4. [docs/COMPLIANCE.md](docs/COMPLIANCE.md): competition rules status.

Each fact has one home. Update the owning file instead of repeating it elsewhere.

## Engineering rules
- Follow the architecture. A change to it needs a DECISIONS.md entry.
- Verify Forge modules, scopes, events and limits against the Forge documentation before using them. Never invent manifest keys or APIs. Validate manifest changes with `forge lint`.
- TypeScript strict. Zod at every boundary (resolver payloads, events, action inputs, REST responses).
- `src/engine` stays pure: no I/O, no Forge imports, deterministic.
- Bump `EVALUATOR_VERSION` whenever evaluation behaviour changes.
- Write tests first for engine and service logic.
- Keep dependencies minimal and justify each new one in the PR.
- Never store full page or incident text; never log content, tokens or personal data.
- Never auto-execute recovery commands.

## Git
- Before every commit run `npm run check` (lint, formatting, type check, tests).
- Commits use short conventional messages (`feat(engine): add threshold matcher`); branches are short and descriptive (`feat/regression-engine`).
- Group related changes into one PR per feature; push follow-ups to the open PR. PR descriptions say what changed in a few plain sentences.
- Keep required AI-use disclosures and accurate attribution. Never force-push or rewrite published history.

## Security and cost
- Never commit tokens, credentials, `.env` files or `node_modules`.
- No paid services (including Forge LLM) without the owner's approval.
- Do not deploy to production or install on sites other than the development site without the owner's approval.

## Local configuration
Editor, agent and MCP configuration (`.mcp.json`, `.codex/`, `.claude/`, `CLAUDE.md`) is local and ignored by Git. `tools/usage/` holds an optional usage report for Claude Code sessions.
