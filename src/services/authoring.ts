import {
  ApproveTestInputSchema,
  CreateTestInputSchema,
  NO_RUN_ORDER,
  TestIdInputSchema,
  type PageState,
  type Runbook,
  type StoredRevision,
  type TestCase,
  type TestView,
} from '../domain/records';
import { EVALUATOR_VERSION } from '../engine/version';
import type { PageAccess, PageReader } from './confluence';
import { isTransientStatus, ServiceError, TransientError } from './errors';
import type { Store } from './store';
import { loadSuite, suiteRevisionOf } from './suite';

// Manual test authoring and human approval (ARCHITECTURE §7.4, D-009, D-019). Every operation
// checks permissions server-side through `PageAccess`; the UI is never trusted.

export interface AuthoringDeps {
  readonly store: Store;
  readonly pages: PageReader;
  readonly now: () => string;
  readonly newTestId: () => string;
}

const SUITE_UPDATE_ATTEMPTS = 4;

async function requireEdit(access: PageAccess, pageId: string): Promise<void> {
  if (!(await access.canEdit(pageId)))
    throw new ServiceError('FORBIDDEN', 'You need edit permission on this page.');
}

/** Creates the runbook record the first time a page gets a test. */
async function ensureRunbook(deps: AuthoringDeps, pageId: string): Promise<Runbook> {
  const existing = await deps.store.getRunbook(pageId);
  if (existing) return existing;
  const read = await deps.pages.read(pageId);
  if (!read.ok) {
    if (isTransientStatus(read.status)) throw new TransientError(read.status, read.retryAfterSeconds);
    throw new ServiceError('UNAVAILABLE', 'BLACKOUT cannot read this page.');
  }
  const now = deps.now();
  const runbook: Runbook = {
    pageId,
    spaceId: read.page.spaceId,
    title: read.page.title,
    suiteRevision: suiteRevisionOf([]),
    suiteSeq: 0,
    latestRunOrder: NO_RUN_ORDER,
    health: { pass: 0, fail: 0, review: 0, total: 0 },
    status: 'ACTIVE',
    createdAt: now,
    updatedAt: now,
  };
  await deps.store.createRunbook(runbook);
  return (await deps.store.getRunbook(pageId)) ?? runbook;
}

/** Recomputes the suite identity after an approval or retirement; retried on concurrent changes. */
export async function refreshSuite(deps: AuthoringDeps, pageId: string): Promise<void> {
  for (let attempt = 0; attempt < SUITE_UPDATE_ATTEMPTS; attempt += 1) {
    const runbook = await deps.store.getRunbook(pageId);
    if (!runbook) throw new ServiceError('NOT_FOUND', 'This page has no BLACKOUT tests.');
    const revision = suiteRevisionOf(await loadSuite(deps.store, pageId));
    if (runbook.suiteRevision === revision) return;
    if (await deps.store.updateSuite(pageId, runbook.suiteSeq, revision, deps.now())) return;
  }
  throw new ServiceError('CONFLICT', 'The test suite changed at the same time. Try again.');
}

export async function createDraft(
  deps: AuthoringDeps,
  access: PageAccess,
  pageId: string,
  input: unknown,
): Promise<TestCase> {
  const parsed = CreateTestInputSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError('INVALID', 'The test is not valid. Check every field.');
  await requireEdit(access, pageId);
  await ensureRunbook(deps, pageId);
  const now = deps.now();
  const testCase: TestCase = {
    testId: deps.newTestId(),
    pageId,
    title: parsed.data.title,
    severity: parsed.data.severity,
    status: 'DRAFT',
    revision: 0,
    draft: {
      procedure: parsed.data.procedure,
      assertions: parsed.data.assertions,
      sources: [],
      origin: 'MANUAL',
      authoredBy: access.accountId,
      createdAt: now,
    },
    createdBy: access.accountId,
    createdAt: now,
    updatedAt: now,
  };
  if (!(await deps.store.createTestCase(testCase))) throw new ServiceError('CONFLICT', 'Try again.');
  return testCase;
}

function withoutDraft(testCase: TestCase): TestCase {
  const copy = { ...testCase };
  delete copy.draft;
  return copy;
}

async function loadTest(deps: AuthoringDeps, testId: string): Promise<TestCase> {
  const testCase = await deps.store.getTestCase(testId);
  if (!testCase) throw new ServiceError('NOT_FOUND', 'This test no longer exists.');
  return testCase;
}

/** Approves the pending draft as a new immutable revision and publishes it to the page audience. */
export async function approveTest(
  deps: AuthoringDeps,
  access: PageAccess,
  input: unknown,
): Promise<{ pageId: string; testId: string; revision: number }> {
  const parsed = ApproveTestInputSchema.safeParse(input);
  if (!parsed.success) {
    throw new ServiceError(
      'INVALID',
      'Confirm that the test is published to everyone who can view the page.',
    );
  }
  const testCase = await loadTest(deps, parsed.data.testId);
  await requireEdit(access, testCase.pageId);
  const { draft } = testCase;
  if (!draft || testCase.status === 'RETIRED')
    throw new ServiceError('CONFLICT', 'There is nothing to approve.');
  if (draft.sources.length > 0) {
    // Incident browse checks (D-019) arrive with Jira authoring; until then sourced drafts stay restricted.
    throw new ServiceError('FORBIDDEN', 'Tests with incident sources cannot be approved here yet.');
  }
  const now = deps.now();
  const revision: StoredRevision = {
    testId: testCase.testId,
    revision: testCase.revision + 1,
    procedure: draft.procedure,
    assertions: draft.assertions,
    sources: draft.sources,
    origin: draft.origin,
    approvedBy: access.accountId,
    approvedAt: now,
    authoredBy: draft.authoredBy,
    publishedToPageAudience: true,
    pageId: testCase.pageId,
    createdAt: now,
  };
  const head: TestCase = withoutDraft({
    ...testCase,
    status: 'APPROVED',
    revision: revision.revision,
    updatedAt: now,
  });
  if (!(await deps.store.approveRevision(revision, head, testCase.updatedAt))) {
    throw new ServiceError(
      'CONFLICT',
      'This test changed while you were approving it. Reload and try again.',
    );
  }
  await refreshSuite(deps, testCase.pageId);
  return { pageId: testCase.pageId, testId: testCase.testId, revision: revision.revision };
}

/** Removes a test from the suite. Its revisions and past results are kept. */
export async function retireTest(
  deps: AuthoringDeps,
  access: PageAccess,
  input: unknown,
): Promise<{ pageId: string }> {
  const parsed = TestIdInputSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError('INVALID', 'Unknown test.');
  const testCase = await loadTest(deps, parsed.data.testId);
  await requireEdit(access, testCase.pageId);
  if (testCase.status === 'RETIRED') return { pageId: testCase.pageId };
  const head: TestCase = withoutDraft({ ...testCase, status: 'RETIRED', updatedAt: deps.now() });
  if (!(await deps.store.replaceTestCase(head, testCase.updatedAt))) {
    throw new ServiceError('CONFLICT', 'This test changed at the same time. Reload and try again.');
  }
  await refreshSuite(deps, testCase.pageId);
  return { pageId: testCase.pageId };
}

/** Everything the page view shows. Drafts are included only for users who can edit the page. */
export async function pageState(deps: AuthoringDeps, access: PageAccess, pageId: string): Promise<PageState> {
  if (!(await access.canView(pageId))) throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  const [runbook, latestRun, heads, canEdit] = await Promise.all([
    deps.store.getRunbook(pageId),
    deps.store.latestRun(pageId),
    deps.store.listTestCases(pageId),
    access.canEdit(pageId),
  ]);
  const tests: TestView[] = [];
  for (const head of heads.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (head.status === 'RETIRED') continue;
    const approved = head.revision > 0 ? await deps.store.getRevision(head.testId, head.revision) : undefined;
    if (!approved && !canEdit) continue;
    tests.push({
      testId: head.testId,
      title: head.title,
      severity: head.severity,
      status: head.status,
      revision: head.revision,
      ...(approved ? { procedure: approved.procedure, assertions: approved.assertions } : {}),
      ...(canEdit && head.draft
        ? {
            draft: {
              procedure: head.draft.procedure,
              assertions: head.draft.assertions,
              createdAt: head.draft.createdAt,
            },
          }
        : {}),
    });
  }
  return {
    pageId,
    canEdit,
    ...(runbook ? { runbook: { status: runbook.status, health: runbook.health, title: runbook.title } } : {}),
    ...(latestRun
      ? {
          latestRun: {
            pageVersion: latestRun.pageVersion,
            trigger: latestRun.trigger,
            finishedAt: latestRun.finishedAt,
            summary: latestRun.summary,
            results: latestRun.results,
            warnings: latestRun.warnings,
            evaluatorVersion: latestRun.evaluatorVersion,
          },
        }
      : {}),
    tests,
    evaluatorVersion: EVALUATOR_VERSION,
  };
}
