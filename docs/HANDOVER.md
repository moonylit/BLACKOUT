# Handover

Last updated: 2026-12-13

## Progress
- Phase 1 (local tools) and Phase 2 (site, repository, AI toolkit, usage monitoring) are done.
- Phase 3 (2026-12-13): specification, architecture, decisions, backlog, test plan and compliance checklist written. Branch `docs/phase-3-architecture`.
- No product code yet.

## Next step
M0 in [TASKS.md](../TASKS.md): register the app with `forge create`, then run spikes F1–F8 on the dev site. F1 (shared storage across Jira and Confluence) and F2 (page-update events) gate everything else.

## Waiting on the owner
- Official Devpost rules: automated fetch returns 403. Paste the rules text or confirm the rows in [COMPLIANCE.md](COMPLIANCE.md).
- Decisions D-006, D-009, D-010, D-011 (Proposed) in [DECISIONS.md](../DECISIONS.md).
- F9: whether the Developer Console requires a payment method for free-tier Forge usage.

## Environment
- Windows 11, VS Code. Node.js 24.24.0, npm 11.21.3, Git 2.51.0, Python 3.13.7.
- Forge CLI 16.1.0, GitHub CLI 2.101.0, Claude Code 2.1.346.
- Keep Node on 24.x or 22.x: the Forge CLI does not list 26.

## Services
- Demo site: https://one-atlas-euwq.atlassian.net (expires 2027-03-13).
- Repository: https://github.com/moonylit/BLACKOUT (private, default branch `main`).

## Verification
Checked manually by the owner on 2026-12-13, on the demo site:
- Jira works.
- Confluence is accessible.
- Rovo Chat retrieved and summarized real Jira workspace data.

## Forge AI toolkit
- MCP servers `forge` and `ads-mcp`: `.mcp.json` (Claude Code), `.codex/config.toml` (Codex). Claude Code asks for approval on first use.
- Skills are not committed. After cloning, run:
  `forge skills install -a claude codex --scope project`

## Usage tools
- Report: `node tools/usage/report.mjs` (inside a Claude Code session).
- Status line: `.claude/settings.json`. Terminal CLI only; not confirmed in the VS Code chat panel.
- Tests: `node --test --experimental-test-coverage tools/usage/lib.test.mjs`

## Open items
- Claude Code: MCP servers `forge` and `ads-mcp` await the owner's approval (run `claude` in this folder).
- Codex (desktop app, CLI 0.167.0-alpha.4.1, not on PATH): `codex mcp list` does not show the project servers. Trust this folder in Codex, then recheck.
- GitHub: `gh` authenticates only through a `GH_TOKEN` user environment variable. Owner to switch to `gh auth login --web`. `git push` works without the variable.
- Status line rendering is unconfirmed.
- Toolchain is chosen (TypeScript 6.0.x, ESLint, Prettier, Vitest); installed with the scaffold (S1).
