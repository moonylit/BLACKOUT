# Screenshot guide

The README uses six genuine screenshots. Until each one is captured from a real BLACKOUT installation, the README shows a clearly marked placeholder (`docs/assets/screenshots/*.placeholder.svg`). Never replace a placeholder with a mock-up, an edited image or a state the product did not produce.

## House style

| Setting | Value |
|---|---|
| Browser viewport | **1440 × 900** CSS pixels at **2× device scale** (exports 2880 × 1800) |
| Export | PNG, then compress losslessly (for example `oxipng -o 4`). Aim for under 600 KB per image. |
| Crop | 16:10 for full-page shots. Dialogs and panels may be cropped tighter, but keep 32 CSS px of surrounding UI on every side so the context is recognisable. |
| Framing | Plain crop, no device frames, drop shadows, annotations or arrows. The README adds no border, so keep the Atlassian chrome that shows where the screen lives (page title, byline, panel header). |
| Theme | Light (Atlassian default) for shots 02 to 06. Shot 01 is captured twice, light and dark, and shown with `<picture>`. |
| Data | Only the fictional payments demo: demo incidents labelled `blackout-demo` and the demo runbook text from the judge walkthrough. |
| Privacy | Use a dedicated demo site. Hide or crop out real names, email addresses, avatars of other people, site URLs you don't want public and any notification badges. Do not blur: re-capture with a clean account instead. |
| Browser | Chrome or Firefox, 100% zoom, no extensions visible, bookmarks bar hidden. |
| Consistency | Same site, same demo account, same runbook, captured in one session so version numbers line up across shots. |

## Prioritised shot list (in the README)

| # | Filename | Product state to capture | Theme and crop | Caption (README) | README placement |
|---|---|---|---|---|---|
| 01 | `01-regression-report-light.png`, `01-regression-report-dark.png` | Payments runbook after the drain step is deleted and **Run now** has finished. BLACKOUT byline dialog open, showing the failing tests as verified regressions with last passing and first failing versions. | Light **and** dark. Crop to the page title, byline and the open dialog, 16:10. | *(alt text)* The BLACKOUT byline dialog on the payments runbook after an edit, showing verified regressions. | Hero screenshot, directly under the integration strip |
| 02 | `02-runbook-dashboard.png` | *Apps → BLACKOUT* global page with the **Failing** filter selected and the payments runbook listed. | Light. Full page, 16:10. | Every runbook at a glance. | Capabilities grid, row 2 left |
| 03 | `03-incident-extraction.png` | Jira incident *"Payment queue backlog blocked checkout for 40 minutes"* with the BLACKOUT issue panel showing its three recovery-step cards, evidence and Preview, and the runbook selected. | Light. Crop to the issue panel plus the issue title. | Incident to test. | Capabilities grid, row 1 left |
| 04 | `04-human-approval.png` | Runbook byline dialog on a draft test, showing *"Approving publishes exactly these checks"* and both publication confirmations, before **Approve** is clicked. | Light. Crop to the dialog with the page title visible behind it. | A person approves. | Capabilities grid, row 1 right |
| 05 | `05-rovo-investigation.png` | Rovo Chat with the BLACKOUT agent answering *"What broke in this runbook, and when did it stop passing?"* on the regressed runbook. | Light. Crop to the chat panel, question and full answer visible. | Ask Rovo. | Centred under the capabilities grid |
| 06 | `06-version-timeline-recovery.png` | **Open full report** after the step is restored: version timeline showing pass, regression and fixed, with the remediation shown as resolved in BLACKOUT. | Light. Full page, 16:10. | Regression to recovery. | Capabilities grid, row 2 right |

To swap a placeholder in, change the `src` in `README.md` from `docs/assets/screenshots/NN-name.placeholder.svg` to `docs/assets/screenshots/NN-name.png`, delete the placeholder file and update the alt text if the image shows something more specific. For shot 01, replace the single `<img>` with:

```html
<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/01-regression-report-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/screenshots/01-regression-report-light.png">
  <img src="docs/assets/screenshots/01-regression-report-light.png" width="100%" alt="The BLACKOUT byline dialog on the payments runbook after an edit, showing verified regressions.">
</picture>
```

## Optional captures (not in the README)

Useful for the demo video, Devpost gallery or `TESTING.md`. Same house style.

| Filename | Product state |
|---|---|
| `07-passing-runbook.png` | Payments runbook with all tests passing; byline shows the full count. |
| `08-rovo-test-proposal.png` | Rovo Chat proposing a test from the incident, with the saved draft and its preview. |
| `09-jira-remediation.png` | The Jira remediation ticket BLACKOUT created: title, failed checks, versions and page link (no page text). |
| `10-remediation-resolved.png` | Byline dialog after recovery: *"Resolved in BLACKOUT: the test passes again on page version N"*. |
| `11-dark-mode-dashboard.png` | Shot 02 in dark theme, to show Atlassian design-token support. |

## Checklist before committing a screenshot

- It shows a state the product really produced on a real site.
- No personal data beyond the demo account.
- Version numbers, counts and labels match the other shots.
- File name matches this guide and the README reference.
- Placeholder removed and README `src` updated.
