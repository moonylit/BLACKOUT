# Feasibility app

Disposable Forge app that proves the platform assumptions behind F1, F2, F4 and F5 (see [TASKS.md](../../TASKS.md)). It is not part of BLACKOUT. Its entities can never be deleted once deployed, which is why they live here and not in the real app (D-021). It records metadata only: IDs, versions, status codes, counts and timings, never page or issue text.

## Current state (2026-12-14)

The web trigger, queue, Jira trigger and all write operations were removed after their checks completed, and `SPIKE_TOKEN` and the web trigger URL were revoked. The `op=` steps below are historical. What remains serves the open real-user checks: the byline and issue panel (F1 as user) and a page-event logger for editor-created live docs (F2; read results with `forge logs`). Scopes are read-only plus app storage.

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

Run 2026-12-13 on one-atlas-euwq (development, app version 3.1, one installation `ad3dc42c…` connected to Confluence and Jira). Test data: BLK-1, page 3866633 in BLKOPS.

| Check | Result | Evidence |
| --- | --- | --- |
| F1 storage | Pass | A marker written by the Jira trigger (`ari:cloud:jira::site/…`) was read by the Confluence trigger (`ari:cloud:confluence::site/…`) on the same installation: KVS is shared across products. |
| F1 cross-product as app | Pass | Confluence trigger → `GET /rest/api/3/issue` 200; web trigger → Jira 200 and Confluence 200. |
| F1 UI as user | Not run | Needs a person to open the issue panel and the byline. |
| F2 events | Pass | 1 `created` + 10 `updated` events, versions 1–11 with none missing; latency p50 1.7 s, max 5.2 s, min 0.6 s; `updateTrigger: edit_page`. |
| F2 live docs | Pass (API) | Pages created through the v2 API are classic (no `subType`) unless `subtype: live` is sent. A Live Doc (page 4063233) emitted `initialized` and `started` at v1, and an API edit emitted `updated` at v2, all with `subType: live`; BLACKOUT received v2 as `live: true`. ADF read returned v1. Editor sessions (`snapshotted`) and whether editor-created pages default to Live Docs are not yet checked. |
| F2 selfGenerated | Finding | App-made edits (`asApp` PUT) arrived with `selfGenerated: false`. It cannot be used to filter the app's own Confluence edits. |
| F4 | Pass (app) | ADF returned for version 11 and version 1 (`returnedVersion` matched). As-user and restricted-page reads not yet checked. |
| F5 entity | Pass | Indexes ACTIVE after deploy; stale `runOrder` rejected (`CONDITIONAL_CHECK_FAILED`), newer accepted, final order 7; second `FAIL_IF_EXISTS` claim rejected (`KEY_CONFLICT`), first owner kept. A conditional write to an absent key is also rejected, so a record must exist before its first conditional update. |
| F5 queue | Pass | 6 events with concurrency key limit 1: 0 overlaps; processed out of push order (4,2,0,3,0,1); the duplicate was processed again. The key serialises but does not order, so the `runOrder` guard and run-key idempotency are required. |

Fixes during the run: the bundled default import of `@forge/kvs` was undefined, so use the named `kvs` export; `"type": "module"` with plain `.js` sources made the default import of `@forge/resolver` a namespace object ("is not a constructor"), so the package no longer sets it. BLACKOUT is unaffected: its sources are `.ts`.
