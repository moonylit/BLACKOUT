# Feasibility app

Disposable Forge app that proves the platform assumptions behind F1, F2, F4 and F5 (see [TASKS.md](../../TASKS.md)). It is not part of BLACKOUT. Its entities can never be deleted once deployed, which is why they live here and not in the real app (D-021). It records metadata only: IDs, versions, status codes, counts and timings, never page or issue text.

## Setup (owner-authorized steps marked ★)

1. ★ `forge login`
2. ★ `forge register` from this folder (adds `app.id`; accepts the Forge terms). Then `forge lint`.
3. `npm install`, then `forge variables set --encrypt SPIKE_TOKEN <random value>` (development environment).
4. ★ `forge deploy -e development`, then `forge install -e development --site one-atlas-euwq.atlassian.net --product confluence`, then connect Jira to the same installation.
5. `forge webtrigger create` for the `spike` trigger. Call it with header `x-spike-token: <SPIKE_TOKEN>` and `?op=<name>`.

## Procedure

| Check | Steps | Pass when |
| --- | --- | --- |
| F1 UI | Open the Jira issue panel on an issue, then the Confluence byline on a page, then the issue panel again | Byline shows `sawJira: true` and `sameInstallContext: true`; `asUserJiraStatus` and `asUserConfluenceStatus` are 200 |
| F1 events | Edit a page and an issue; `op=results` | `f1.confluence.sawOtherProduct` and `f1.jira.sawOtherProduct` are true; cross-call statuses are 200 |
| F1 as app | `op=f1-cross&issue=KEY&pageId=ID` | Both statuses are 200 |
| F2 | `op=f2-create-page&spaceId=ID`, then 10 human edits in the editor, then `op=f2-edit&pageId=ID`; `op=results` | One `updated` record per version; p50 and max `latencyMs` recorded; `subType` shows whether new pages are live docs; app edit has `selfGenerated: true` |
| F4 | `op=f4-read&pageId=ID&version=N` for the current and an older version, and for a restricted page | ADF node counts returned for each version; restricted behaviour recorded |
| F5 entity | `op=f5-entity` | `staleRejected` is REJECTED, `newerAccepted` OK, `finalRunOrder` is 7, `claimSecond` REJECTED, `claimOwner` is `a`; `conditionalOnAbsentKey` result recorded |
| F5 queue | `op=f5-queue`, wait about 30 s, `op=f5-queue-results&run=RUN` | `processed` is 6 and `overlaps` is 0 |

## Results

Not run yet: the Forge CLI is not logged in (2026-12-13).

| Check | Date | Result | Notes |
| --- | --- | --- | --- |
| F1 | | | |
| F2 | | | |
| F4 | | | |
| F5 | | | |
