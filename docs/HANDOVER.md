# Handover

Last updated: 2026-12-14

## Progress
- Local tools, dev site, repository, Forge AI toolkit and usage monitoring are set up.
- 2026-12-13: specification, architecture, decisions, backlog, test plan and compliance checklist written and approved. All decisions accepted; official rules verified; billing confirmed free within thresholds. Merged in PR #1; approved decisions in PR #2.
- 2026-12-13, branch `feat/forge-foundation`: review decisions recorded (D-017–D-024); feasibility app deployed and run (F1 storage, F2 events, F4 as app, F5 pass; results in `spikes/feasibility/README.md`); BLACKOUT registered, deployed to development and installed on Confluence + Jira; page edit → trigger → queue → consumer verified; `npm run check` green.
- 2026-12-14, branch `feat/regression-engine` (based on `feat/forge-foundation`): engine core E1–E6 (schemas, ADF normaliser, polarity, matchers, evaluator, regression classifier and attribution); `EVALUATOR_VERSION` 1.0.0. Results in TESTING.md. Not yet wired into the run handlers or deployed, so the dev site still shows "Evaluator 0.1.0".
- 2026-12-14, same branch: attribution limited to page edits (D-026), empty-page rule (D-027), payments goldens (E7); custom-entity storage, run service (events, Run now, test changes; duplicate-run and stale-write guards; version-aware attribution), manual test authoring and approval with server-side permission checks, basic byline and global-page UI, and a token-gated development harness (D-025, Proposed). `npm run check` green (192 tests); UI builds. Not deployed: the Forge CLI is not logged in, and `forge lint` has not been run on the new manifest.

## Next step
1. Owner: `forge login`.
2. `forge lint`, `forge deploy -e development`, wait until `forge storage entities indexes list -e development` shows every index ACTIVE, then `forge install --upgrade` if scopes changed.
3. Set `BLACKOUT_DEV_TOKEN` as an encrypted development variable (`forge variables set -e development --encrypt`), create the `dev-harness` webtrigger URL, redeploy.
4. Harness walkthrough in BLKOPS: `create-page` (v1) → `seed-tests` → `status` all PASS → `set-page` v2 (drain removed) → drain and order REGRESSED, attributed VERIFIED to v2 → `set-page` v1 → FIXED; `run` again → EXISTING. Check `forge logs`.
5. Owner D-025 decision; then tick R1/A4 in TASKS and log the site results in TESTING.
Still unverified in the browser (owner): the new byline and global page, plus feasibility byline and issue panel (F1 as user), editor-created live docs and `snapshotted` events, restricted-page reads, F3, F6, F7.

## Known issues
- Vitest 5.1.2 on Windows sometimes fails every file at collection with "Cannot read properties of undefined (reading 'config')" at the first `describe`. Not reproducible on demand; a rerun passes. The persistent module cache is disabled in `vitest.config.ts` because a stale entry once reproduced it consistently.

## Waiting on the owner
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
- Apps: BLACKOUT `83928662-…` and feasibility `a7928a9e-…` in developer space BLACKOUT; development installs only. Test data: BLK-1 and BLKOPS page 3866633.
