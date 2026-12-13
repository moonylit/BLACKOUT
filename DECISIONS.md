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

## D-006 No Forge LLM in P0 — Proposed
Forge LLM has no free allowance (billed per credit). Test proposals come from deterministic extraction, manual entry and the Rovo agent (`propose-tests` action, Rovo credits billed to the site's organisation, not the developer). Forge LLM is added only if the owner approves paid usage.

## D-007 Store evidence pointers and short excerpts, not documents — Accepted
Runs store block hashes and ≤ 300-char snippets; tests store ≤ 500-char incident excerpts. Before-and-after diffs are fetched live as the viewing user.

## D-008 Background runs as the app; viewing as the user — Accepted
Triggers have no user context. Results are shown only on the page they describe; Jira evidence is filtered by the viewer's Jira permissions.

## D-009 Approvers are users who can edit the runbook page — Proposed
Approval requires Confluence edit permission on the linked page, checked as the user. Optional "four-eyes" setting (author cannot approve) defaults off so a solo demo works.

## D-010 Remediation: one-click by default, auto per suite — Proposed
One-click creation as the user is the default. A per-suite setting enables automatic creation as the app. Deduplicated by `sha256(pageId, testId, revision, firstFailedVersion)`.

## D-011 Demo uses an existing Jira project and Confluence space — Proposed
Creating projects and spaces needs admin-level scopes. The demo asks the admin to pick a project and space, then creates labelled incidents, one page and seven tests. Cleanup deletes only IDs recorded in the demo manifest.

## D-012 Timestamps as ISO strings — Accepted
Custom Entity `integer` is 32-bit, so epoch milliseconds do not fit.

## D-013 TypeScript pinned to 6.0.x — Accepted
`typescript-eslint` 8.75 requires TypeScript `<6.1.0`; TypeScript 7.0 is out of range.

## D-014 No Playwright in P0 — Accepted
Custom UI runs in Atlassian-hosted iframes behind Atlassian login, so browser automation against the real site is brittle. Coverage comes from engine unit tests, service integration tests with mocked `@forge/api`, React Testing Library, and a scripted smoke test on the real site. Revisit after P0.

## D-015 Rovo agent is scheduled right after P0 core — Accepted
It is P1 in scope terms but is the bonus target and step 8 of the demo, so it is built on Dec 18, before polish.
