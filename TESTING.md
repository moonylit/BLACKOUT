# Testing

## Principles
- Test behaviour, not implementation. No inflated counts: one scenario = one distinct behaviour.
- Report real numbers from real runs. A skipped or failing test is reported as such.
- The engine is pure, so most correctness is proven by fast unit tests; platform behaviour is proven on the real site.
- Coverage target: 80% lines for `src/engine` and `src/services`; reported, not gamed.

## Layers
| Layer | Tool | Scope |
| --- | --- | --- |
| Unit | Vitest | Engine (normaliser, matchers, polarity, evaluator, classifier), schemas, extraction |
| Golden | Vitest + ADF fixtures | Payments runbook v1–v4 and other runbooks; guards `EVALUATOR_VERSION` |
| Service integration | Vitest with mocked `@forge/api`, `@forge/kvs`, `@forge/events` | Run service, event handling, remediation dedupe, permissions, retries |
| UI | React Testing Library | Byline popup, issue panel, global page states and keyboard paths |
| Visual | Local preview harness (`npm run preview -w static/ui`) and Playwright screenshots | Every screen from typed resolver fixtures (passing, regression, remediation, recovered, gap, pending, not set up, loading, empty, error) at 360, 600 and 1320 px, light and dark; design-token names checked by a test |
| Platform smoke | Scripted manual checklist on the dev site | Install, events, Run now, remediation, Rovo, judge walkthrough |
| Fresh install | Clean site | Install link → demo → full walkthrough |

Commands are added with the scaffold (S1). Planned: `npm test`, `npm run typecheck`, `npm run lint`, `npm run check` (all three).

## Scenario catalog (target ≥ 50)

**Matching (E3–E4)**
1. Exact action phrase passes.
2. Approved alias passes; unapproved paraphrase fails.
3. Command matches case-sensitively; wrong case fails.
4. Command with extra flags passes only if the assertion allows arguments.
5. Command inside a prose sentence (not code) handled per assertion setting.
6. "Never drain the payment queue" fails a drain test.
7. "Do not run `X`" fails a command test for `X`.
8. Command inside a warning panel does not pass.
9. Affirmative and prohibited instructions both present → REVIEW REQUIRED.
10. Hedged instruction only ("optionally drain") → REVIEW REQUIRED.
11. Instruction under a "What not to do" heading → not counted.
12. Threshold ₹10,000 passes; ₹20,000 fails with `THRESHOLD_MISMATCH`.
13. Currency formats: ₹10,000 / 10000 INR / ₹10k / 10 thousand.
14. Two different values for one threshold → REVIEW REQUIRED.
15. Config key with expected value; wrong value fails.
16. Ordering A before B passes; reversed fails.
17. Ordering when A is missing → FAIL with reason naming A.
18. Scoped assertion matches only inside its section.
19. Condition-scoped assertion ("if lag > 30 s") requires the condition.
20. `absent` assertion fails when the forbidden step is instructed.
21. Unicode, NBSP and smart quotes normalised.
22. Nested lists keep ordinal order.
23. Tables and expand macros are searched.
24. Empty page → all tests FAIL with `NO_CONTENT`, `absent` assertions included.

**Determinism and versions (E5–E6, R1)**
25. Identical inputs → identical result hash across 100 runs.
26. Evaluator version change creates a new run key.
27. Test revision change → transition NEW, not REGRESSED.
28. PASS → FAIL → REGRESSED with correct first-failed version.
29. FAIL → PASS → FIXED.
30. FAIL → FAIL across versions keeps the original first-failed version.
31. Retired test excluded from suite revision.
32. Draft tests never run in the suite.

**Events and concurrency (R2–R5)**
33. Duplicate event for the same version → one run.
34. Late event for an older version → ignored, newer result kept.
35. Two rapid edits → final state reflects the latest version.
36. App-made and user-made edits are queued alike regardless of `selfGenerated`; repeated events for one version produce one run (D-028).
37. Events for pages without a suite ignored cheaply.
38. 429 → retry with `retryAfter`; 404 → no retry, runbook marked.
39. Trashed page → ORPHANED; restored page → ACTIVE.
40. Run now and an event for the same version → one run.

**Permissions and security**
41. User without page view cannot run or read results.
42. Jira excerpts hidden from users who cannot browse the source issue.
43. Approval rejected without page edit permission, or without browse permission on any source incident, even when the UI is bypassed.
44. Resolver rejects malformed payloads (Zod) with a safe error.
45. Rovo action ignores an `accountId` passed in inputs.
46. Incident text with prompt-injection content cannot approve tests or change outcomes.
47. Logs contain no page or incident text (log capture test).
48. Restricted page the app cannot read → INACCESSIBLE, nothing stored.

**Remediation (X1)**
49. Repeated clicks and reruns → one Jira task.
50. Crash after claim → stale claim recovered, still one task.
51. Regression recurs after fix → new task.
52. Deleted remediation issue → status shown as unavailable; new task allowed.

**Extraction and AI (A2, V2–V3)**
53. Resolution section extracted with excerpt and source locator.
54. Commands in incident comments extracted.
55. Rovo proposal failing schema → rejected with reason, nothing stored.
56. Rovo proposal stored as DRAFT, never APPROVED.

**Demo (D1–D2)**
57. Demo setup twice → no duplicates.
58. Cleanup removes only recorded objects.
59. Demo outcomes come from the engine (removing the instruction by hand produces the failure).

**Fresh install (H1)**
60. Install on a clean site, run the judge walkthrough end to end.

**Added with approved decisions**
61. Automatic remediation is off for a new runbook; turning it on creates exactly one task per regression.
62. Remediation ticket body contains no incident excerpts or page snippets.
63. Excerpt from an incident restricted after approval is hidden at read time.
64. Demo setup warns on a non-empty project or space and never edits existing content.
65. Rovo unavailable → manual creation still works end to end.

**Added with the architecture review**
66. Approving a test reruns the current page version and updates health.
67. Edits v5, v6, v7 evaluated only at v7 → regression attributed to the true first failing version; if any version is unreadable, a range with no editor.
68. Approval without the publication confirmation is rejected; the test stays restricted.
69. Global page and Rovo omit runbooks the user cannot view.
70. REVIEW REQUIRED never creates a remediation ticket.
71. Editing a failing test's revision does not create a second ticket.
72. A run with a phrase matching 50 blocks stays under the object size limit.

## Live verification limits

Restricted Jira comment access passed simulated authorization tests. A live check with two independently authenticated accounts remains outstanding. The production installer was verified through site selection. Installation on a clean site by an independent administrator remains unverified.

## Results log
Record each milestone's real results here: date, command, passed / failed / skipped, coverage.

| Date | Milestone | Result |
| --- | --- | --- |
| 2026-12-14 | Engine core (E1–E6) | `npm run check`: lint, format and typecheck clean; Vitest 164 passed, 0 failed, 0 skipped; usage-tool tests 12 passed. Engine coverage (v8, `src/engine`): 95.8 % statements, 86.6 % branches, 97.6 % lines |
| 2026-12-14 | Goldens, storage, run service, UI | `npm run check`: lint, format and typecheck clean; Vitest 192 passed, 0 failed, 0 skipped (golden payments v1–v4: 5; run service: 9; authoring and permissions: 7); usage-tool tests passed. UI build passed. Coverage not measured (`@vitest/coverage-v8` not installed) |
| 2026-12-14 | Dev site walkthrough (app 3.1.0, page 4096002, via harness) | v1: 7/7 PASS. v2 (drain step removed), event-triggered: 5 PASS, 2 FAIL, both REGRESSED and VERIFIED v2. v3 (restored), event-triggered: 7/7, 2 FIXED. Run now twice on v3: EXISTING. Publish to result visible about 8 s (polled every 5 s). `forge logs`: 3 runs, 0 errors, no page text. Not covered: UI, user permission checks, concurrent stale writes, retries |
| 2026-12-14 | Evaluator hardening (`EVALUATOR_VERSION` 2.0.0) | Adversarial goldens (`test/golden/adversarial.cases.ts`, expectations written before running, positive controls included): 30 of 87 as expected on 1.0.0, 87 of 87 on 2.0.0. Termination suite (each case in a worker killed at 5 s): 2 of 9 terminated correctly on 1.0.0 (6 hung, 1 stack overflow), 10 of 10 on 2.0.0. `npm run check`: lint, format and typecheck clean; Vitest 315 passed, 0 failed, 0 skipped; usage-tool tests 12 passed. UI build passed. Payments goldens unchanged |
| 2026-12-14 | Storage consistency, run reliability, attribution (audit H3–H8, M5, M6) | Reproduction tests written first and run on the unchanged code: 21 of 24 failed as the audit described (racing writes reverted `latestRunOrder` to `0` and `suiteSeq` from 3 to 2; a lagging index dropped an approved test; a lost approval response left the test out of the suite; a renumbered version returned the obsolete run; a 100-test run serialised to 1,184,649 bytes). After the change: 26 of 26. Production adapter tested through the real `@forge/kvs` client against an in-process KVS fake (`test/fakes/fakeKvs.ts`) with controlled interleavings, index lag and injected failures, including lost responses. Termination deadline now starts after worker start-up. `npm run check`: lint, format and typecheck clean; Vitest 350 passed, 0 failed, 0 skipped; usage-tool tests 12 passed. UI build passed. Payments and adversarial goldens unchanged; `EVALUATOR_VERSION` stays 2.0.0. `forge lint` not run (CLI login missing) |
| 2026-12-14 | Approval, permissions, harness removal (audit M7–M10, L3), status race, fair reconciliation | Reproduction tests written first: the status race left a readable page INACCESSIBLE on the unchanged code (fails before, passes after). New tests: form model (stable order references after row removal, empty threshold rejected, 3); assertion text (1); permission checks (401/403/404 deny, 429/5xx/network retried then transient, long Retry-After not waited, malformed answer is an error, failures not cached, bounded concurrency, incident sources refused: 7); incident-derived drafts (hidden without source access, no excerpts, approval needs access and a second confirmation: 3); reconciliation (837 runbooks: successive sweeps form one rotation, each at most 400; wrap-around once: 2); key-index listing and stored position through the real `@forge/kvs` client (1). `npm run check`: lint, format, typecheck clean; Vitest 368 passed, 0 failed; usage-tool tests 12 passed. UI build passed. `forge lint`: no errors or warnings (one major-version approval for the scope removal). Deployed to development as 5.0.0: all indexes ACTIVE (including `by-key`), no environment variables, no webtriggers, `forge eligibility`: eligible for Runs on Atlassian; dev-site installation upgraded to 5. First hourly sweep (10:11 UTC): the pre-existing runbook was listed through `by-key`, parsed and updated under the new schema; 1 run queued; page 4096002 read as 404 twice (initial and confirming read), so it is now ORPHANED; no errors logged. Not covered: browser and user-permission checks |
| 2026-12-14 | Release-blocking fixes (evaluator 2.1.0) | Reproduced first, all failing on the unchanged code: 6 review counterexamples, order with a condition scope, an in-scope include past the 100-entry tracking limit, and 40 conflicting thresholds (detail over 200 characters) (`test/golden/counterexamples.test.ts`, 9 of 9 failed); an approval retry re-adding a retired test (failed); an older failed read overriding a newer successful one (failed); a run from an earlier epoch, evidence for another page version and a test outside the suite shown in the page view (3 of 3 failed). After the fixes all pass, with existing adversarial controls and payments goldens unchanged. `npm run check`: lint, format, typecheck clean; Vitest 384 passed, 0 failed; usage-tool tests 12 passed. UI build passed. Deployed to development as 5.1.0 and 5.2.0; `forge deploy` reports both eligible for Runs on Atlassian. Page 4096002 (exists for users): the app's read returns HTTP 404 and listing its space as the app also returns 404 (Run now, 11:13 UTC), so the app had lost access to the BLKOPS space. After the owner gave the app the Viewer role in BLKOPS, Run now on version 3: 7 passed, 0 failed, 0 review |
| 2026-12-14 | Jira incident extraction | Extraction (`src/services/extraction.test.ts`): the five demo incidents plus three differently formatted ones (labelled comment with inline command, "Recovery steps:" lead-in, console snippets next to a log) give the expected steps, 7 of 7. Incident service: Jira 404 refused, 5xx reported as busy, unresolved incidents propose nothing, drafts cite recomputed steps and are linked, stale step IDs are a conflict, page edit is required; an incident draft is approved only with source access and both confirmations, then the existing run gives PASS; source keys and linked tests shown only within the viewer's permissions (7). Rovo actions: incident from the Rovo context wins over the input, draft only with injected incident text, invalid proposals rejected with a reason and nothing stored, user taken only from the invocation context (4). Jira reads and demo incidents (6), real source-access check (2). `npm run check`: lint, format, typecheck clean; Vitest 410 passed, 0 failed; usage-tool tests 12 passed. UI build passed. `forge lint`: no errors or warnings (one major-version approval for the Jira scopes). Deployed to development as 6.0.0, dev-site install upgraded to 6 (`read:jira-work`, `write:jira-work` consented), `incident_link` indexes ACTIVE, `forge eligibility`: eligible for Runs on Atlassian. Not run on the site yet: demo incidents, issue panel, Rovo agent, approval of an incident-derived test |
| 2026-12-14 | Dev site incident-to-test walkthrough (app 6.1.0, page 4096002) | 6.0.0 could not create the demo incidents: all 11 demo ADF documents failed Atlassian's schema (`version` not on the root node). Fixed, with Jira refusals now logged (status and Jira's message only); Vitest 412 passed, 0 failed. On the site: demo incidents BLK-2 to BLK-6 created, recovery steps extracted from BLK-2, a draft with two assertions saved, approved with both publication confirmations, and the automatic run gave 8 of 8 PASS (log: `TEST_CHANGE`, 14:47 UTC). Not covered: Rovo agent, a user without incident or edit access |
| 2026-12-14 | Jira remediation (app 6.2.0) | Service tests written first (`src/services/remediation.test.ts`, 9): a regression on the payments page gives one ticket holding the procedure, reason codes, checked and last passing versions, page-version link and corrections, and no editor or page snippets; 5 concurrent and 10 repeated clicks create one ticket; REVIEW REQUIRED, passing and never-passing results are refused; stale results, another page, non-editors and unconfirmed sharing are refused; a project without create permission is refused with nothing claimed; a failed creation is retried and a ticket created anyway is found by its label; a fresh claim is pending and a stale one is taken over; a corrected page (v3) marks the episode resolved without a Jira call and a recurrence (v4) gets a second ticket; the key is shown only to users who can browse it. Removing the resolution step makes the resolution test fail. Jira adapter (2) and KVS adapter (1) tests. Ticket documents checked against Atlassian's ADF JSON schema (4 variants valid; a document without the root version rejected). `npm run check`: lint, format, typecheck clean; Vitest 424 passed, 0 failed; usage-tool tests 12 passed. UI build passed. `forge lint`: no issues. Deployed to development as 6.2.0, `remediation` indexes ACTIVE, installation up to date, eligible for Runs on Atlassian. Not run on the site yet |
| 2026-12-14 | Dev site remediation walkthrough (app 6.2.0, page 4096002) | Version 5: 8 of 8 PASS. Version 6: 5 of 8 PASS, three regressions. BLK-7 created with verified evidence, a clickable runbook link and the recommended correction. Version 7: 8 of 8 PASS and the regression marked resolved in BLACKOUT |
| 2026-12-14 | Unfinished remediation attempts | Test written first, failed before the change: after a creation whose answer is lost, an editor who cannot see the ticket is told the attempt did not finish (no key, nothing created) and the person who started it recovers the ticket. `npm run check`: lint, format, typecheck clean; Vitest 425 passed, 0 failed; usage-tool tests 12 passed. UI build passed. `forge lint`: no issues |
| 2026-12-14 | Rovo agent actions (app 6.4.0) | Service tests (`src/services/insight.test.ts`, 8): a current regression is reported with its failed check, meaning, correction, last passing version 1 and verified failing version 2, and never the editor; a user viewing another version is told the results are stale and gets no page evidence; the remediation ticket key and link only for a user who can browse it; a page the user cannot view is refused; focus on one test by title words; runbook names match only runbooks the user can view, links are taken as given, ambiguous names list candidates; the draft preview returns outcomes without page text. Rovo actions (+3): the Confluence page in context is used, a model-supplied page the user cannot view is refused, no visible runbook gives a reason; `propose-tests` returns the preview. Site link from the user's page read, https only (+1). `npm run check`: lint, format, typecheck clean; Vitest 437 passed, 0 failed; usage-tool tests 12 passed. UI build passed. `forge lint`: no issues. Deployed to development as 6.4.0, eligible for Runs on Atlassian; install at major 6, up to date. Not run in Rovo Chat yet |
| 2026-12-14 | Dev site Rovo Chat walkthrough (app 6.4.0) | Owner verified contextual launch, incident retrieval, structured proposals, confirmation before saving, draft creation, evaluation preview, runbook health, remediation awareness and regression investigation. On BLK-3 the agent proposed an unnecessary order check between an action and a threshold, and the threshold subject "refund amount" failed although the runbook states the value with "refunds" |
| 2026-12-14 | Proposal validation (app 6.5.0) | Test written first, failed before the change (`src/handlers/rovo.test.ts`): a threshold subject or config key not in the chosen steps is rejected with a reason and nothing is stored, as is an order check over a threshold; "refunds" is accepted. Prompt now asks for source wording and no tables. `npm run check`: lint, format, typecheck clean; Vitest 438 passed, 0 failed; usage-tool tests 12 passed. `forge lint`: no issues. Not re-run in Rovo Chat |
| 2026-12-21 | Saved steps after an edit, dismissed steps, byline draft count | Tests written first, both failed before the change: a step saved after Edit shortened its phrase (walkthrough step 5.2) shows as saved on a later visit, while a step from another place in the incident, a check that forbids the step and a phrase that is not whole words of the step do not (`src/services/incidents.test.ts`); the byline keeps **Tests 1/1** when the permission check behind the draft count fails (`src/services/readViews.test.ts`); a step marked **Not this step** stays hidden when the panel opens again, only for that incident, only step IDs the incident still has are kept, showing hidden steps removes the entry, and missing or damaged browser storage is ignored (`static/ui/src/dismissedSteps.test.ts`). `npm run check`: lint, format and typecheck clean; Vitest 535 passed, 0 failed. Not tried on a live site |
| 2026-12-21 | Coverage gaps, incident marks and links, page suggestions, approval date, CSV (D-041) | Coverage (`src/services/coverage.test.ts`, 7): titles and pages under a Runbooks page count, other pages and parent loops do not; only spaces of runbooks the user can view are listed, the busiest first; watched pages are left out; truncation is reported; no runbooks means no listing. Space page listing as the user (3): cursor followed, limit reported, a refused space lists nothing and 5xx is transient. Incident list marks (4): drafts counted only for editors who can view the page, approved tests counted for viewers, unreadable links leave no mark. Incident links (2): smart links, link marks and typed URLs to Confluence pages, once each; pages the user cannot view or on another site are not offered. Page steps and suggestions (6): steps under recovery-style headings, numbered list fallback, covered steps marked, a suggestion saves as a valid manual draft, editors only, page read as the user. Approval date shown without the approver (1). CSV cells quoted, formulas neutralised, header and BOM, dated name (4); search (1). `npm run check`: lint, format, typecheck clean; Vitest 582 passed, 0 failed after merging main with PR 19. UI build passed. Not run on a site: listing pages of a space as the user, the CSV download in the Forge frame, the new Overview and byline screens in a browser |
| 2026-12-22 | Steps already covered by approved tests (D-042) | Reproduced from the development-site check of 7.2.0: the page suggester offered the retry step approved as a config value, and the Jira panel offered the drain step. Tests: with the drain test approved, the demo incident's drain step is marked covered, the restart command is not, and the comment "we drained the payment queue before the restart" is not (`src/services/readViews.test.ts`); without the store nothing is marked; with the retry test approved as a config value, the page suggestion "Set PAYMENT_RETRY_LIMIT=3" is covered (`src/services/pageSuggestions.test.ts`). `npm run check`: lint, format, typecheck clean; Vitest 585 passed, 0 failed. UI build passed. Not run on a site |
