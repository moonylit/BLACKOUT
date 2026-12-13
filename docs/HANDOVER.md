# Handover

Last updated: 2026-12-13

## Progress
- Phase 1 (local tools) and Phase 2 (site, repository, AI toolkit, usage monitoring) are done.
- No product code yet.

## Environment
- Windows 11, VS Code. Node.js 24.24.0, npm 11.21.3, Git 2.51.0, Python 3.13.7.
- Forge CLI 16.1.0, GitHub CLI 2.101.0, Claude Code 2.1.346.
- Keep Node on 24.x or 22.x: the Forge CLI does not list 26.

## Services
- Demo site: https://one-atlas-euwq.atlassian.net (expires 2027-03-13).
- Repository: https://github.com/moonylit/BLACKOUT (private, default branch `main`).

## Forge AI toolkit
- MCP servers `forge` and `ads-mcp`: `.mcp.json` (Claude Code), `.codex/config.toml` (Codex). Claude Code asks for approval on first use.
- Skills are not committed. After cloning, run:
  `forge skills install -a claude codex --scope project`

## Usage tools
- Report: `node tools/usage/report.mjs` (inside a Claude Code session).
- Status line: `.claude/settings.json`. Terminal CLI only; not confirmed in the VS Code chat panel.
- Tests: `node --test --experimental-test-coverage tools/usage/lib.test.mjs`

## Open items
- Confirm Confluence and Rovo open in the browser on the demo site.
- Approve the two MCP servers on first launch in this folder.
- Finalize project instructions, architecture and requirements before features.
- No linter or type checker yet; choose them with the app scaffold.
