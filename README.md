<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/branding/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/branding/hero-light.svg">
    <img src="docs/assets/branding/hero-light.svg" width="100%" alt="BLACKOUT. Unit tests for runbooks. A run history that passes six of six tests, regresses to four of six, then recovers to six of six.">
  </picture>
</p>

<h3 align="center">Your code has regression tests. Your operational knowledge should too.</h3>

<p align="center">
BLACKOUT turns the recovery steps from resolved Jira incidents into human-approved regression tests for Confluence runbooks.<br>
When an edit removes a required step, BLACKOUT shows what changed and tracks the fix through recovery.
</p>

<p align="center">
  <img src="docs/assets/badges/production.svg" height="24" alt="Production 3.1.0">
  <img src="docs/assets/badges/tests.svg" height="24" alt="585 application tests passing">
  <img src="docs/assets/badges/runs-on-atlassian.svg" height="24" alt="Runs on Atlassian: eligible">
  <img src="docs/assets/badges/runtime.svg" height="24" alt="Runtime: Forge, nodejs24.x">
</p>

<p align="center">
  <a href="https://moonylit.github.io/BLACKOUT/privacy/"><b>Privacy policy</b></a>
  &nbsp;·&nbsp;
  <a href="#install"><b>Install</b></a>
  &nbsp;·&nbsp;
  <a href="docs/JUDGE-WALKTHROUGH.md"><b>Judge walkthrough</b></a>
  &nbsp;·&nbsp;
  <a href="#architecture"><b>Architecture</b></a>
  &nbsp;·&nbsp;
  <a href="#engineering-reliability"><b>Testing</b></a>
</p>

<br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/integrations/integrations-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/integrations/integrations-light.svg">
    <img src="docs/assets/integrations/integrations-light.svg" width="100%" alt="Built on Atlassian Forge, with Jira for incidents and remediation, Confluence for runbooks under test, and Rovo to propose tests and explain results.">
  </picture>
</p>

<p align="center">
  <img src="docs/assets/screenshots/BLACKOUT-development-02-active-regression-timeline.jpg" width="100%" alt="Removing the queue drain step leaves five of eight checks passing on version 14.">
  <br><sub>Payments Recovery Runbook · 5/8 passing · Development capture</sub>
</p>

## How BLACKOUT works

A team learns to drain the payment queue before restarting a service. Months later, a runbook edit drops that step. BLACKOUT catches the omission by checking each published version against the recovery procedure the team approved.

1. **Extract.** A resolved Jira incident's recovery steps are extracted deterministically, each with its source excerpt.
2. **Propose.** The steps become a draft test, in the Jira issue panel, through the native Rovo agent, or by hand. Drafts never run.
3. **Approve.** A person with edit permission on the runbook and access to every source incident approves the test and explicitly authorizes publishing it.
4. **Evaluate.** Each new Confluence page version triggers a Forge event, and the deterministic evaluator returns `PASS`, `FAIL` or `REVIEW_REQUIRED` for every approved test.
5. **Detect.** A test that passed and now fails is a verified regression, with its last passing version and, where every version in between can be read, the first failing one.
6. **Remediate.** One click creates one Jira ticket for the regression, as the person who clicked. With break alerts on, BLACKOUT opens it by itself as soon as the regression is found, and Jira emails the people who approved and created the test.
7. **Recover.** When a later version satisfies the requirement again, the test shows as fixed and the remediation is resolved in BLACKOUT.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/graphics/regression-lifecycle-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/graphics/regression-lifecycle-light.svg">
    <img src="docs/assets/graphics/regression-lifecycle-light.svg" width="100%" alt="Explanatory illustration, not a screenshot. Page version 12 passes 6 of 6 tests. Version 13 deletes the drain step, so the drain test and the drain-before-restart test fail: 4 of 6, verified regression, Jira remediation opened. Version 14 restores the step: 6 of 6, remediation resolved.">
  </picture>
</p>

## What you see in Jira and Confluence

[Development captures](docs/SCREENSHOT-GUIDE.md) from a fictional payments incident.
<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-05-jira-selected-runbook.jpg" width="100%" alt="The Jira panel shows procedures from BLK-2 with Payments Recovery Runbook selected.">
      <p><b>Jira recovery steps</b></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-01-passing-baseline.jpg" width="100%" alt="Eight approved checks pass on version 13.">
      <p><b>Baseline · 8/8</b></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-03-regression-details.jpg" width="100%" alt="Three regression cards show which requirements the edit broke.">
      <p><b>Three verified regressions</b></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-06-restored-recovery.jpg" width="100%" alt="Restoring the step brings version 15 back to eight passing checks and records three recoveries.">
      <p><b>Recovery · 8/8</b></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/screenshots/BLACKOUT-development-04-native-rovo-correction.jpg" width="80%" alt="Rovo identifies the missing step and recommends draining the queue before restarting.">
  <br>
  <sub>Rovo recommends restoring the queue drain before the restart.</sub>
</p>

## Finding what is not yet protected

The global page lists runbook pages that have no tests yet, in the spaces where your team already uses BLACKOUT (a page counts by its title or by sitting under a *Runbooks* page), marks which resolved incidents already have tests, and has one search box for runbooks, gaps and incidents. The table downloads as a CSV file. In Jira, the incident panel offers the Confluence pages the incident links to as the runbook. On a runbook, **Suggest tests from this page** turns the page's own recovery steps into drafts, and each approved test shows the date it was approved.

## Rovo and human approval

Rovo can propose draft tests and explain recorded results. Publishing an incident-derived test requires an editor who can read the source issues and comments and confirms what the page audience will see. The TypeScript evaluator decides each outcome without calling a model.

## Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture/architecture-light.svg">
    <img src="docs/assets/architecture/architecture-light.svg" width="100%" alt="Architecture. Test authoring: a resolved Jira incident goes through deterministic recovery extraction or a Rovo proposal, a human approves, and the approved test suite is stored in Forge storage. Continuous evaluation: a Confluence runbook edit raises a Forge event, a queue runs one evaluation per page, the deterministic evaluator writes a regression report, a person opens a Jira remediation, and a later passing version is recorded as recovery. Rovo explains results.">
  </picture>
</p>

Everything runs on Atlassian Forge: Custom UI modules in Confluence and Jira, a page-event trigger, a per-page queue, an hourly reconciliation, a Rovo agent with four actions, and Forge-hosted storage. BLACKOUT has no remotes and no external egress. Permission checks run on the server and fail closed.

<details>
<summary><b>Editable Mermaid version</b></summary>

```mermaid
flowchart LR
    subgraph AUTHORING["1 · Test authoring"]
        INC["Resolved Jira incident<br/>read as the user"]
        EXT["Recovery extraction<br/>deterministic"]
        ROVO_P["Rovo proposal<br/>AI · draft only"]
        APPROVE{{"Human approval<br/>edit permission · source access · publish confirmation"}}
        SUITE["Approved test suite"]
        INC --> EXT --> APPROVE
        INC -.-> ROVO_P -.-> APPROVE
        APPROVE --> SUITE
    end

    STORE[("Forge-hosted storage<br/>KVS + Custom Entity Store")]
    SUITE --> STORE

    subgraph EVALUATION["2 · Continuous evaluation"]
        EDIT["Confluence runbook edit"]
        EVENT["Forge event<br/>page updated · snapshotted · published"]
        Q[["Queue page-runs<br/>one run at a time per page"]]
        ENGINE["Deterministic evaluator<br/>pure TypeScript"]
        REPORT["Regression report<br/>PASS · FAIL · REVIEW_REQUIRED"]
        REM["Jira remediation<br/>one ticket per regression"]
        REC["Recovery<br/>test fixed · remediation resolved"]
        ROVO_E["Rovo explains<br/>AI · reports actions only"]
        EDIT --> EVENT --> Q --> ENGINE --> REPORT --> REM --> REC
        REPORT -.-> ROVO_E
    end

    RECON["Run now · hourly reconcile"] --> Q
    STORE <--> ENGINE

    classDef ai stroke-dasharray: 5 5,stroke:#6A55E0
    classDef human stroke:#F5A524,stroke-width:2px
    classDef remed stroke:#D92D2D
    classDef ok stroke:#13894F
    class ROVO_P,ROVO_E ai
    class APPROVE human
    class REM remed
    class REC ok
```

The same source is in [`docs/architecture.mmd`](docs/architecture.mmd). The full design is in [`ARCHITECTURE.md`](ARCHITECTURE.md) and the decision record in [`DECISIONS.md`](DECISIONS.md).

</details>

## Technology

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/technologies/tech-stack-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/technologies/tech-stack-light.svg">
    <img src="docs/assets/technologies/tech-stack-light.svg" width="100%" alt="Technology: TypeScript 6 strict, React 19 Custom UI, Vite 8, Node.js 24, Zod 4 for every input, Vitest 5, Atlassian Forge, GitHub Actions CI on Node 24.">
  </picture>
</p>

TypeScript in strict mode across backend and UI. Every resolver payload, event, Rovo action input and REST response is parsed with Zod. The Custom UI uses Atlassian design tokens, so it follows the site's light and dark theme. CI runs lint, format, typecheck, tests and `npm audit` on Node 24.

## Engineering reliability

- **Deterministic by construction.** Runs are keyed by page, history epoch, page version, suite revision and evaluator version, so a repeated event returns the stored result instead of a new one.
- **No stale overwrites.** One run at a time per page, idempotent run keys and conditional writes. An older or duplicate event never replaces a newer result.
- **Content identity.** A result is shown as current only if the page content at that version still matches the run's content hash. Rewritten history starts a new epoch.
- **One ticket per regression.** A remediation is claimed with a create-if-absent write before Jira is called, so repeated or concurrent clicks return the same ticket.
- **Data minimisation.** BLACKOUT retains approved procedures and checks, source references, evaluation results and account-linked activity. It does not store entire pages or incidents. See the [privacy process](ARCHITECTURE.md#51-privacy-processing-d-034) for reporting and historical redaction limits.
- **Bounded work.** A termination suite runs pathological pages in a worker that is stopped after five seconds.

Production **3.1.0** is eligible for **Runs on Atlassian**. The [585 application tests](TESTING.md) include golden cases, adversarial inputs and termination checks.

## Install

1. As a site administrator, [open the BLACKOUT installer](https://developer.atlassian.com/console/install/83928662-3151-4435-abdf-b4048e98be77?signature=AYABeIKgCkpjITWIDHOdwRoPzEQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBF%2BZf3KsvDnjEy2dkfldCagAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDHgfgnFGJ6OTf0QY%2FQIBEIA718Hf8GYA5ifMeyF4t3zoTnpVWtH9Re1%2FKU6wrD8WhushXWOinIsjvwZ62b851xgADHq6PwZQngtkOzkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEKQqC%2ByQrz%2FkJ4nQAPV9KEAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwj1YKrqgWx3d77%2BLAgEQgDtO87lJVEmHAdrNv%2FYl3v7d0SQbOYJwwf5NfAzKg4nwAPzY2q3Jhs4jr8gXTHZoORKxkQ95xG9eNXscXgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAQF5CkKzuq7BuVAtoCppP9sAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzSywD%2FgYkIilE8omgCARCAO7IFteCczmhkw%2Bn9o8nHXgJXfgdQlZoSdVhLPylQNq%2FQFP3FTxOb3GynTho0blE1rJWG0Qfb0I3u%2BMonAgAAAAAMAAAQAAAAAAAAAAAAAAAAAC%2FnZ1toicG7cr9Ls1GOM4X%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLjuWeR4Re9flRAOvmFD3c%2BOAyJfHs1vqqA0VrdGdLYQysZ61aURqWl7Mbt%2BIrm%2BQGGNmzsX9iW0Coh7QrvzQoQ6A8%3D&product=confluence&product=jira), choose **Get app** and your site, and **tick Jira as well as Confluence** before installing. Jira is unticked by default and is needed for incident extraction and remediation.
2. In **Space settings → Permissions → Apps**, grant BLACKOUT **Viewer** access to the runbook space so background checks can read the page.
3. Follow the [public installation guide and judge walkthrough](docs/JUDGE-WALKTHROUGH.md) to approve two tests, reproduce a regression and verify recovery in about 15 minutes. Rovo is optional.

## Limitations

- **Currency thresholds.** BLACKOUT supports INR, USD and EUR only. It treats $ as USD and does not convert currencies. Use explicit currency codes when symbols could be ambiguous.
- **Scope.** A pass confirms that the page documents the approved procedure. BLACKOUT never executes commands or tests infrastructure.
- **Exact by design.** Matching uses approved wording and aliases, not semantic similarity. Unapproved paraphrases never pass silently.
- **English cues.** Prohibition, hedge and condition rules are written for English.
- **Classic pages.** Live docs receive page events but have not been verified in the browser.
- **Unread content.** Include and excerpt macros are not expanded. Content that cannot be read in scope returns `REVIEW_REQUIRED`.
- **Limits.** 100 approved tests per page and 10 checks per test. Regression attribution reads at most 10 versions.
- **Timing.** Page events can arrive minutes late. Opening the byline checks the version you are viewing at once; **Run now** checks it again on request.
- **Remediation tickets.** A person creates the ticket, or BLACKOUT opens it as the app when break alerts are on for that runbook (one ticket per regression). BLACKOUT never closes Jira tickets.
- **Rovo.** The agent needs Rovo on the site, and Rovo usage is billed to the customer's organisation.
- **Privacy.** Historical text redaction requires a verified request. Custom reporting periods and coordination across installations remain unconfirmed. See the [privacy policy](https://moonylit.github.io/BLACKOUT/privacy/).

## Attribution and disclosure

BLACKOUT is an independent project built on Atlassian Forge. It is not affiliated with, endorsed by or certified by Atlassian. Atlassian, Jira, Confluence, Rovo and Forge are trademarks of Atlassian. Product marks in this README are neutral labelled icons, not Atlassian logos. Third-party technology logos are used to identify the software BLACKOUT is built with, and their sources and terms are listed in [`docs/ASSET-ATTRIBUTION.md`](docs/ASSET-ATTRIBUTION.md).

The payments incidents, runbook and figures used in demonstrations are fictional.

Mohammad Ayaan used AI assistance for implementation, testing and documentation.

**Licence.** No licence has been selected yet. Until a `LICENSE` file is added, all rights are reserved.

## Developer

Built for [Atlassian Codegeist 2026](https://codegeist2026.devpost.com/) in the Apps for Software Teams category.

**Mohammad Ayaan** · [GitHub](https://github.com/moonylit) · [Support and privacy](mailto:mohdayaan0819@gmail.com)

<br>

<p align="center">
  <img src="docs/assets/branding/monogram.svg" width="36" alt="BLACKOUT monogram">
</p>
