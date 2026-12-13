# Decisions

Short decision log. Status: **Accepted**, **Proposed** (needs the owner's approval), or **Superseded**. Add new entries at the end; never rewrite an accepted entry, supersede it.

## D-001 One Forge app; Confluence required, Jira optional — Accepted
Runbooks live in Confluence, so Confluence governs install, storage residency and uninstall. Jira is an optional connected product. Installation ID and storage are shared (docs; spike F1 confirms). The required product cannot be changed once the app has installations, so this is fixed before the first install.

## D-002 Atlassian-hosted only (Runs on Atlassian) — Accepted
No egress, remotes, providers or dynamic web triggers. Keeps data in the customer's Atlassian cloud, satisfies the out-of-scope list and keeps `forge eligibility` passing.

## D-003 Custom UI with Atlaskit, not UI Kit — Accepted
The CI-style interface (expandable results, diff view, history timeline) needs layout control that UI Kit does not offer. Costs: larger bundle and possible CSP settings; spike F3 checks both.

## D-004 ADF as the document format; no Cheerio — Accepted
`body-format=atlas_doc_format` gives structured JSON (headings, lists, panels, code blocks), which the engine needs for ordering, scope and polarity. HTML scraping would lose structure and add a dependency.

## D-005 Deterministic evaluation decides outcomes — Accepted
Outcomes come only from the rule engine over approved assertions. AI may propose tests and explain failures; semantic matching (P1) may only downgrade FAIL to REVIEW REQUIRED, never upgrade to PASS.

## D-006 No Forge LLM — Accepted 2026-12-13
No Forge LLM spending (it has no free allowance). Draft tests come from the Rovo agent's `propose-tests` action, deterministic extraction, or manual creation, which is the fallback when Rovo is unavailable. AI never decides a final PASS or FAIL.

## D-007 Store evidence pointers and short excerpts, not documents — Accepted
Runs store block hashes and ≤ 300-char snippets; tests store ≤ 500-char incident excerpts. Before-and-after diffs are fetched live as the viewing user.

## D-008 Background runs as the app; viewing as the user — Accepted
Triggers have no user context. Results are shown only on the page they describe; Jira evidence is filtered by the viewer's Jira permissions.

## D-009 Approval requires page edit and source incident access — Accepted 2026-12-13
An approver must be able to edit the linked runbook page and browse every source incident of the test. Both checks run server-side, as the user, in the approval resolver; the UI only mirrors them. Stored incident excerpts are returned only to viewers who can browse the source issue at read time. Optional "four-eyes" setting (author cannot approve) defaults off.

## D-010 Remediation: one-click by default, automatic opt-in — Accepted 2026-12-13
One-click creation as the user is the default. Automatic creation as the app is a per-runbook setting, off by default. Both paths use the same deduplication key, `sha256(pageId, testId, revision, firstFailedVersion)`. Tickets never copy incident excerpts or page snippets; they contain the test title, failure reason code, page version link and incident keys, so Jira and Confluence enforce access when followed.

## D-011 Demo data in a selected, dedicated project and space — Accepted 2026-12-13
The admin selects a dedicated Jira project and Confluence space for the fictional data. Setup creates labelled objects and records their IDs; it never edits existing content. Cleanup deletes only recorded IDs that still carry the demo label. Setup warns when the selected project or space already contains other content.

## D-012 Timestamps as ISO strings — Accepted
Custom Entity `integer` is 32-bit, so epoch milliseconds do not fit.

## D-013 TypeScript pinned to 6.0.x — Accepted
`typescript-eslint` 8.75 requires TypeScript `<6.1.0`; TypeScript 7.0 is out of range.

## D-014 No Playwright in P0 — Accepted
Custom UI runs in Atlassian-hosted iframes behind Atlassian login, so browser automation against the real site is brittle. Coverage comes from engine unit tests, service integration tests with mocked `@forge/api`, React Testing Library, and a scripted smoke test on the real site. Revisit after P0.

## D-015 Rovo agent is scheduled right after P0 core — Accepted
It is P1 in scope terms but is the bonus target and step 8 of the demo, so it is built on Dec 18, before polish.

## D-016 Stay within the Forge free allowance — Accepted 2026-12-13
Atlassian's developer-space billing documentation states that no payment method is needed while usage stays within the free thresholds. BLACKOUT must stay within them: no paid capabilities (Forge LLM, SQL, containers), bounded KVS writes, short function timeouts, and a usage check before submission.
