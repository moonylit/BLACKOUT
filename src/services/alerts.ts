import {
  SetAlertsInputSchema,
  type AlertFailure,
  type AlertSetting,
  type AlertsView,
} from '../domain/alerts';
import type { TestRun } from '../domain/records';
import type { Remediation } from '../domain/remediation';
import type { PageAccess } from './confluence';
import { ServiceError, TransientError } from './errors';
import { reportable } from './privacyProjection';
import {
  createdNothing,
  isStaleClaim,
  opened,
  REMEDIATION_LABEL,
  remediationKey,
  remediationLabel,
  type RemediationDeps,
  type RemediationJira,
} from './remediation';
import { remediationTicket } from './remediationTicket';
import { nextStamp } from './runbookState';
import { suiteMembers } from './suite';

// Break alerts (D-038). With alerts on, a published run that shows a confirmed regression opens
// that regression's remediation ticket by itself, as the app, in the project an editor chose. It is
// the same ticket, label and one-per-episode claim as the manual button, so the two never create
// a second ticket, and when the app cannot create it the button is offered as before. Jira
// notifies the people already recorded on the test (who approved and who created it) by adding
// them as watchers; nothing about them is stored here.

/** What a person who can view the page sees about its alerts; failures only to editors. */
export async function alertsView(
  deps: Pick<RemediationDeps, 'store'>,
  access: PageAccess,
  pageId: string,
): Promise<AlertsView> {
  if (!(await access.canView(pageId))) throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  const [setting, canChange] = await Promise.all([
    deps.store.getAlertSetting(pageId),
    access.canEdit(pageId),
  ]);
  if (!setting) return { enabled: false, canChange };
  return {
    enabled: true,
    projectKey: setting.projectKey,
    canChange,
    ...(canChange && setting.lastFailure ? { lastFailure: setting.lastFailure } : {}),
  };
}

/**
 * Turns alerts on or off for a page the user can edit. Turning them on checks, before anything is
 * stored, that the user can create issues in the project (they are the one sharing the test with
 * it) and that the app can too (it creates the tickets later, with nobody signed in).
 */
export async function setAlerts(
  deps: RemediationDeps,
  access: PageAccess,
  userJira: RemediationJira,
  appJira: RemediationJira,
  pageId: string,
  input: unknown,
  siteUrl?: string,
): Promise<AlertsView> {
  const parsed = SetAlertsInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(
      'INVALID',
      'Enter a Jira project key and confirm that failing tests are shared with that project.',
    );
  }
  if (!(await access.canEdit(pageId)))
    throw new ServiceError('FORBIDDEN', 'You need edit permission on this page.');
  if (!parsed.data.enabled) {
    await deps.store.deleteAlertSetting(pageId);
    return alertsView(deps, access, pageId);
  }
  const { projectKey } = parsed.data;
  await userJira.issueTypeFor(projectKey);
  try {
    await appJira.issueTypeFor(projectKey);
  } catch (error) {
    if (error instanceof TransientError) throw error;
    throw new ServiceError(
      'INVALID',
      `BLACKOUT cannot create issues in ${projectKey}. A Jira admin can give the app the Create issues permission there, for example through the atlassian-addons-project-access role, then turn alerts on again.`,
    );
  }
  await deps.store.putAlertSetting({
    pageId,
    projectKey,
    enabledAt: deps.now(),
    ...(siteUrl ? { siteUrl } : {}),
  });
  return alertsView(deps, access, pageId);
}

async function noteFailure(
  deps: RemediationDeps,
  pageId: string,
  failure: Omit<AlertFailure, 'at'>,
): Promise<void> {
  const current = await deps.store.getAlertSetting(pageId);
  if (current) await deps.store.putAlertSetting({ ...current, lastFailure: { ...failure, at: deps.now() } });
}

async function clearFailure(deps: RemediationDeps, setting: AlertSetting): Promise<void> {
  if (!setting.lastFailure) return;
  const current = await deps.store.getAlertSetting(setting.pageId);
  if (current?.lastFailure) {
    const cleared = { ...current };
    delete cleared.lastFailure;
    await deps.store.putAlertSetting(cleared);
  }
}

/** Settles an alert claim that never finished: adopts the ticket Jira made, or frees the episode. */
async function settleStaleClaim(deps: RemediationDeps, jira: RemediationJira, record: Remediation) {
  const found = await jira.findByLabel(remediationLabel(record.dedupeKey));
  const next: Remediation = found
    ? opened(record, found, deps.now())
    : { ...record, status: 'FAILED', updatedAt: nextStamp(record.updatedAt, deps.now()) };
  await deps.store.replaceRemediation(next, record.updatedAt);
}

/**
 * Opens the ticket of every confirmed regression in a just-published run of a page with alerts
 * on. Best effort and repeatable: every later run of the page calls it again, and an episode that
 * already has a record (open, resolved, being created or failed) is left alone.
 */
export async function openAlertTickets(
  deps: RemediationDeps,
  jira: RemediationJira,
  run: TestRun,
): Promise<number> {
  const setting = await deps.store.getAlertSetting(run.pageId);
  if (!setting) return 0;
  const runbook = await deps.store.getRunbook(run.pageId);
  if (
    !runbook ||
    runbook.status !== 'ACTIVE' ||
    runbook.latestRunKey !== run.runKey ||
    run.epoch !== runbook.epoch ||
    run.suiteSeq !== runbook.suiteSeq
  )
    return 0;
  const members = await suiteMembers(deps.store, runbook);
  let openedCount = 0;
  for (const result of run.results) {
    if (result.outcome !== 'FAIL' || result.lastPassingVersion === undefined) continue;
    if (!members.some((m) => m.testId === result.testId && m.revision === result.revision)) continue;
    const dedupeKey = remediationKey(run.pageId, result.testId, result.lastPassingVersion);
    const existing = await deps.store.getRemediation(dedupeKey);
    if (existing) {
      if (existing.claimedBy === undefined && isStaleClaim(existing, deps.now()))
        await settleStaleClaim(deps, jira, existing);
      continue;
    }
    const [testCase, revision] = await Promise.all([
      deps.store.getTestCase(result.testId),
      deps.store.getRevision(result.testId, result.revision),
    ]);
    if (!testCase || !revision) continue;

    let issueTypeId: string;
    try {
      issueTypeId = await jira.issueTypeFor(setting.projectKey);
    } catch (error) {
      if (error instanceof TransientError) throw error;
      await noteFailure(deps, run.pageId, { testId: result.testId, reason: 'NO_PROJECT_ACCESS' });
      return openedCount;
    }
    const now = deps.now();
    const claim: Remediation = {
      dedupeKey,
      pageId: run.pageId,
      testId: result.testId,
      status: 'CLAIMED',
      projectKey: setting.projectKey,
      pageVersion: run.pageVersion,
      lastPassingVersion: result.lastPassingVersion,
      claimedAt: now,
      updatedAt: now,
    };
    // Someone pressed the button at the same moment: their ticket is the one.
    if (!(await deps.store.createRemediation(claim))) continue;
    const ticket = remediationTicket({
      title: testCase.title,
      revision,
      result,
      pageId: run.pageId,
      pageVersion: run.pageVersion,
      evaluatorVersion: run.evaluatorVersion,
      ...(setting.siteUrl ? { siteUrl: setting.siteUrl } : {}),
    });
    let issue;
    try {
      issue = await jira.createIssue({
        projectKey: setting.projectKey,
        issueTypeId,
        summary: ticket.summary,
        description: ticket.description,
        labels: [REMEDIATION_LABEL, remediationLabel(dedupeKey)],
      });
    } catch (error) {
      // Without a refusal from Jira the ticket may exist: the claim stays until a later run's
      // label search settles it, and meanwhile any editor may use the button.
      if (createdNothing(error)) {
        await deps.store.replaceRemediation(
          { ...claim, status: 'FAILED', updatedAt: nextStamp(claim.updatedAt, deps.now()) },
          claim.updatedAt,
        );
        await noteFailure(deps, run.pageId, { testId: result.testId, reason: 'CREATE_FAILED' });
      }
      continue;
    }
    await deps.store.replaceRemediation(opened(claim, issue, deps.now()), claim.updatedAt).catch(() => false);
    openedCount += 1;

    // Jira emails watchers; an app-created ticket with no assignee would otherwise reach nobody.
    const people = [...new Set([revision.approvedBy, testCase.createdBy])].filter((id): id is string =>
      reportable(id),
    );
    const added = await Promise.all(
      people.map((accountId) =>
        jira.addWatcher(issue.key, accountId).then(
          () => true,
          () => false,
        ),
      ),
    );
    if (people.length > 0 && added.every(Boolean)) await clearFailure(deps, setting);
    else await noteFailure(deps, run.pageId, { testId: result.testId, reason: 'WATCHERS_FAILED' });
  }
  return openedCount;
}
