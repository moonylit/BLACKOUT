<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/branding/hero-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/branding/hero-light.svg">
    <img src="docs/assets/branding/hero-light.svg" width="100%" alt="BLACKOUT. Unit tests for runbooks. A run history that passes six of six tests, regresses to four of six, then recovers to six of six.">
  </picture>
</p>

<p align="center">
BLACKOUT turns the recovery steps in resolved Jira incidents into approved tests for Confluence runbooks, and tells you when an edit breaks one.
</p>

<p align="center"><a href="https://youtu.be/lEqKfrtLyew"><b>Watch the demo (4 min)</b></a></p>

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
  <a href="#reliability"><b>Testing</b></a>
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
  <img src="docs/assets/screenshots/BLACKOUT-01-byline-regression.jpg" width="100%" alt="The byline dialog shows a verified regression that broke in version 2.">
  <br><sub>Checkout recovery runbook · 2/3 passing · Development capture</sub>
</p>

## How it works

A team learns to drain the payment queue before restarting a service. Months later a runbook edit drops that step. BLACKOUT notices.

1. Recovery steps from a resolved incident become draft tests: in the Jira panel, through the Rovo agent, from the runbook page itself, or by hand.
2. A runbook editor who can read the source incidents approves each test. Drafts never run.
3. Every published version of the page is checked against the approved tests: `PASS`, `FAIL` or `REVIEW_REQUIRED`. Plain TypeScript decides, not a model.
4. A test that passed and now fails is a regression, with its last passing version and, when the versions in between can be read, the first failing one.
5. One click opens a Jira ticket for it. With break alerts on, BLACKOUT opens the ticket itself and Jira emails the test's approver and creator.
6. When a later version passes, the test shows as fixed and the regression as resolved. BLACKOUT never closes tickets.

## What you see in Jira and Confluence

[Development captures](docs/SCREENSHOT-GUIDE.md) from a fictional checkout incident.
<table>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-02-jira-recovery-steps.jpg" width="100%" alt="The Jira panel shows recovery steps from BLK-9 with their evidence.">
      <p><b>Jira recovery steps</b></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-03-runbooks-overview.jpg" width="100%" alt="The overview lists runbooks, their status and pages without tests.">
      <p><b>Runbooks overview</b></p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-04-remediation-ticket.jpg" width="100%" alt="Remediation ticket BLK-10 names the failed requirement and the fix.">
      <p><b>Remediation ticket</b></p>
    </td>
    <td width="50%" valign="top">
      <img src="docs/assets/screenshots/BLACKOUT-05-recovered-report.jpg" width="100%" alt="Version 3 passes all three tests and BLK-10 is resolved.">
      <p><b>Recovery · 3/3</b></p>
    </td>
  </tr>
</table>

<p align="center">
  <img src="docs/assets/screenshots/BLACKOUT-06-rovo-fix.jpg" width="80%" alt="Rovo names the version that broke the test and the text to put back.">
  <br>
  <sub>Rovo names the breaking version and the text to put back.</sub>
</p>

The overview also lists runbook pages in the same spaces that have no tests yet, and saves its table as CSV.

## Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/architecture/architecture-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/architecture/architecture-light.svg">
    <img src="docs/assets/architecture/architecture-light.svg" width="100%" alt="Architecture. Test authoring: a resolved Jira incident goes through deterministic recovery extraction or a Rovo proposal, a human approves, and the approved test suite is stored in Forge storage. Continuous evaluation: a Confluence runbook edit raises a Forge event, a queue runs one evaluation per page, the deterministic evaluator writes a regression report, a person opens a Jira remediation, and a later passing version is recorded as recovery. Rovo explains results.">
  </picture>
</p>

Everything runs on Forge: Custom UI in Confluence and Jira, a page-event trigger, a per-page queue, an hourly reconcile, a Rovo agent with four actions and Forge storage. No remotes, no egress. Permission checks run on the server and fail closed. More in [`ARCHITECTURE.md`](ARCHITECTURE.md), [`DECISIONS.md`](DECISIONS.md) and the diagram source [`docs/architecture.mmd`](docs/architecture.mmd).

## Technology

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/technologies/tech-stack-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/technologies/tech-stack-light.svg">
    <img src="docs/assets/technologies/tech-stack-light.svg" width="100%" alt="Technology: TypeScript 6 strict, React 19 Custom UI, Vite 8, Node.js 24, Zod 4 for every input, Vitest 5, Atlassian Forge, GitHub Actions CI on Node 24.">
  </picture>
</p>

Strict TypeScript throughout, Zod on every input, and a React UI built from Atlassian design tokens, so it follows the site's light or dark theme. CI runs lint, format, typecheck, tests and a dependency audit on Node 24.

## Reliability

- Runs are keyed by page, version, suite and evaluator version, so a repeated event returns the stored result.
- One run per page at a time, with conditional writes: an old or duplicate event never overwrites a newer result.
- A result counts as current only while the page content still matches the run's content hash.
- Repeated or concurrent clicks get the same remediation ticket.
- Whole pages and incidents are never stored. See the [privacy process](ARCHITECTURE.md#51-privacy-processing-d-034).
- Pathological pages are tested in a worker that is stopped after five seconds.

Production **3.1.0** is eligible for **Runs on Atlassian**. The [585 tests](TESTING.md) include golden, adversarial and termination cases.

## Install

1. As a site administrator, [open the BLACKOUT installer](https://developer.atlassian.com/console/install/83928662-3151-4435-abdf-b4048e98be77?signature=AYABeIKgCkpjITWIDHOdwRoPzEQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBF%2BZf3KsvDnjEy2dkfldCagAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDHgfgnFGJ6OTf0QY%2FQIBEIA718Hf8GYA5ifMeyF4t3zoTnpVWtH9Re1%2FKU6wrD8WhushXWOinIsjvwZ62b851xgADHq6PwZQngtkOzkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEKQqC%2ByQrz%2FkJ4nQAPV9KEAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwj1YKrqgWx3d77%2BLAgEQgDtO87lJVEmHAdrNv%2FYl3v7d0SQbOYJwwf5NfAzKg4nwAPzY2q3Jhs4jr8gXTHZoORKxkQ95xG9eNXscXgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAQF5CkKzuq7BuVAtoCppP9sAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzSywD%2FgYkIilE8omgCARCAO7IFteCczmhkw%2Bn9o8nHXgJXfgdQlZoSdVhLPylQNq%2FQFP3FTxOb3GynTho0blE1rJWG0Qfb0I3u%2BMonAgAAAAAMAAAQAAAAAAAAAAAAAAAAAC%2FnZ1toicG7cr9Ls1GOM4X%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLjuWeR4Re9flRAOvmFD3c%2BOAyJfHs1vqqA0VrdGdLYQysZ61aURqWl7Mbt%2BIrm%2BQGGNmzsX9iW0Coh7QrvzQoQ6A8%3D&product=confluence&product=jira), choose **Get app** and your site, and **tick Jira as well as Confluence** before installing. Jira is unticked by default and is needed for incident extraction and remediation.
2. In **Space settings → Users**, click **Add people and agents**, search for BLACKOUT and give it the **Viewer** role in the runbook space, so background checks can read the page.
3. Follow the [judge walkthrough](docs/JUDGE-WALKTHROUGH.md). It has two paths: [try it in 5 minutes](docs/JUDGE-WALKTHROUGH.md#try-it-in-5-minutes) to see a break, its Jira ticket and Rovo's explanation on a small sample runbook, or the full guide in about 15 minutes, from a resolved Jira incident to a verified recovery. Rovo is optional.

## Limitations

- Matching uses approved wording and aliases, not meaning, so a paraphrase never passes silently. Words like "never" and "if needed" are read in English only.
- A pass means the page documents the procedure, not that recovery works. BLACKOUT never runs commands.
- Amounts: INR, USD and EUR only, `$` is read as USD, and nothing is converted.
- Include and excerpt macros are not expanded; unreadable content gives `REVIEW_REQUIRED`. Live docs are untested in the browser.
- 100 approved tests per page, 10 checks per test, and attribution looks back 10 versions.
- Page events can arrive minutes late. Opening the byline checks the current version straight away.
- The agent needs Rovo on the site, billed to the customer.
- Redacting old text needs a verified request, and custom reporting periods are not yet confirmed. See the [privacy policy](https://moonylit.github.io/BLACKOUT/privacy/).

## Attribution and disclosure

BLACKOUT is an independent project built on Atlassian Forge. It is not affiliated with, endorsed by or certified by Atlassian. Atlassian, Jira, Confluence, Rovo and Forge are trademarks of Atlassian. Product marks in this README are neutral labelled icons, not Atlassian logos. Third-party technology logos are used to identify the software BLACKOUT is built with, and their sources and terms are listed in [`docs/ASSET-ATTRIBUTION.md`](docs/ASSET-ATTRIBUTION.md).

The incidents, runbooks and figures used in demonstrations are fictional.

Mohammad Ayaan used AI assistance for implementation, testing and documentation.

**Licence.** © 2026 Mohammad Ayaan. All rights reserved.

## Developer

Built for [Atlassian Codegeist 2026](https://codegeist2026.devpost.com/) in the Apps for Software Teams category.

**Mohammad Ayaan** · [GitHub](https://github.com/moonylit) · [Support and privacy](mailto:mohdayaan0819@gmail.com)

<br>

<p align="center">
  <img src="docs/assets/branding/monogram.svg" width="36" alt="BLACKOUT monogram">
</p>
