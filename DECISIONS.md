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

## D-017 Run identity and ordering — Accepted 2026-12-13
A run is skipped only if its exact key (page version, suite revision, evaluator version) exists. Runs are ordered by `runOrder` = (page version, suite sequence, evaluator version); the runbook's latest pointer moves forward only through a conditional custom-entity transaction. Suite and evaluator changes therefore rerun the same page version.

## D-018 Verified attribution only — Accepted 2026-12-13
On regression, every version between the last passing and the current one is evaluated. A version and editor are named only when all of them were read (VERIFIED); otherwise the UI, tickets and Rovo show a version range and no editor.

## D-019 Approval publishes; everything else stays restricted — Accepted 2026-12-13
Approval requires explicit confirmation that the test's title, procedure and assertions will be shown to everyone who can view the runbook. Without it the test is not approved. Drafts, incident excerpts and summaries stay restricted to users who can browse every source incident. No fallback store (for example Jira issue properties) holds incident-derived content until its access control is verified.
Implemented: an incident-derived draft (and a draft-only test's title) is shown only to page editors who can browse every source issue, and approving it needs a second confirmation that the incident-derived content is published. Until incident ingestion adds a Jira scope, the issue check refuses every source. Permission checks fail closed: 401, 403 and 404 deny; 429, 5xx and network failures are retried briefly and then reported as "busy", never as a denial.

## D-020 Page-level authorization on inputs and listings — Accepted 2026-12-13
Every page ID taken from input and every runbook listing is checked per page as the user; pages the user cannot view are omitted.

## D-021 Disposable schemas in an isolated Forge app — Accepted 2026-12-13
Feasibility checks that declare custom entities run in a separate, disposable Forge app. Entities reach the BLACKOUT app only in their final form, because deployed entities and attributes cannot be deleted.
Note 2026-12-14: the conditional-write and index mechanics were proven in the feasibility app (F5); the BLACKOUT entities (`runbook`, `test_case`, `test_revision`, `test_run`) follow §5 of the architecture and were not separately trialled.

## D-022 Remediation for confirmed FAIL only, one ticket per episode — Accepted 2026-12-13
Supersedes the deduplication key in D-010. Key = `sha256(pageId, testId, lastPassingVersion ?? 'never')`, so test edits do not create new tickets. Tickets carry a dedupe label that is searched before a stale claim is taken over. REVIEW REQUIRED never creates a ticket.

## D-023 Minimal assertion editor and Rovo actions — Accepted 2026-12-13
P0 editor: one simple form per assertion kind, alias list, check against the current runbook; no scoped or condition assertions in the editor. Rovo: four actions (`get-runbook-status`, `explain-test-failure`, `propose-tests`, `create-remediation-task`).

## D-024 No trashed/deleted page triggers; hourly reconciliation — Accepted 2026-12-13
Those events require `write:confluence-content`. Trashed or deleted pages are detected on the next read. An hourly scheduled job reruns active runbooks whose current version has no run, covering dropped or late events.

## D-025 Development harness webtrigger — Accepted 2026-12-14 (temporary); removed 2026-12-14
Removed: the webtrigger, its function, its handler, the demo-page helper, its synthetic authorization and the `write:page:confluence` scope are deleted.
Approved for development testing only; it is removed completely before submission (task H5). A webtrigger lets the end-to-end check run without a browser: create a demo page, switch it between fixture versions, seed and approve the payments tests, run, and read sanitised status. It answers 404 unless the `x-blackout-dev-token` header matches the encrypted `BLACKOUT_DEV_TOKEN` variable, which is set only in the development environment. It edits only pages whose title starts with "BLACKOUT demo:" and returns no page text or account IDs. Removal covers the manifest module and function, `src/handlers/devHarness.ts`, `src/services/demoPages.ts` if nothing else uses it, and the environment variable.

## D-026 Attribution only for page edits — Accepted 2026-12-14
Refines D-018. Only a REGRESSED result whose previous result used the same test revision at an earlier page version is attributed. New revisions, same-version reruns and unrelated edits are never attributed, and the last passing version is re-evaluated before blame is assigned, so test or evaluator changes cannot be reported as document edits.

## D-027 Empty page fails every assertion — Accepted 2026-12-14
A page with no evaluable blocks fails every assertion with `NO_CONTENT`, including `absent`, because a wiped runbook must not pass.

## D-028 Page events are not filtered by `selfGenerated` — Accepted 2026-12-14
Feasibility testing showed app-made edits arriving with `selfGenerated: false`, and the app's own demo edits must be tested anyway. Events are therefore handled the same whatever the flag says. Loops cannot occur because runs only write Forge storage, never page content; duplicates are harmless because the run key (page version, suite revision, evaluator version) makes a repeat a no-op.

## D-029 Conditional runbook state, authoritative suite and history epochs — Accepted 2026-12-14
Every runbook write replaces the whole record conditioned on its strictly increasing `updatedAt` and is re-applied on conflict; the suite sequence and published run only move forward, and availability follows the newest observation. Approval and retirement commit the test, its revision and the runbook's suite in one transaction. The suite and the published run are stored on the runbook and read directly, because index queries are eventually consistent. Confluence can delete historical versions and renumber later ones, so the run key includes an epoch that increases when the published version disappears or changes content; attribution never crosses an epoch, and a still-failing result is re-checked against the versions since the last run before keeping its editor. Runs keep outcomes but trim evidence above 200 KB. An hourly scheduled trigger repairs anything an interruption left incomplete. Contrary to D-024, it queues every runbook with tests rather than only those without a run for the current version, because that cannot be known without reading the page.

## D-030 Incident extraction through the issue panel and two Rovo actions — Accepted 2026-12-14
Amends D-023. Drafts come from the incident they cite: the issue panel (manual path) and the Rovo agent both name recovery steps by ID, and the server re-reads the incident as the user and recomputes the steps, so a draft's sources are always text that is in the incident. Rovo gets a fifth action, `read-incident` (GET), because app agents see only what actions return; it sends the incident's extracted steps (excerpts of at most 500 characters) to Rovo as the user, labelled as data. `propose-tests` stores drafts only. Links from incidents to tests are keyed by issue ID, which survives a project move. The release omits the demo setup described in D-011. The global page only reads existing incidents in a project specified by the user.

## D-031 Remediation tickets from page editors, shared on confirmation, without incident content — Accepted 2026-12-14
Amends D-010 and D-022. A ticket is created from the page view, as the user, by someone who can edit the runbook, for a test that passed before and fails in the current published run of the version they view; the server revalidates this on every request, and REVIEW REQUIRED never qualifies. The user chooses the destination Jira project and confirms that the test's title, procedure and failed checks are shared with that project's audience; a project in which Jira offers the user no issue type is refused before anything is recorded. Tickets carry only BLACKOUT's approved test definition, reason codes, version numbers, a link to the page version and a recommended correction per failed check. Unlike D-010 they carry no incident keys, because a key in a ticket is visible to everyone in the destination project whether or not they may see the incident; nor do they carry page snippets, assertion details or the editor. When a later page version passes, BLACKOUT marks the episode resolved and leaves the ticket for its owner to close. The automatic mode of D-010 is not built. An existing record blocks a second ticket for users who cannot view the first one, and its key is not disclosed to them. Because the label search runs as the clicking user, an attempt that never finished can be retried only by the person who started it; if that person cannot, the episode gets no ticket from BLACKOUT.

## D-032 Rovo reads runbook results through the page view and creates no tickets — Accepted 2026-12-14
Amends D-023 and D-030. The agent has three actions: `read-incident`, `propose-tests` and `get-runbook-status`. One `get-runbook-status` covers both planned GET actions, including `explain-test-failure`: it returns the page view's own data (the same permission checks, evidence only for the version the user views, incident and ticket keys only when Jira lets the user browse them, no editor), optionally focused on one test, with a freshness flag, plain-language reason meanings, the recommended correction per failed check and a note that documented coverage is not proof of infrastructure recovery. The runbook comes from the input (page link, ID or title words matched only against runbooks the user can view), else from the Confluence page Rovo is open on. `create-remediation-task` is not built: tickets are created only from the page view (D-031), so there is one ticket path, and the agent reports remediation status. After saving a draft, `propose-tests` returns how its checks evaluate on the current page version, as a preview that is neither a run nor stored. Rovo proposals are also rejected when a threshold subject or config key is not found, by the engine's own matchers, in the chosen recovery steps, or when an order check links anything but actions and commands; checks a person writes are not restricted.

## D-033 Read-only report views: run history, checks preview and byline status — Accepted 2026-12-15
The redesigned UI reads four things the page view did not return, all read-only and all as the user. `getPageState` returns the page view together with the page's history; `getRunbookReport` returns the same for a page ID chosen on the global page, accepted only as a well-formed ID and checked by the same page-view permission. History is at most the latest ten page versions of the current epoch, one entry per version from its latest run, with counts, test IDs and the regression/fix transitions only: no snippets, explanations, editors or incident content, and remediation records as counts without keys. `previewChecks` evaluates draft checks on the page's current version with the run engine, read as the app after a page-view check, and returns outcomes and reason codes only; nothing is stored, so a preview can never become a result or a regression. The byline title comes from a `dynamicProperties` function: counts of approved tests passing, shown only to users who can view the page and only for a current run of the version they view; otherwise "Tests pending", and any error keeps the static title. No storage schema, new background process or scope is added. Theme styles need `permissions.content.styles: unsafe-inline`, because `view.theme.enable()` injects style tags.

## D-034 Minimize stored evidence and report retained account activity — 2026-12-15

The [Forge privacy guide](https://developer.atlassian.com/platform/forge/user-privacy-guidelines/) covers Forge-hosted data. [Atlassian's account ID clarification](https://community.developer.atlassian.com/t/do-i-have-to-implement-personal-data-reporting-in-my-oauth2-app/54402/9) concerns identifiers alone. BLACKOUT stores no separate profile directory, but it links people to operations and timestamps. Requirements can also contain personal details. Declare personal data and use the [native reporting helper](https://developer.atlassian.com/platform/forge/runtime-reference/privacy-api/) with [report:personal-data](https://developer.atlassian.com/platform/forge/manifest-reference/scopes-forge/).

Keep approved requirements and the fact and time of an approval independent of the approver's identity. Reconstruct evidence from authorized content instead of persisting copies for later redaction. Remove invalidated identity links on either response. There are no profile fields to refetch. Only a fresh action after an update can establish a new link. Closure permanently suppresses the account within the installation.

The account API cannot identify who is described in arbitrary prose, commands or assertions. Treat requests concerning that text as requiring a separate review of the named records and downstream Jira copies. Automatically changing an operational assertion could make a dangerous procedure appear to pass. No generic free-text erasure guarantee is made.

## D-035 Restore view, Rovo fix suggestion and a quiet byline — Accepted 2026-12-21
A failing test that passed before shows the exact text of its last passing version for each failed check. The version is read live from the page's history as the signed-in user, with the existing `read:page:confluence` scope, after the page-view check, and evaluated again with the same test revision; the blocks its checks matched are returned (at most 12, each cut at 2,000 characters), marked by whether the same text is still on the current version. Nothing is stored and nothing is written to Confluence: the person copies the text, opens Confluence's own version comparison or edits the page. If that version no longer passes the test as approved now, or Confluence no longer returns it, no text is shown. A fourth Rovo action, `suggest-runbook-fix` (GET), returns the same text with the breaking version (by version, never the editor) and the wording to put back. The failing card's badge names the breaking version and when BLACKOUT's run found it. Pages without approved tests keep the manifest's static "BLACKOUT" byline instead of "Set up tests", because most pages are not runbooks. No scope, storage entity or background process is added.

## D-036 Fewer steps between an edit, its result and its fix — Accepted 2026-12-21
The byline dialog checks the version being viewed as soon as it opens when that version has no result, using the same `runNow` resolver, then reloads itself a few times until the result is stored; Run now stays for a fresh check. When the app cannot read the page (INACCESSIBLE, or ORPHANED while the user can view it, which in practice is a missing space permission), the dialog says so and lists the Viewer-role steps instead of showing results as pending. Drafts the user can approve are announced at the top of the dialog, can be approved together with one set of the same confirmations (each is still approved by its own `approveTest` call), and an editor's byline reads "N drafts to approve" on a page with drafts and no approved tests: a count of drafts that editor could see, no draft text. Retiring a test and discarding a draft ask for confirmation, since neither can be undone. The incident panel marks steps whose check is already in a visible draft or approved test from that incident (compared by check, because stored sources keep no quotation) and saves every remaining step as its own draft in one click. A remediation ticket can be created from the full report: `createRemediation` takes the page from the payload when it is not opened on a page, and the service's edit-permission and same-page checks apply unchanged. The report's version history links to Confluence's own comparison with the previous version. No scope, storage entity, manifest change or background process is added.

## D-037 Dismissed incident steps stay dismissed in the browser — Accepted 2026-12-21
**Not this step** in the Jira panel is remembered in the person's own browser storage (`localStorage`), keyed by incident ID, holding only the step IDs that the incident still has. Step IDs are short digests of the step's place and text, and D-034 keeps excerpt digests out of Forge storage, so this is not stored by the app: nothing is sent to BLACKOUT, and it needs no account-data reporting. It is per person and per browser, which fits a reviewer's own triage. **Show N hidden steps** removes the entry. Where the frame blocks storage, the panel forgets on close, as before. Disclosed in the privacy policy.

## D-038 Break alerts open the remediation ticket as the app — Accepted 2026-12-21
Without alerts nobody learns that a runbook regressed until someone opens the page. Forge offers no email, and Slack or Opsgenie would need external egress, a new permission. Jira already notifies people, and the app already holds `write:jira-work`, so an editor can turn on alerts per runbook: a published run that shows a confirmed regression (FAIL after a pass, never a gap or REVIEW REQUIRED) then opens that episode's remediation ticket as the app, through the same claim, label and one-ticket-per-episode path as the button (D-022, D-031). This relaxes D-010 for opted-in runbooks only: the editor who turns alerts on confirms once that failing tests are shared with the project, and must themselves be able to create issues there; the app must be able to as well, which Jira grants through the project's permission scheme (by default the `atlassian-addons-project-access` role). An app-created ticket has no assignee, so the failing revision's approver and the test's creator are added as watchers; their accounts are already stored and reported (D-034), and the setting itself stores none. When Jira refuses the ticket or the watchers, editors see why and the button stays. No scope, manifest entity or background process is added; the setting is a plain storage key.

## D-039 Editing a test, and approving a hand-written test at once — Accepted 2026-12-21
An intentional runbook change used to leave a test failing until it was retired and written again, losing its history. Editing a draft now changes it in place. Editing an approved test stores a draft of its next revision on the same test; the approved revision keeps running until an editor approves the edit through the existing approval, which creates revision N+1 (D-009, D-019). The run engine already treats a new revision as NEW, so an edit never reads as a regression or a fix. The title and severity of an approved test stay as approved, because they were published with it; the source incidents stay attached, so approving the edit checks access to them again. A pending edit counts as a draft to approve and can be discarded without touching the approved revision. A test written by hand, with no source incident, can be saved and approved in one step: the form shows the same publication confirmation and calls the existing approval. The editor also sets a test's severity. No scope, entity or background process is added.

## D-040 Incident steps are proposed as the instruction alone — Accepted 2026-12-22
A recovery step's first sentence often carries its explanation: "Drain the payment queue so no new transactions are accepted." Used whole as an action phrase, a rewording or negation of the step on the page read as "not found" instead of "prohibited" or "hedged", so people had to edit every proposal. Extraction now cuts the explanation after the instruction: a purpose or reason (so, so that, because, since, to avoid, to prevent, in order to), a duration (until), a relative clause (which) or anything after a semicolon. Conditions (if, before, when) are kept, because they change what the step requires, and a cut that would leave fewer than two words keeps the whole sentence. Only proposals change: approved tests and the evaluator are untouched, so no result changes and `EVALUATOR_VERSION` stays.
