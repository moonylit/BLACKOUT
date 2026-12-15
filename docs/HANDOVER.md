# Handover

Last updated: 2026-12-15

## Progress
- Local tools, dev site, repository, Forge AI toolkit and usage monitoring are set up.
- 2026-12-13: specification, architecture, decisions, backlog, test plan and compliance checklist written and approved. All decisions accepted; official rules verified; billing confirmed free within thresholds. Merged in PR #1; approved decisions in PR #2.
- 2026-12-13, branch `feat/forge-foundation`: review decisions recorded (D-017–D-024); feasibility app deployed and run (F1 storage, F2 events, F4 as app, F5 pass; results in `spikes/feasibility/README.md`); BLACKOUT registered, deployed to development and installed on Confluence + Jira; page edit → trigger → queue → consumer verified; `npm run check` green.
- 2026-12-14, branch `feat/regression-engine` (based on `feat/forge-foundation`): engine core E1–E6 (schemas, ADF normaliser, polarity, matchers, evaluator, regression classifier and attribution); `EVALUATOR_VERSION` 1.0.0. Results in TESTING.md. Not yet wired into the run handlers or deployed, so the dev site still shows "Evaluator 0.1.0".
- 2026-12-14, same branch: attribution limited to page edits (D-026), empty-page rule (D-027), payments goldens (E7); custom-entity storage, run service (events, Run now, test changes; duplicate-run and stale-write guards; version-aware attribution), manual test authoring and approval with server-side permission checks, basic byline and global-page UI, and a token-gated development harness (D-025, Proposed). `npm run check` green (192 tests); UI builds. Deployed to development (app 3.1.0, install upgraded).
- 2026-12-14, dev site: harness walkthrough on demo page 4096002 passed (7/7 PASS → drain step removed → 2 REGRESSED, VERIFIED v2, event-triggered → restored → FIXED, 7/7; Run now on an unchanged version → EXISTING). Details in TESTING.md. The harness bypasses user permission checks and the UI, so those remain unverified on the site. While the harness is deployed the app is not eligible for Runs on Atlassian.
- 2026-12-14, audit follow-up: harness contained (`BLACKOUT_DEV_TOKEN` unset and redeployed, web trigger URL deleted; the old URL now returns 404). Its code stays in this branch until H5. Feasibility app reduced to the byline, issue panel and a read-only page-event logger; its web trigger URL and `SPIKE_TOKEN` revoked; deployed as 4.0.0 with read-only scopes. Foundation scopes reduced to what current code uses; `selfGenerated` policy recorded (D-028).
- 2026-12-14, evaluator hardening (audit H1, H2, H9, M1–M4): condition binding, misleading-content polarity, bounded normalisation and termination, command, comparator and config parsing, heading and order scopes, scoped unevaluated content. `EVALUATOR_VERSION` 2.0.0; adversarial and termination goldens added. Not deployed: the dev site still runs 1.0.0, and existing runs re-evaluate under the new version once deployed.
- 2026-12-14, storage consistency and run reliability (audit H3–H8, M5, M6): conditional runbook state, atomic idempotent approval and retirement, authoritative suite and published run, epochs for rewritten history (D-029), attribution continuity, page-read validation, evidence bounds, pagination, hourly reconciliation. Not deployed; `forge lint` pending the owner's login.
- 2026-12-14, approval and permission hardening (audit M7–M10, L3): exact checks shown on approval, stable form references, numeric thresholds; permission denials told apart from transient failures (bounded retries, no cached failures, bounded concurrency); incident-derived drafts need source access and a second confirmation; harness removed (code, webtrigger, `write:page:confluence`); unavailable status confirmed by a fresh read; hourly reconciliation rotates through all runbooks via the `by-key` index. Deployed to development as 5.0.0 and the dev-site install upgraded; eligible for Runs on Atlassian; no variables or webtriggers.
- 2026-12-14, branch `feat/incident-extraction` (based on `feat/regression-engine`): Jira incident extraction. Issue panel turns a resolved incident's recovery steps into draft tests for a chosen runbook; Rovo agent with `read-incident` and `propose-tests` (D-030, Proposed); source access checked in Jira at approval and display; incident links; global page lists resolved incidents and creates the five demo incidents. Deployed as 6.0.0; install upgraded with the Jira scopes; eligible for Runs on Atlassian.
- 2026-12-14, release-blocking fixes: evaluator 2.1.0 (review counterexamples), retirement-safe approval retries, availability ordering, verified-only evidence, authoritative suite in the page view. Deployed as 5.2.0. BLKOPS had lost the app's access (page and space reads 404); the owner gave the BLACKOUT app the Viewer role in BLKOPS space settings, and Run now on page 4096002 v3 then showed 7 passed, 0 failed, 0 review.
- 2026-12-14, branch `feat/remediation`: one-click Jira remediation for confirmed regressions (D-031), verified on the dev site (BLK-7, resolved on version 7): revalidated on the server, created as the user in a chosen project, one ticket per episode (claim and label), no page or incident content, resolved in BLACKOUT by the next passing run without closing the ticket. New entity `remediation`.
- 2026-12-14, branch `feat/rovo-agent`: Rovo agent completed (D-032): `get-runbook-status` reports health, freshness, regressions, failed checks with meaning and correction, attribution by version and remediation status through the page view's permission checks; `propose-tests` previews the draft's checks on the current page; prompt rewritten for five jobs; Ask Rovo on the page view. Deployed as 6.4.0 (eligible for Runs on Atlassian). Owner verified in Rovo Chat: contextual launch, incident retrieval, proposals, confirmation, draft, preview, health, remediation awareness and regression investigation. BLK-3 showed an unnecessary order check and a reworded threshold subject; proposals are now validated against the quoted steps (deployed as 6.5.0, not re-run in Rovo Chat).
- 2026-12-15, branch `feat/ui-restyle`: theme-aware redesign of the byline dialog, full runbook report on the global page, runbook overview and incident panel; read-only report views (D-033): run history (latest 10 versions), checks preview without storage, dynamic byline status (falls back to the static title without view access). Local preview harness (`npm run preview -w static/ui`, fixtures only) checked at 360, 600 and 1320 px in light and dark. `npm run check` green (465 + 12 tests), `forge lint` clean. Deployed to development as 6.6.0 (eligible for Runs on Atlassian); the install updated without new consent.
- 2026-12-15, same branch: remediation tickets are shown only with the regression they were created for (`RemediationView.pageVersion`, from the stored record); the byline opens the report through the bridge's module target; selectable version timeline, regression cards, evidence trace, recent runs and test editor refined; B monogram in the UI and manifest icons. `npm run check` green (468 + 12 tests), `forge lint` clean. Deployed to development as 6.8.0 (eligible for Runs on Atlassian); the install updated without new consent. The reported byline overflow could not be reproduced in the preview harness (240–360 px, long unbroken text); wrapping was hardened and needs a check in Confluence.
- 2026-12-15, branch `fix/release-readiness` (release acceptance defects): drafts built from a Jira comment are shown and approvable only if the user can read that comment (`canReadComments`, fail closed); cached results and evidence are current only if the page content at that version still matches the run's `contentHash`, otherwise they are withheld as pending and remediation is refused; a remediation ticket is resolved at the verified recovery version, so a missed recovery no longer ties it to a later episode, and a recovery card shows only the ticket it resolved; regressions beyond the first two in the byline sit behind a disclosure with their remediation controls. A stored run whose content hash differs from the page's current content is never reused or published (an interrupted publication followed by history renumbering starts a new epoch instead), and the byline checks content identity too; a verified recovery shown by a FAIL or REVIEW_REQUIRED result resolves the earlier ticket at that version. `npm run check` green (479 + 12 tests), `forge lint` clean.

## Next step
1. Owner: upload `static/ui/public/icon.svg` (as an image) as the app icon in the developer console; it cannot be set from the manifest. Check the redesign on the dev site: byline badge (title, icon and tooltip per state), byline dialog, Open full report on the global page and back to All runbooks, issue panel (runbook choice, step preview, Save draft, Combine), and dark mode in Confluence and Jira.
2. Owner: remaining browser checks on the dev site: create a test (order rows, threshold value required), check that approval lists the exact checks, approve with the publish confirmation, retire; Run now; as a user without edit rights, confirm authoring is refused and drafts are hidden.
Still unverified in the browser: the above, plus feasibility byline (F1 as user), editor-created live docs and `snapshotted` events, restricted-page reads, F3, F7.

## Known issues
- Vitest 5.1.2 on Windows sometimes fails every file at collection with "Cannot read properties of undefined (reading 'config')" at the first `describe`. Not reproducible on demand; a rerun passes. On 2026-12-14 it failed several consecutive runs from Git Bash and cleared after a run from PowerShell; the same tree passed in a clean worktree. The persistent module cache is disabled in `vitest.config.ts` because a stale entry once reproduced it consistently.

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
