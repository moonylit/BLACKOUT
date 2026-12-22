import { createHash } from 'node:crypto';
import type { PageState, RemediationView, ResultView, StoredRevision, TestRun } from '../domain/records';
import { CreateRemediationInputSchema, type Remediation } from '../domain/remediation';
import type { TestResult } from '../domain/schemas';
import { EVALUATOR_VERSION } from '../engine/version';
import type { PageAccess, PageReader } from './confluence';
import { runMatchesPage } from './contentIdentity';
import { ServiceError, TransientError } from './errors';
import { remediationTicket } from './remediationTicket';
import { CONFLICT_STATUS, nextStamp } from './runbookState';
import type { Store } from './store';
import { suiteMembers } from './suite';

// User-triggered remediation of a confirmed regression (ARCHITECTURE §7.3, D-022, D-031). The
// regression is revalidated from stored state on every request; one ticket per regression episode
// is guaranteed by a create-if-absent claim and, for interrupted attempts, a Jira label search.
// Tickets are created as the user, so Jira enforces the destination project's permissions.

export interface RemediationDeps {
  readonly store: Store;
  readonly pages: PageReader;
  readonly now: () => string;
}

export interface IssueRef {
  readonly id: string;
  readonly key: string;
}

export interface NewIssue {
  readonly projectKey: string;
  readonly issueTypeId: string;
  readonly summary: string;
  readonly description: unknown;
  readonly labels: readonly string[];
}

/** Jira as the signed-in user. */
export interface RemediationJira {
  /** The issue type to use; refuses (FORBIDDEN) when the user cannot create issues in the project. */
  issueTypeFor(projectKey: string): Promise<string>;
  createIssue(issue: NewIssue): Promise<IssueRef>;
  findByLabel(label: string): Promise<IssueRef | undefined>;
  /** Adds a watcher to the ticket so Jira notifies them; refuses when Jira does not allow it. */
  addWatcher(issueKey: string, accountId: string): Promise<void>;
}

export type RemediationOutcome = RemediationView & { readonly created: boolean };

/** A claim older than this may be taken over once a label search finds no ticket (§7.3). */
export const STALE_CLAIM_MS = 15 * 60 * 1000;
const LABEL_HEX = 12;
/** Marks every BLACKOUT remediation ticket, next to the episode label. */
export const REMEDIATION_LABEL = 'blackout-remediation';

/** One key per regression episode: test edits keep it, a recurrence after a fix gets a new one. */
export const remediationKey = (pageId: string, testId: string, lastPassingVersion?: number): string =>
  createHash('sha256')
    .update(
      `${pageId}\n${testId}\n${lastPassingVersion === undefined ? 'never' : String(lastPassingVersion)}`,
    )
    .digest('hex');

export const remediationLabel = (dedupeKey: string): string => `blackout-${dedupeKey.slice(0, LABEL_HEX)}`;

interface Regression {
  readonly run: TestRun;
  readonly result: TestResult & { readonly lastPassingVersion: number };
  readonly revision: StoredRevision;
  readonly title: string;
}

const outdated = (): ServiceError =>
  new ServiceError('CONFLICT', 'These results are out of date. Run the tests again, then retry.');

/**
 * The regression as it stands now (D-022): the user edits the page; the published run checked the
 * version the user is viewing with the current suite and evaluator; the test failed there after
 * having passed before. REVIEW REQUIRED never qualifies.
 */
async function currentRegression(
  { store, pages }: RemediationDeps,
  access: PageAccess,
  pageId: string,
  testId: string,
): Promise<Regression> {
  if (!(await access.canEdit(pageId)))
    throw new ServiceError('FORBIDDEN', 'You need edit permission on this page.');
  const testCase = await store.getTestCase(testId);
  if (testCase?.pageId !== pageId) throw new ServiceError('INVALID', 'This test is not on this page.');
  const viewed = await access.viewedVersion(pageId);
  const runbook = await store.getRunbook(pageId);
  if (!runbook || runbook.status !== 'ACTIVE' || !runbook.latestRunKey || viewed === undefined)
    throw outdated();
  const member = (await suiteMembers(store, runbook)).find((m) => m.testId === testId);
  const run = await store.getRun(runbook.latestRunKey);
  if (
    !member ||
    !run ||
    run.epoch !== runbook.epoch ||
    run.suiteSeq !== runbook.suiteSeq ||
    run.evaluatorVersion !== EVALUATOR_VERSION ||
    run.pageVersion !== viewed ||
    !(await runMatchesPage(pages, run))
  )
    throw outdated();
  const result = run.results.find((r) => r.testId === testId && r.revision === member.revision);
  if (result?.outcome !== 'FAIL' || result.lastPassingVersion === undefined) {
    throw new ServiceError(
      'CONFLICT',
      'Only a confirmed regression (a test that passed before and fails now) can get a remediation ticket.',
    );
  }
  const revision = await store.getRevision(testId, member.revision);
  if (!revision) throw new TransientError(CONFLICT_STATUS);
  return {
    run,
    result: { ...result, lastPassingVersion: result.lastPassingVersion },
    revision,
    title: testCase.title,
  };
}

export const opened = (record: Remediation, issue: IssueRef, now: string): Remediation => ({
  ...record,
  status: 'OPEN',
  issueId: issue.id,
  issueKey: issue.key,
  updatedAt: nextStamp(record.updatedAt, now),
});

const TAKE_OVER = Symbol('take over');

/** Jira refused the request (a rate limit included), so no ticket was created. */
export const createdNothing = (error: unknown): boolean =>
  error instanceof ServiceError || (error instanceof TransientError && error.status === 429);

export const isStaleClaim = (record: Remediation, now: string): boolean =>
  record.status === 'CLAIMED' && Date.parse(now) - Date.parse(record.claimedAt) >= STALE_CLAIM_MS;

/** What an existing record means for this request, or that the caller may take it over. */
async function existingOutcome(
  deps: RemediationDeps,
  access: PageAccess,
  jira: RemediationJira,
  record: Remediation,
): Promise<RemediationOutcome | typeof TAKE_OVER> {
  const view = await viewOf(access, record, deps.now());
  if (view) return { ...view, created: false };
  // Jira refused the last attempt, or this user's own attempt never finished.
  const found = await jira.findByLabel(remediationLabel(record.dedupeKey));
  if (!found) return TAKE_OVER;
  const adopted = opened(record, found, deps.now());
  await deps.store.replaceRemediation(adopted, record.updatedAt);
  // The label search ran as this user, so they can browse the ticket it found.
  return { status: 'OPEN', issueKey: found.key, created: false };
}

/** Creates the Jira ticket for a confirmed regression, at most once per regression episode. */
export async function createRemediation(
  deps: RemediationDeps,
  access: PageAccess,
  jira: RemediationJira,
  pageId: string,
  input: unknown,
  siteUrl?: string,
): Promise<RemediationOutcome> {
  const parsed = CreateRemediationInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(
      'INVALID',
      'Enter a Jira project key and confirm that the test is shared with that project.',
    );
  }
  const { testId, projectKey } = parsed.data;
  const regression = await currentRegression(deps, access, pageId, testId);
  const dedupeKey = remediationKey(pageId, testId, regression.result.lastPassingVersion);

  const existing = await deps.store.getRemediation(dedupeKey);
  if (existing) {
    const outcome = await existingOutcome(deps, access, jira, existing);
    if (outcome !== TAKE_OVER) return outcome;
  }
  // Destination permissions are checked before claiming, so a refusal leaves nothing behind.
  const issueTypeId = await jira.issueTypeFor(projectKey);
  const now = deps.now();
  const claim: Remediation = {
    dedupeKey,
    pageId,
    testId,
    status: 'CLAIMED',
    projectKey,
    pageVersion: regression.run.pageVersion,
    lastPassingVersion: regression.result.lastPassingVersion,
    claimedAt: now,
    claimedBy: access.accountId,
    updatedAt: existing ? nextStamp(existing.updatedAt, now) : now,
  };
  const claimed = existing
    ? await deps.store.replaceRemediation(claim, existing.updatedAt)
    : await deps.store.createRemediation(claim);
  // Another request holds the episode and is creating its ticket.
  if (!claimed) return { status: 'PENDING', created: false };

  const ticket = remediationTicket({
    title: regression.title,
    revision: regression.revision,
    result: regression.result,
    pageId,
    pageVersion: regression.run.pageVersion,
    evaluatorVersion: regression.run.evaluatorVersion,
    ...(siteUrl ? { siteUrl } : {}),
  });
  let issue: IssueRef;
  try {
    issue = await jira.createIssue({
      projectKey,
      issueTypeId,
      summary: ticket.summary,
      description: ticket.description,
      labels: [REMEDIATION_LABEL, remediationLabel(dedupeKey)],
    });
  } catch (error) {
    // Without a refusal from Jira the ticket may exist, so the claim stays with this user.
    if (createdNothing(error)) {
      const failed = {
        ...claim,
        status: 'FAILED' as const,
        updatedAt: nextStamp(claim.updatedAt, deps.now()),
      };
      await deps.store.replaceRemediation(failed, claim.updatedAt).catch(() => false);
    }
    throw error;
  }
  // If this write is lost, the next request finds the ticket by its label.
  await deps.store.replaceRemediation(opened(claim, issue, deps.now()), claim.updatedAt).catch(() => false);
  return { status: 'OPEN', issueKey: issue.key, created: true };
}

/**
 * The page version at which this run shows a regression's test recovered, if it does. A pass shows
 * it at the run's own version. A failure or review shows it only through verified continuity: a
 * later episode whose last passing version lies after the regression means the test passed there, even
 * though that version was never evaluated on its own. Otherwise nothing is guessed.
 */
function recoveredVersion(record: Remediation, run: TestRun): number | undefined {
  const result = run.results.find((r) => r.testId === record.testId);
  if (result?.outcome === 'PASS') return run.pageVersion > record.pageVersion ? run.pageVersion : undefined;
  // A failure or a review: neither is a pass, but either carries the verified last passing version.
  const passedAt = result?.lastPassingVersion;
  return passedAt !== undefined && passedAt > record.pageVersion ? passedAt : undefined;
}

/**
 * Marks regressions resolved once their test is shown to have recovered, at the verified recovery
 * version (see `recoveredVersion`). The Jira ticket is left as it is: its owner closes it. Runs
 * repeat this, so a missed update is made by the next one.
 */
export async function resolveRemediations(deps: RemediationDeps, run: TestRun): Promise<number> {
  const open = (await deps.store.listRemediations(run.pageId)).filter((r) => r.status === 'OPEN');
  let resolved = 0;
  for (const record of open) {
    const resolvedVersion = recoveredVersion(record, run);
    if (resolvedVersion === undefined) continue;
    const done: Remediation = {
      ...record,
      status: 'DONE',
      resolvedVersion,
      updatedAt: nextStamp(record.updatedAt, deps.now()),
    };
    if (await deps.store.replaceRemediation(done, record.updatedAt)) resolved += 1;
  }
  return resolved;
}

const VIEW_STATUS: Readonly<Record<Remediation['status'], RemediationView['status'] | undefined>> = {
  CLAIMED: 'PENDING',
  OPEN: 'OPEN',
  DONE: 'RESOLVED',
  FAILED: undefined,
};

/**
 * The record shown next to a result: the current episode's, or, for a recovery, the one this very
 * run resolved. A ticket of an earlier episode never appears on a later card.
 */
async function recordFor(
  store: Store,
  listed: readonly Remediation[],
  pageId: string,
  pageVersion: number,
  result: ResultView,
): Promise<Remediation | undefined> {
  if (result.outcome === 'FAIL' && result.lastPassingVersion !== undefined) {
    return store.getRemediation(remediationKey(pageId, result.testId, result.lastPassingVersion));
  }
  if (result.outcome !== 'PASS') return undefined;
  return listed
    .filter((r) => r.testId === result.testId && r.status === 'DONE' && r.resolvedVersion === pageVersion)
    .sort((a, b) => b.pageVersion - a.pageVersion)[0];
}

/**
 * A record as the user sees it; nothing means the button is offered. An unfinished attempt is
 * offered again only to the user who started it: their label search can see the ticket if Jira
 * created it, which another user's may not.
 */
async function viewOf(
  access: PageAccess,
  record: Remediation,
  now: string,
): Promise<RemediationView | undefined> {
  const status = VIEW_STATUS[record.status];
  if (!status) return undefined;
  if (isStaleClaim(record, now)) {
    // A claim with no person behind it (made by break alerts, or its account was erased) may be
    // retried by any editor: the label search finds the ticket if Jira created it.
    return record.claimedBy === undefined || record.claimedBy === access.accountId
      ? undefined
      : { status: 'UNCONFIRMED' };
  }
  // The key is shown only to users Jira lets see the ticket; a failed check hides it.
  const visible = record.issueId ? await access.canBrowseIssues([record.issueId]).catch(() => false) : false;
  return {
    status,
    pageVersion: record.pageVersion,
    ...(visible && record.issueKey ? { issueKey: record.issueKey } : {}),
    ...(status === 'RESOLVED' && record.resolvedVersion ? { resolvedVersion: record.resolvedVersion } : {}),
  };
}

/**
 * The page view with each result's remediation, if any. Best effort: if remediations cannot be
 * read, the page view is shown without them.
 */
export async function withRemediations(
  deps: RemediationDeps,
  access: PageAccess,
  state: PageState,
): Promise<PageState> {
  const run = state.latestRun;
  if (!run || run.results.length === 0) return state;
  try {
    const listed = await deps.store.listRemediations(state.pageId);
    const now = deps.now();
    const results = await Promise.all(
      run.results.map(async (result) => {
        const record = await recordFor(deps.store, listed, state.pageId, run.pageVersion, result);
        const remediation = record ? await viewOf(access, record, now) : undefined;
        return remediation ? { ...result, remediation } : result;
      }),
    );
    return { ...state, latestRun: { ...run, results } };
  } catch (error) {
    console.warn('remediation: not shown', error instanceof Error ? error.name : 'unknown');
    return state;
  }
}
