# Handover

Last updated: 2026-12-13

## Progress
- Local tools, dev site, repository, Forge AI toolkit and usage monitoring are set up.
- 2026-12-13: specification, architecture, decisions, backlog, test plan and compliance checklist written and approved. All decisions accepted; official rules verified; billing confirmed free within thresholds. Merged in PR #1; approved decisions in PR #2.
- 2026-12-13, branch `feat/forge-foundation`: architecture review decisions recorded (D-017–D-024); feasibility app ready in `spikes/feasibility` (F1, F2, F4, F5; procedure in its README); root tooling and CI added, `npm run check` green; first engine module (run key and run order). Nothing deployed: the Forge CLI is not logged in.

## Next step
After the owner logs in: register, deploy and install the feasibility app on the dev site (Confluence, then connect Jira), run F1, F2, F4 and F5 per `spikes/feasibility/README.md`, record results there and in TASKS.md. Then S2 (real manifest; entities only after F5). Open the foundation PR only when that works.

## Waiting on the owner
- `forge login`, then approval to register the feasibility app and create the BLACKOUT app (accepts the Forge terms). Blocks all feasibility checks.
- A dedicated Jira project and Confluence space for demo data (needed by F1/F2 and the demo).
- Optional: organiser clarification on AI coding-assistant use.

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
- `forge lint` needs a login and a registered app id, so manifests are not yet linted.
