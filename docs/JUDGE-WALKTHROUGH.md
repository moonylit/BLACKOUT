# Install BLACKOUT and test a runbook

There are two ways to try BLACKOUT. Both need the app installed first ([section 2](#2-install)).

- **[Try it in 5 minutes](#try-it-in-5-minutes)** after installing: one small runbook, tests suggested from the page, a break, its Jira ticket and, if the site has Rovo, one question to the BLACKOUT agent.
- **The full guide, about 15 minutes ([sections 1 to 9](#1-before-you-start)):** starts from a resolved Jira incident, as teams normally would, and covers recovery, alerts and Rovo.

Use a test project and a Confluence space where you can safely edit a fictional runbook. The example commands are text for the runbook. Do not execute them.

---

## Try it in 5 minutes

1. [Install BLACKOUT](#2-install) with Jira ticked, and give it the **Viewer** role in one Confluence space (section 2, step 3).
2. In that space, create a **page** (not a live doc) named *Quick test runbook*, paste or type this text and publish. It should show as a heading and a numbered list:

   ```text
   ## Recovery procedure

   1. Drain the payment queue.
   2. Restart the payments service.
   3. Confirm that new payments go through.
   ```

3. Under the title, click **BLACKOUT**, then **Suggest tests from this page**. It finds the three steps. Click **Save 3 as drafts**.
4. Under **Approve all 3 drafts**, tick the confirmation and click **Approve all 3**. The dialog shows **3/3 passing**.
5. Edit the page, delete step 1 and publish. Click the BLACKOUT label again (it may read **Tests pending**). The dialog checks the new version by itself and shows **2/3 passing**, **Broke in v2** and the exact step that is missing.
6. In the same dialog, click **Create remediation ticket**, enter the key of any Jira project where you can create issues, tick the sharing confirmation and click **Create remediation ticket** again. The Jira ticket says which step to put back.
7. **If the site has Rovo:** in the same dialog, click **Ask Rovo**. The BLACKOUT agent opens and explains the results. Then ask it *"What broke in this runbook, and how do I fix it?"*: it names the page version that broke the test and the exact text to put back. Without Rovo, the button gives you the question to copy instead, and steps 1 to 6 still work.

In daily use, tests normally come from resolved Jira incidents: BLACKOUT reads the recovery steps that worked and suggests a test for each one. The full guide below shows that, along with recovery, alerts and proposing tests with Rovo.

## 1. Before you start

| You need | Why |
|---|---|
| A Confluence Cloud and Jira Cloud site where you are **site admin** | To install the app and grant it space access |
| **Rovo** enabled on the site (optional) | Only for the BLACKOUT agent and **Propose with Rovo**. Everything else works without it; **Ask Rovo** then lets you copy the prompt instead. |
| A Confluence space you can administer | To give the app the Viewer role and create the runbook |
| A Jira project where you can browse resolved issues and create remediation tickets | To use an existing incident or create and resolve a fictional example |

**Permissions the app checks, for the signed-in user** (every check fails closed):

| Action | Needs |
|---|---|
| See results, **Run now** | View the page |
| Write or save a draft test | Edit the page |
| **Approve** a draft | Edit the page, browse every source incident, and read the incident comments the test came from. You also tick the confirmations. |
| **Create remediation ticket** | Edit the page, and create issues in the chosen Jira project |
| **Copy text**, **Compare versions** (restore view) | View the page; the earlier version is read as you |
| **Show incidents** | Browse the issues in the project whose key you enter |

BLACKOUT requests the following scopes. `storage:app`, `read:page:confluence`, `read:confluence-content.permission`, `read:confluence-content.summary`, `read:jira-work`, `write:jira-work`. The privacy worker uses `report:personal-data`. The app has no external egress.

## 2. Install

1. [Open the BLACKOUT installer](https://developer.atlassian.com/console/install/83928662-3151-4435-abdf-b4048e98be77?signature=AYABeIKgCkpjITWIDHOdwRoPzEQAAAADAAdhd3Mta21zAEthcm46YXdzOmttczp1cy13ZXN0LTI6NzA5NTg3ODM1MjQzOmtleS83MDVlZDY3MC1mNTdjLTQxYjUtOWY5Yi1lM2YyZGNjMTQ2ZTcAuAECAQB4CxqLTo9l4lqXuFjNim1xJM%2Bp%2F3TVP9xHS2BrU5DRRucBF%2BZf3KsvDnjEy2dkfldCagAAAH4wfAYJKoZIhvcNAQcGoG8wbQIBADBoBgkqhkiG9w0BBwEwHgYJYIZIAWUDBAEuMBEEDHgfgnFGJ6OTf0QY%2FQIBEIA718Hf8GYA5ifMeyF4t3zoTnpVWtH9Re1%2FKU6wrD8WhushXWOinIsjvwZ62b851xgADHq6PwZQngtkOzkAB2F3cy1rbXMAS2Fybjphd3M6a21zOmV1LXdlc3QtMTo3MDk1ODc4MzUyNDM6a2V5LzQ2MzBjZTZiLTAwYzMtNGRlMi04NzdiLTYyN2UyMDYwZTVjYwC4AQICAHi9bVMAkme4qVQX1fQHo6ePw3H40A7cGfz7yrmSfBWMXgEKQqC%2ByQrz%2FkJ4nQAPV9KEAAAAfjB8BgkqhkiG9w0BBwagbzBtAgEAMGgGCSqGSIb3DQEHATAeBglghkgBZQMEAS4wEQQMwj1YKrqgWx3d77%2BLAgEQgDtO87lJVEmHAdrNv%2FYl3v7d0SQbOYJwwf5NfAzKg4nwAPzY2q3Jhs4jr8gXTHZoORKxkQ95xG9eNXscXgAHYXdzLWttcwBLYXJuOmF3czprbXM6dXMtZWFzdC0xOjcwOTU4NzgzNTI0MzprZXkvNmMxMjBiYTAtNGNkNS00OTg1LWI4MmUtNDBhMDQ5NTJjYzU3ALgBAgIAeDYASx0XCjkny4iLV6vz%2BKtEGSGT6kdt0QRpkn6D%2FlVEAQF5CkKzuq7BuVAtoCppP9sAAAB%2BMHwGCSqGSIb3DQEHBqBvMG0CAQAwaAYJKoZIhvcNAQcBMB4GCWCGSAFlAwQBLjARBAzSywD%2FgYkIilE8omgCARCAO7IFteCczmhkw%2Bn9o8nHXgJXfgdQlZoSdVhLPylQNq%2FQFP3FTxOb3GynTho0blE1rJWG0Qfb0I3u%2BMonAgAAAAAMAAAQAAAAAAAAAAAAAAAAAC%2FnZ1toicG7cr9Ls1GOM4X%2F%2F%2F%2F%2FAAAAAQAAAAAAAAAAAAAAAQAAADLjuWeR4Re9flRAOvmFD3c%2BOAyJfHs1vqqA0VrdGdLYQysZ61aURqWl7Mbt%2BIrm%2BQGGNmzsX9iW0Coh7QrvzQoQ6A8%3D&product=confluence&product=jira), select **Get app** and choose your site.
2. On the installer screen, **tick Jira as well as Confluence**. Jira is unticked by default. Confluence is required, and Jira is needed for the incident, remediation and alert steps in this walkthrough. Then review the permissions and install.
3. **Give the app read access to the runbook space.** Go to *Space settings → Users*, click **Add people and agents**, search for **BLACKOUT**, choose the **Viewer** role and click **Add**, then **Save**. Background runs read the page as the app. Without this role the runbook cannot be read, and its tests do not run; the byline dialog then shows these steps.

## 3. Prepare a resolved incident

Use an existing resolved Jira issue with documented recovery steps. To reproduce the exact example below, reuse **Payment queue backlog blocked checkout for 40 minutes** if present. Otherwise, create one fictional issue with that summary in your Jira test project.

In its description add a **Resolution** heading and a numbered list. Put the command in a code block under step 2.

1. Drain the payment queue so no new transactions are accepted.
2. Restart the payments deployment:
   ```bash
   kubectl rollout restart deploy/payments
   ```

Add the following comment for the third proposal.

> Recovery: we drained the payment queue before the restart. Restarting first replayed stuck transactions and doubled the backlog.

Mark the example resolved or move it to Done. In Confluence, open *Apps → BLACKOUT*. Enter the Jira project key under **Create tests from incidents** and click **Show incidents**. You can also open the resolved issue directly in Jira. BLACKOUT does not create or transition source incidents.

## 4. Create the runbook

In the space where you granted Viewer access, create a **classic page** (not a live doc) named *Payments recovery runbook*. Use headings for section titles, numbered lists for steps, a **code block** for the command and a **warning panel** for the warning:

```text
Use this runbook when payment processing stalls or refunds back up.

## Recovery procedure
1. Drain the payment queue so no new transactions are accepted.
2. Restart the payments deployment:
   [code block] kubectl rollout restart deploy/payments
3. Set PAYMENT_RETRY_LIMIT=3 until the backlog clears.

## Database failover
1. If replication lag > 30 s:
   1. Promote the replica.
   2. Update the connection string.

## Refunds
Refund approval is required for refunds of ₹10,000 or more.

[Warning panel] Never restart the primary database during recovery.

## Incident timeline
14:05 On-call restarted the primary database, which extended the outage.
```

Publish. The byline under the title shows a quiet **BLACKOUT** label, because the page has no tests yet. On a site with no tested runbooks, *Apps → BLACKOUT* shows **Get your first result in 3 steps**, which is this walkthrough in short.

## 5. Turn an incident into tests

Open *"Payment queue backlog blocked checkout for 40 minutes"* in Jira. If the BLACKOUT panel is not on the issue yet, click the apps button next to the issue title (**View app actions**) and choose **BLACKOUT**. The **BLACKOUT** panel, *Recovery steps from this incident*, shows three cards, each with its evidence and a **Preview** of whether the runbook contains it.

1. Paste the **Payments recovery runbook** link into **Or a Confluence page link or ID**, or select it if already listed. With only one runbook, or after a first save, it is chosen for you.
2. **Drain card:** the proposed check is the instruction alone, *Drain the payment queue*, without the explanation after it. Click **Save draft**. Optionally, click **Edit** first and add `flush the payment queue` under **Aliases (comma separated)**.
3. **`kubectl rollout restart deploy/payments` card:** click **Save draft**.
4. **Third card** ("we drained the payment queue before the restart", from a comment): click **Not this step**. Its wording is not in the runbook. It stays hidden in this browser when you open the panel again; **Show 1 hidden step** brings it back.

When several steps are fine as proposed, **Save all N as drafts** saves each as its own draft in one click. Steps already saved, now or on an earlier visit, show **Saved as draft** or **In an approved test**, so they are not offered twice. A step that any approved test on the chosen runbook already checks (the same text on the page, however the check is written) also shows **In an approved test**.

Why the short phrase: BLACKOUT proposes the instruction without its explanation ("so no new transactions are accepted"), so *"Never drain…"* reads as **prohibited** and *"If needed, drain…"* as **hedged**. With the full incident sentence as the phrase, both would read as **not found**.

If the incident links to a Confluence page (a smart link or a pasted page URL in its description or a comment), the panel offers that page first under **Linked in this incident** and picks it when nothing was saved from the incident before.

Alternatives: **Propose with Rovo**, or ask the BLACKOUT agent *"Analyze this incident and propose regression tests"*. You can also write a test by hand from the runbook's byline (**Write a test**), or click **Suggest tests from this page** there: BLACKOUT reads the steps under the page's recovery-style headings (or its numbered list), leaves out the steps a test already checks, and saves the ones you keep as drafts. Agent proposals and suggestions are always drafts.

## 6. Approve

1. On the runbook, click the byline, which now reads **2 drafts to approve**. The dialog opens on **2 drafts waiting for your approval**; click **Review them**.
2. For each draft, read **"Approving publishes exactly these checks:"**.
3. Tick **"Publish this test's title, procedure and checks to everyone who can view this page"**, and the second confirmation for content derived from the incident.
4. Click **Approve** on each draft, or use **Approve all 2** with the same two confirmations once.

The suite runs and the dialog shows **2/2 passing**. After a page reload, the byline shows **Tests 2/2**. Under **Manage tests**, each approved test shows its revision and the date it was approved (for example *rev 1, approved 21 Dec 2026*). Who approved it is not shown.

## 7. Detect a regression

1. Edit the runbook, **delete step 1** ("Drain the payment queue…") and publish.
2. Open the byline. When the version you are viewing has no result yet, the dialog checks it at once and updates by itself (**Checking…**); there is no need to wait for the page event or press **Run now**.
3. Expected: the drain test **FAILS** (reason *not found*) as a **verified regression**. A red badge at the top of its card reads **Broke in vN** with the time BLACKOUT found it. The restart test still **PASSES**: the dialog shows **1/2 passing** and, after a page reload, the byline shows **Tests 1/2**.
4. Under the failing test, **Text in vN, the last version where this test passed** shows the deleted step exactly as it was, marked **Missing now**, read live from the page history. Click **Copy text**, **Compare versions** (Confluence's own comparison) or **Edit page**. BLACKOUT never edits the page itself.
5. Click **Open full report** for the full-page view, or open *Apps → BLACKOUT*: the summary bar counts passing and failing runbooks, and **Failing** filters the table. In the report's **Version history**, select a version and click **See what changed in vN** for Confluence's comparison with the version before it.

**Ask Rovo:** click **Ask Rovo**, or ask the agent *"What broke in this runbook, and when did it stop passing?"* Then ask *"What should I change in the runbook to fix this regression?"*: the agent's **suggest-runbook-fix** action returns the version that broke the test, the removed text from the last passing version and the wording to put back. The agent reports only what BLACKOUT's actions return. It never decides an outcome and never edits the page.

## 8. Create remediation

1. Check that the Jira audience can receive the approved procedure and failed checks. In the failing test's section of the byline dialog, or on its card in the full report, click **Create remediation ticket** and enter a **Jira project key**.
2. Tick **"Share this test's title, procedure and failed checks with everyone who can view issues in this project"**.
3. Click **Create remediation ticket**. A ticket is created that links to the failing page version.
4. The section now shows the ticket's key, which opens it in Jira, and its status instead of the button. BLACKOUT keeps one ticket per regression and never creates a duplicate.

## 9. Recover

Restore step 1, publish and open the byline; the dialog checks the new version by itself. If you added the alias in step 5, you can instead add *"Flush the payment queue first."* as a new step 1.

Expected:
- The dialog shows **2/2 passing**, and the byline returns to **Tests 2/2** after a page reload.
- **Open full report** lists the drain test under **Recovered** (**Recovered in vN**) and marks the ticket **Resolved** in the version history. BLACKOUT leaves the Jira ticket open for its owner to close; it never closes tickets.

## 10. Try other wording (optional)

Edit the approved drain step instead of deleting it. The results below come from running the evaluator on this exact runbook:

| Change to step 1 | Drain test |
|---|---|
| *"Never drain the payment queue; restart the pods instead."* | **FAIL**, prohibited |
| *"If needed, drain the payment queue."* | **REVIEW_REQUIRED**, hedged |
| *"Optionally drain the payment queue."* | **REVIEW_REQUIRED**, hedged |
| Rename `deploy/payments` in the code block | Restart test **FAIL** (commands match exactly) |

A test needs the step *instructed*. Mentioning it in a warning, a timeline or a prohibition does not count.

## 11. Alerts and edits (optional)

- **Alert when a test breaks.** In the byline dialog, click **Alert me when a test breaks**, enter the Jira project key, tick the sharing confirmation and click **Turn on alerts**. BLACKOUT checks that you and the app can both create issues there. Break the runbook again: the remediation ticket opens by itself, and the people who approved and created the test are added as watchers, so Jira emails them. If the app cannot create issues in that project, the dialog says so and **Create remediation ticket** stays available. A Jira admin can grant the app *Create issues* in the project, for example through the `atlassian-addons-project-access` role.
- **Edit a test.** Under **Manage tests**, click **Edit** on an approved test, change a check (for example add an alias) and click **Save edit**. The approved version keeps running; the edit shows as **Pending edit, not running yet** until an editor approves it, and then runs as the test's next revision. **Discard edit** drops it.
- **Write and approve at once.** **Write a test** has a **Severity** choice and an **Approve it now** confirmation, so a test you write yourself can be saved and approved in one step.

## 12. Find unprotected runbooks (optional)

1. In Confluence, add a page to the same space titled *"Card network failover"*, or any page under a page titled *Runbooks*. Do not add tests to it.
2. Open *Apps → BLACKOUT*. **Runbooks without tests** lists it with the rule that matched (**by title** or **by under a Runbooks page**). Click it to open the page and add its first test.
3. Type in **Search** to filter the runbook table, this list and the incident list at once.
4. Under **Create tests from incidents**, enter the Jira project key and click **Show incidents**: the incident you used shows **2 tests: 2 approved**; incidents without tests say **no tests yet**.
5. Click **Download CSV** to save the runbook table as it is filtered (status, tests passing, checked version, last checked, remediation).

BLACKOUT looks only in the spaces of runbooks you can already see with tests, and counts a page as a runbook when its title says runbook, playbook, recovery, failover or rollback, or when it sits under a page titled Runbooks or Playbooks. Pages are listed as you, so only pages you may view appear.

## Limitations

- Matching is deterministic wording plus approved aliases, not semantic. Paraphrases that use neither show as **FAIL** or **REVIEW_REQUIRED**, never as a silent PASS.
- Polarity cues ("never", "if needed") are English only.
- Use classic pages. Live docs have not been verified in the browser.
- The editor and agent create action, command, config, threshold, absent and order checks. Heading and condition scopes are evaluated by the engine, but cannot be created from the UI.
- Limits: 100 approved tests per page, 10 checks per test.

## Support

[Privacy policy](https://moonylit.github.io/BLACKOUT/privacy/) · [Contact Mohammad Ayaan](mailto:mohdayaan0819@gmail.com)
