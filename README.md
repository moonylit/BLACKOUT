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
Every new page version is evaluated deterministically, and a silent edit that removes what an incident taught the team is caught before the next incident finds it.
</p>

<p align="center">
  <img src="docs/assets/badges/production.svg" height="24" alt="Production 3.0.0">
  <img src="docs/assets/badges/tests.svg" height="24" alt="497 application tests passing">
  <img src="docs/assets/badges/runs-on-atlassian.svg" height="24" alt="Runs on Atlassian: eligible">
  <img src="docs/assets/badges/runtime.svg" height="24" alt="Runtime: Forge, nodejs24.x">
</p>

<p align="center">
  <a href="https://moonylit.github.io/blackout-privacy/"><b>Privacy policy</b></a>
  &nbsp;·&nbsp;
  <a href="#install"><b>Install</b></a>
  &nbsp;·&nbsp;
  <a href="#judge-walkthrough"><b>Judge walkthrough</b></a>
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
  <br><sub>Development installation · Payments Recovery Runbook · Version 14 · 5/8 passing</sub>
</p>

## The operational problem

Most lines in a recovery runbook exist because an incident taught someone a lesson. *Drain the payment queue before restarting. Never restart the primary database during recovery.* The lesson is written down once, then the page keeps changing.

Steps get merged, reworded and moved to new templates. One well-meaning edit can delete the drain step, turn it into "never drain the payment queue", or soften it to "if needed". The page still looks current. Nobody is told that a recovery requirement has gone, and the gap is found by the next person who follows the page during an outage.

Code has regression tests for exactly this. Runbooks don't.

## How BLACKOUT works

BLACKOUT gives runbooks the lifecycle code already has: requirements become tests, every change is evaluated, and a regression is tracked until it is fixed.

1. **Extract.** A resolved Jira incident's recovery steps are extracted deterministically, each with its source excerpt.
2. **Propose.** The steps become a draft test, in the Jira issue panel, through the native Rovo agent, or by hand. Drafts never run.
3. **Approve.** A person with edit permission on the runbook and access to every source incident approves the test and explicitly authorizes publishing it.
4. **Evaluate.** Each new Confluence page version triggers a Forge event, and the deterministic evaluator returns `PASS`, `FAIL` or `REVIEW_REQUIRED` for every approved test.
5. **Detect.** A test that passed and now fails is a verified regression, with its last passing version and, where every version in between can be read, the first failing one.
6. **Remediate.** One click creates one Jira ticket for the regression, as the person who clicked.
7. **Recover.** When a later version satisfies the requirement again, the test shows as fixed and the remediation is resolved in BLACKOUT.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/graphics/regression-lifecycle-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/graphics/regression-lifecycle-light.svg">
    <img src="docs/assets/graphics/regression-lifecycle-light.svg" width="100%" alt="Explanatory illustration, not a screenshot. Page version 12 passes 6 of 6 tests. Version 13 deletes the drain step, so the drain test and the drain-before-restart test fail: 4 of 6, verified regression, Jira remediation opened. Version 14 restores the step: 6 of 6, remediation resolved.">
  </picture>
</p>

## What you see in Jira and Confluence

These [development screenshots](docs/SCREENSHOT-GUIDE.md) follow a fictional payments incident from Jira through recovery in Confluence.
<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-05-jira-selected-runbook.jpg" width="100%" alt="The Jira panel shows procedures from BLK-2 with Payments Recovery Runbook selected.">
      <p><b>Incident to test.</b> The Jira panel shows procedures from BLK-2 with Payments Recovery Runbook selected.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-01-passing-baseline.jpg" width="100%" alt="Eight approved checks pass on version 13.">
      <p><b>Passing baseline.</b> Eight approved checks pass on version 13.</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-03-regression-details.jpg" width="100%" alt="Three regression cards show which requirements the edit broke.">
      <p><b>Verified regressions.</b> Three regression cards show which requirements the edit broke.</p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-development-06-restored-recovery.jpg" width="100%" alt="Restoring the step brings version 15 back to eight passing checks and records three recoveries.">
      <p><b>Recovery.</b> Restoring the step brings version 15 back to eight passing checks and records three recoveries.</p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/screenshots/BLACKOUT-development-04-native-rovo-correction.jpg" width="80%" alt="Rovo identifies the missing step and recommends draining the queue before restarting.">
  <br>
  <sub><b>Ask Rovo.</b> Rovo identifies the missing step and recommends draining the queue before restarting.</sub>
</p>

## Rovo proposes. Humans approve. Code decides.

AI helps author tests and explain results. It never decides whether a runbook passes.

| Stage | Who decides |
|---|---|
| Extracting recovery steps from an incident | Deterministic code |
| Proposing a test from those steps | The Rovo agent, the issue panel or a person. Always a **draft**. |
| Approving and publishing a test | A person with page edit permission and access to every source incident |
| `PASS`, `FAIL` or `REVIEW_REQUIRED` | The deterministic evaluator |
| Explaining a regression | The Rovo agent, reporting only what BLACKOUT's actions return |
| Creating a remediation ticket | A person, on the runbook page |

The evaluator is pure TypeScript with no I/O and no model. Identical inputs return the stored result, and every explanation is generated from reason codes. When the evidence is ambiguous, such as a hedged step, a contradiction or content it could not read, the result is `REVIEW_REQUIRED`, which asks a person and never opens a ticket. BLACKOUT does not use a model of its own: the only AI is the Rovo agent on the customer's site.

**What a pass means.** BLACKOUT verifies that a runbook still documents the approved recovery requirements. It does not run infrastructure commands, and a passing runbook is not a guarantee that a real production recovery will succeed. That still needs drills.

## Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture/architecture-light.svg">
    <img src="docs/assets/architecture/architecture-light.svg" width="100%" alt="Architecture. Test authoring: a resolved Jira incident goes through deterministic recovery extraction or a Rovo proposal, a human approves, and the approved test suite is stored in Forge storage. Continuous evaluation: a Confluence runbook edit raises a Forge event, a queue runs one evaluation per page, the deterministic evaluator writes a regression report, a person opens a Jira remediation, and a later passing version is recorded as recovery. Rovo explains results.">
  </picture>
</p>

Everything runs on Atlassian Forge: Custom UI modules in Confluence and Jira, a page-event trigger, a per-page queue, an hourly reconciliation, a Rovo agent with three actions, and Forge-hosted storage. BLACKOUT has no remotes and no external egress. Permission checks run on the server and fail closed.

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
        REM["Jira remediation<br/>one ticket, created by a person"]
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
- **Freshness, not version numbers.** A result is shown as current only if the page content at that version still matches the run's content hash. Rewritten history starts a new epoch.
- **One ticket per regression.** A remediation is claimed with a create-if-absent write before Jira is called, so repeated or concurrent clicks return the same ticket.
- **Data minimisation.** BLACKOUT retains approved procedures and checks, source references, evaluation results and account-linked activity. It does not store entire pages or incidents. See the [privacy process](ARCHITECTURE.md#51-privacy-processing-d-034) for reporting and historical redaction limits.
- **Bounded work.** A termination suite runs pathological pages in a worker that is stopped after five seconds.

### Release status

| Item | Status |
|---|---|
| Production | **3.0.0** |
| Development | 7.0.0 |
| Application tests, main | **497 passing**, including golden, adversarial and termination suites |
| [Privacy policy](https://moonylit.github.io/blackout-privacy/) | Account reporting and erasure are active. Historical text redaction requires a verified request. Custom reporting periods and coordination across installations remain unconfirmed. |
| Tooling tests | 12, for a developer script. Separate from the application tests. |
| Runs on Atlassian | Production and development eligibility independently verified |
| Live checks passed | Privacy API reporting. Incident-derived approval and both publication safeguards, in a synthetic verification. Rovo prompt-injection resistance, in the tested scenario. Additional remediation controls. |
| Not yet verified live | Cross-user authorization for restricted Jira comments. Simulated authorization testing passed. |
| Distribution | Sharing with anyone via the [installation link](#install) |
| Clean-site installation | Installer verified through site selection. Installation by an independent site admin remains unverified. |

Test design and the recorded site walkthroughs are in [`TESTING.md`](TESTING.md).

## Install

You need a Confluence and Jira Cloud site where you are an administrator. Rovo is optional: it powers the agent, and everything else works without it.

1. [Install BLACKOUT](https://developer.atlassian.com/console/install/83928662-3151-4435-abdf-b4048e98be77?signature=AYABeIKgCkpjITWIDHOdwRoPzEQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBF%2BZf3KsvDnjEy2dkfldCagAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDHgfgnFGJ6OTf0QY%2FQIBEIA718Hf8GYA5ifMeyF4t3zoTnpVWtH9Re1%2FKU6wrD8WhushXWOinIsjvwZ62b851xgADHq6PwZQngtkOzkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEKQqC%2ByQrz%2FkJ4nQAPV9KEAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwj1YKrqgWx3d77%2BLAgEQgDtO87lJVEmHAdrNv%2FYl3v7d0SQbOYJwwf5NfAzKg4nwAPzY2q3Jhs4jr8gXTHZoORKxkQ95xG9eNXscXgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAQF5CkKzuq7BuVAtoCppP9sAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzSywD%2FgYkIilE8omgCARCAO7IFteCczmhkw%2Bn9o8nHXgJXfgdQlZoSdVhLPylQNq%2FQFP3FTxOb3GynTho0blE1rJWG0Qfb0I3u%2BMonAgAAAAAMAAAQAAAAAAAAAAAAAAAAAC%2FnZ1toicG7cr9Ls1GOM4X%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLjuWeR4Re9flRAOvmFD3c%2BOAyJfHs1vqqA0VrdGdLYQysZ61aURqWl7Mbt%2BIrm%2BQGGNmzsX9iW0Coh7QrvzQoQ6A8%3D&product=confluence&product=jira). Select **Get app**, choose your site and review the permissions. Install for **Confluence** and connect **Jira** to the same installation for incidents and remediation.
2. In the runbook's space, open *Space settings → Permissions → Apps* and give **BLACKOUT** the **Viewer** role. Background runs read the page as the app.
3. Follow the [judge walkthrough](#judge-walkthrough) to use a resolved Jira incident, create a runbook and approve your first tests.

### Local development

```bash
git clone https://github.com/moonylit/BLACKOUT.git
cd BLACKOUT
npm ci                      # Node.js 24; also installs the static/ui workspace
npm run check               # lint, format check, typecheck and all tests
npm run build               # builds the Custom UI

npm install -g @forge/cli
forge login
forge register              # only to deploy your own copy
forge deploy && forge install
```

Review every screen without a site through the local preview harness, which uses typed fixtures and a mocked bridge:

```bash
npm run preview -w static/ui
```

## Judge walkthrough

About 15 minutes on a site with Confluence and Jira. The complete version, with every button label and expected result, is in [`docs/JUDGE-WALKTHROUGH.md`](docs/JUDGE-WALKTHROUGH.md).

1. **Choose a resolved incident.** Use the [fictional example](docs/JUDGE-WALKTHROUGH.md#3-prepare-a-resolved-incident) or an existing incident you can read. In Confluence, open *Apps → BLACKOUT*, enter its Jira project key and click **Show incidents**.
2. **Create the runbook.** Create a classic page named *Payments recovery runbook* from the [demo runbook text](docs/JUDGE-WALKTHROUGH.md#4-create-the-runbook).
3. **Turn an incident into tests.** Open *"Payment queue backlog blocked checkout for 40 minutes"* in Jira. In the BLACKOUT panel, paste the runbook link. Edit the drain check to use `drain the payment queue`, then save drafts for that step and the `kubectl` restart command.
4. **Approve.** On the runbook's **BLACKOUT** byline, review each draft, tick the publication confirmations and click **Approve**. The byline shows **Tests 2/2**.
5. **Break it.** Delete the drain step and publish, then click **Run now**. The drain test fails as a verified regression.
6. **Remediate.** Enter a Jira project key, confirm sharing and click **Create remediation**. Clicking again returns the same ticket.
7. **Ask Rovo.** *"What broke in this runbook, and when did it stop passing?"*
8. **Recover.** Restore the step and publish. The test shows as fixed and the remediation as resolved.

Try rewording instead of deleting: "Never drain the payment queue" fails as a prohibition, and "If needed, drain the payment queue" returns `REVIEW_REQUIRED`.

## Limitations

- **Currency thresholds.** BLACKOUT supports INR, USD and EUR only. It treats $ as USD and does not convert currencies. Use explicit currency codes when symbols could be ambiguous.
- **Documentation, not infrastructure.** A pass means the runbook still contains the approved instructions, not that recovery will succeed.
- **Exact by design.** Matching uses approved wording and aliases, not semantic similarity. Unapproved paraphrases never pass silently.
- **English cues.** Prohibition, hedge and condition rules are written for English.
- **Classic pages.** Live docs receive page events but have not been verified in the browser.
- **Unread content.** Include and excerpt macros are not expanded. Content that cannot be read in scope returns `REVIEW_REQUIRED`.
- **Limits.** 100 approved tests per page and 10 checks per test. Regression attribution reads at most 10 versions.
- **Timing.** Page events can arrive minutes late. **Run now** gives the result immediately.
- **Manual remediation.** Tickets are created by a person, and BLACKOUT never closes Jira tickets.
- **Rovo.** The agent needs Rovo on the site, and Rovo usage is billed to the customer's organisation.

## Attribution and disclosure

BLACKOUT is an independent project built on Atlassian Forge. It is not affiliated with, endorsed by or certified by Atlassian. Atlassian, Jira, Confluence, Rovo and Forge are trademarks of Atlassian. Product marks in this README are neutral labelled icons, not Atlassian logos. Third-party technology logos are used to identify the software BLACKOUT is built with, and their sources and terms are listed in [`docs/ASSET-ATTRIBUTION.md`](docs/ASSET-ATTRIBUTION.md).

The payments incidents, runbook and figures used in demonstrations are fictional.

Mohammad Ayaan used Claude Code and OpenAI Codex for implementation, testing and documentation.

**Licence.** No licence has been selected yet. Until a `LICENSE` file is added, all rights are reserved.

## Developer

Built solo for [Atlassian Codegeist 2026](https://codegeist2026.devpost.com/), in the Apps for Software Teams category, entering the Best Agents bonus.

**Mohammad Ayaan** · [GitHub](https://github.com/moonylit) · [Support and privacy](mailto:mohdayaan0819@gmail.com)

<br>

<p align="center">
  <img src="docs/assets/branding/monogram.svg" width="36" alt="BLACKOUT monogram">
</p>
