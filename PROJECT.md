# BLACKOUT — Product specification

> Your code has regression tests. Your operational knowledge should too.

Status: **final**. The idea and scope are fixed. Change this file only through a recorded decision in [DECISIONS.md](DECISIONS.md).

## 1. Problem

Teams keep recovery runbooks in Confluence. Edits can remove or contradict a critical recovery step, and nobody notices until the next incident. Code has regression tests; runbooks do not.

## 2. Product

BLACKOUT turns recovery procedures from resolved Jira incidents into **human-approved regression tests** for Confluence runbooks. Every time a runbook changes, BLACKOUT runs its approved tests against the new version, finds steps that used to pass and now fail, shows the historical incident evidence, and helps the team fix the page.

It is continuous integration for operational documentation.

**Target users:** site reliability engineers, DevOps engineers, on-call engineers, incident responders, engineering managers.

**Competition:** Atlassian Codegeist 2026, Software Teams category, Best Agents bonus (`rovo:agent`). Solo entry. See [docs/COMPLIANCE.md](docs/COMPLIANCE.md).

## 3. Differentiation

Existing Codegeist entries cover incident simulations, readiness scores, incident search, remediation tasks and AI assistants (for example *Incident Rehearsal* and *Been Here Before*). BLACKOUT leads with:

1. Reusable tests derived from real historical incidents, each traceable to its source.
2. Human-approved, structured recovery assertions (not keyword search, not AI opinion).
3. Automatic runs on every page version, with version-to-version regression detection.
4. Reproducible results: same page version + test revision + evaluator version = same result.
5. Evidence-backed failures that name the version and edit that broke the test.

Never claim absolute originality. Never claim that passing tests guarantee successful recovery: they show the documentation still contains the approved instructions.

## 4. Core workflow

1. Pick resolved Jira incidents.
2. Extract their documented recovery procedure.
3. Propose tests with source evidence (deterministic extraction, Rovo agent or manual entry).
4. An authorized engineer edits and approves the tests.
5. Approved tests are linked to a Confluence runbook.
6. Tests run against the current page version.
7. Tests rerun automatically when the page changes; **Run now** is always available.
8. Previously passing tests that now fail are flagged as regressions.
9. Each regression shows the removed or contradicted instruction and its incident evidence.
10. A deduplicated Jira remediation task is created.
11. The fix is retested.
12. Every run is kept as versioned history.

## 5. Scope

### P0 — must ship
- Jira incident ingestion and recovery-procedure extraction.
- Incident-derived and manual test creation; human approval workflow.
- Deterministic regression engine with structured assertions and approved alternative wording.
- Version tracking; page-update triggers; **Run now** fallback.
- PASS, FAIL, REVIEW REQUIRED outcomes; regression classification.
- Evidence traceability and run history.
- Native Atlassian UI in Confluence and Jira.
- Deduplicated Jira remediation tasks.
- Use existing resolved Jira incidents for demonstrations.
- Reliable installation.

### P1 — after P0 is complete
- Rovo agent that explains failures and recommends evidence-backed fixes (bonus target; scheduled as soon as P0 core works).
- Before-and-after comparison of the changed section.
- Expert dependency detection (single author of critical steps).
- Optional semantic matching, cached and never decisive on its own.
- Optional automatic remediation tasks per suite.

### Out of scope
Standalone web app, external servers or databases, knowledge graphs, Teamwork Graph, multi-service analytics dashboards, incident simulation games, product-level MCP tools, executing recovery commands, and anything unrelated to runbook regression testing.

## 6. Demo environment

One click creates clearly labeled fictional data on the owner's site, idempotently:
- A fictional *Payments service*.
- Five resolved incidents in a chosen Jira project.
- One recovery runbook in a chosen Confluence space.
- Seven approved tests linked to that runbook.
- At least one realistic regression scenario.

Test outcomes are never hardcoded. Cleanup removes only objects created by the demo (tracked by ID and label).

## 7. Winning demo (≤ 5 minutes)

1. Payments recovery runbook shows **7/7 passing**.
2. An engineer edits the page and deletes a critical recovery instruction.
3. BLACKOUT detects the new page version.
4. Two tests fail: the drain step derived from a historical incident, and the order check that depends on it.
5. Status changes to **5/7**.
6. BLACKOUT shows the removed instruction, the version and editor, and the incident evidence.
7. A Jira remediation task is created (no duplicates on rerun).
8. The Rovo agent explains the failure and recommends a fix.
9. The instruction is restored.
10. Retest returns **7/7**.

Closing line: *"You test your code. You test your infrastructure. Now test your knowledge."*

Every step shown must work on the real site. No simulated integrations, no invented performance figures.

## 8. Judging criteria map

Criteria are equally weighted; technical implementation breaks ties.

| Criterion | How BLACKOUT earns it |
| --- | --- |
| Technical implementation | Deterministic engine, version-aware runs, idempotent events, permission-aware evidence, real tests |
| Design and UX | Native ADS UI modelled on CI tools: status, history, diffs, empty and error states |
| Potential impact | Prevents silent loss of recovery knowledge; works on any Confluence runbook |
| Innovation | Incident-derived, human-approved, version-aware regression tests for documentation |
| Presentation | Ten-step live demo, honest claims, clear evidence trail |

## 9. Risks treated as requirements

| Risk | Mitigation |
| --- | --- |
| Looks like keyword matching | Structured assertions, aliases, negation, numeric and command checks, ordering, context |
| Unreliable AI | AI only proposes; humans approve; deterministic evaluation; ambiguity → REVIEW REQUIRED |
| Generic AI-looking UI | ADS components and tokens only; CI/CD information design; no fake analytics |
| Broken automation | Verified events, version guards, idempotent runs, tests, **Run now** |
| Competitors | Lead with incident-derived tests and automatic version-aware runs |
