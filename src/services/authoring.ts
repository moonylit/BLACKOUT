import {
  ApproveTestInputSchema,
  CreateTestInputSchema,
  MAX_OPEN_TESTS_PER_PAGE,
  MAX_SUITE_TESTS,
  NO_RUN_ORDER,
  TestIdInputSchema,
  type Draft,
  type PageState,
  type Runbook,
  type StoredRevision,
  type SuiteMember,
  type TestCase,
  type TestRun,
  type TestView,
} from '../domain/records';
import { EVALUATOR_VERSION } from '../engine/version';
import type { PageAccess, PageReader } from './confluence';
import { isTransientStatus, ServiceError, TransientError } from './errors';
import { CONFLICT_STATUS, EMPTY_HEALTH, nextStamp, updateRunbook, withSuite } from './runbookState';
import { summarise } from './runs';
import type { Store } from './store';
import { suiteMembers, suiteRevisionOf } from './suite';

// Manual test authoring and human approval (ARCHITECTURE §7.4, D-009, D-019). Every operation
// checks permissions server-side through `PageAccess`; the UI is never trusted.

export interface AuthoringDeps {
  readonly store: Store;
  readonly pages: PageReader;
  readonly now: () => string;
  readonly newTestId: () => string;
}

const SUITE_UPDATE_ATTEMPTS = 6;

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
    suite: [],
    epoch: 0,
    latestRunOrder: NO_RUN_ORDER,
    health: EMPTY_HEALTH,
    status: 'ACTIVE',
    statusAt: now,
    createdAt: now,
    updatedAt: now,
  };
  await deps.store.createRunbook(runbook);
  return (await deps.store.getRunbook(pageId)) ?? runbook;
}

const latestRunOf = (store: Store, runbook: Runbook): Promise<TestRun | undefined> =>
  runbook.latestRunKey ? store.getRun(runbook.latestRunKey) : Promise.resolve(undefined);

/**
 * Commits a test change together with the runbook's new suite (H3, H4): one transaction, retried
 * while only the runbook moved. `change` returns the new suite, or null if the runbook already
 * has it. A conflict on the test itself is reported to the user.
 */
async function commitWithSuite(
  deps: AuthoringDeps,
  testCase: TestCase,
  head: TestCase,
  change: (suite: SuiteMember[]) => SuiteMember[] | null,
  revision?: StoredRevision,
): Promise<void> {
  for (let attempt = 0; attempt < SUITE_UPDATE_ATTEMPTS; attempt += 1) {
    const runbook = await deps.store.getRunbook(testCase.pageId);
    if (!runbook) throw new ServiceError('NOT_FOUND', 'This page has no BLACKOUT tests.');
    const suite = change(await suiteMembers(deps.store, runbook));
    const next = suite
      ? withSuite(runbook, suite, await latestRunOf(deps.store, runbook))
      : { ...runbook, suite: runbook.suite ?? [] };
    const committed = await deps.store.commitTestChange({
      head,
      expectedHeadUpdatedAt: testCase.updatedAt,
      ...(revision ? { revision } : {}),
      runbook: { ...next, updatedAt: nextStamp(runbook.updatedAt, deps.now()) },
      expectedRunbookUpdatedAt: runbook.updatedAt,
    });
    if (committed) return;
    const current = await deps.store.getTestCase(testCase.testId);
    if (current?.updatedAt !== testCase.updatedAt) {
      throw new ServiceError('CONFLICT', 'This test changed at the same time. Reload and try again.');
    }
  }
  throw new TransientError(CONFLICT_STATUS);
}

const upsert = (suite: readonly SuiteMember[], member: SuiteMember): SuiteMember[] => [
  ...suite.filter((m) => m.testId !== member.testId),
  member,
];

/** Makes sure an approved test is in the suite, for an approval repeated after a lost response. */
async function ensureMember(deps: AuthoringDeps, testCase: TestCase): Promise<void> {
  const member = { testId: testCase.testId, revision: testCase.revision };
  await updateRunbook(deps.store, testCase.pageId, deps.now, async (runbook) => {
    const suite = await suiteMembers(deps.store, runbook);
    if (suite.some((m) => m.testId === member.testId && m.revision === member.revision)) return null;
    return withSuite(runbook, upsert(suite, member), await latestRunOf(deps.store, runbook));
  });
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
  const open = (await deps.store.listTestCases(pageId)).filter((t) => t.status !== 'RETIRED');
  if (open.length >= MAX_OPEN_TESTS_PER_PAGE) {
    throw new ServiceError('INVALID', `A page can have at most ${String(MAX_OPEN_TESTS_PER_PAGE)} tests.`);
  }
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

/** True when the user may see a draft's incident-derived content: every source must be browsable. */
async function canSeeSources(access: PageAccess, draft: Draft): Promise<boolean> {
  if (draft.sources.length === 0) return true;
  return access.canBrowseIssues([...new Set(draft.sources.map((s) => s.issueId))]);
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
  const done = { pageId: testCase.pageId, testId: testCase.testId };
  if (!draft && testCase.status === 'APPROVED') {
    // Already approved (for example, a retry after a lost response): idempotent.
    await ensureMember(deps, testCase);
    return { ...done, revision: testCase.revision };
  }
  if (!draft || testCase.status === 'RETIRED')
    throw new ServiceError('CONFLICT', 'There is nothing to approve.');
  if (draft.sources.length > 0) {
    // Incident-derived content needs source-level access and its own confirmation (D-019, M9).
    if (!(await canSeeSources(access, draft))) {
      throw new ServiceError('FORBIDDEN', 'You need access to every source incident to approve this test.');
    }
    if (parsed.data.publishIncidentContent !== true) {
      throw new ServiceError(
        'INVALID',
        'Confirm that content derived from the source incidents is published to everyone who can view the page.',
      );
    }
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
    updatedAt: nextStamp(testCase.updatedAt, now),
  });
  await commitWithSuite(
    deps,
    testCase,
    head,
    (suite) => {
      const next = upsert(suite, { testId: testCase.testId, revision: revision.revision });
      if (next.length > MAX_SUITE_TESTS) {
        throw new ServiceError(
          'INVALID',
          `A page can have at most ${String(MAX_SUITE_TESTS)} approved tests.`,
        );
      }
      return next;
    },
    revision,
  );
  return { ...done, revision: revision.revision };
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
  const head: TestCase = withoutDraft({
    ...testCase,
    status: 'RETIRED',
    updatedAt: nextStamp(testCase.updatedAt, deps.now()),
  });
  await commitWithSuite(deps, testCase, head, (suite) =>
    suite.some((m) => m.testId === testCase.testId)
      ? suite.filter((m) => m.testId !== testCase.testId)
      : null,
  );
  return { pageId: testCase.pageId };
}

/** Everything the page view shows. Drafts are included only for users who can edit the page. */
export async function pageState(deps: AuthoringDeps, access: PageAccess, pageId: string): Promise<PageState> {
  if (!(await access.canView(pageId))) throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  const [runbook, listed, canEdit] = await Promise.all([
    deps.store.getRunbook(pageId),
    deps.store.listTestCases(pageId),
    access.canEdit(pageId),
  ]);
  const suite = runbook?.suite ?? [];
  // The index may lag (H6): approved tests it does not show yet are read directly.
  const missing = suite.filter((m) => !listed.some((t) => t.testId === m.testId));
  const direct = await Promise.all(missing.map((m) => deps.store.getTestCase(m.testId)));
  const heads = [...listed, ...direct.filter((t): t is TestCase => t !== undefined)];
  const tests: TestView[] = [];
  for (const head of heads.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    if (head.status === 'RETIRED') continue;
    const approved = head.revision > 0 ? await deps.store.getRevision(head.testId, head.revision) : undefined;
    const showDraft = canEdit && head.draft !== undefined && (await canSeeSources(access, head.draft));
    // A draft-only test is visible only together with its draft (its title may come from incidents).
    if (!approved && !showDraft) continue;
    tests.push({
      testId: head.testId,
      title: head.title,
      severity: head.severity,
      status: head.status,
      revision: head.revision,
      ...(approved ? { procedure: approved.procedure, assertions: approved.assertions } : {}),
      ...(showDraft && head.draft
        ? {
            draft: {
              procedure: head.draft.procedure,
              assertions: head.draft.assertions,
              createdAt: head.draft.createdAt,
              sourceCount: head.draft.sources.length,
            },
          }
        : {}),
    });
  }
  const latestRun = runbook ? await latestRunOf(deps.store, runbook) : undefined;
  return {
    pageId,
    canEdit,
    ...(runbook ? { runbook: { status: runbook.status, health: runbook.health, title: runbook.title } } : {}),
    ...(runbook && latestRun ? { latestRun: latestRunView(runbook, suite, latestRun) } : {}),
    tests,
    evaluatorVersion: EVALUATOR_VERSION,
  };
}

/**
 * The published run as the page view shows it (H5, H8): results of retired or replaced tests are
 * left out, the run is marked not current when anything it depended on changed, and evidence
 * quoted from a page the app can no longer read is withheld.
 */
function latestRunView(
  runbook: Runbook,
  suite: readonly SuiteMember[],
  run: TestRun,
): NonNullable<PageState['latestRun']> {
  const active = runbook.status === 'ACTIVE';
  const results = run.results
    .filter((r) => suite.some((m) => m.testId === r.testId && m.revision === r.revision))
    .map((r) =>
      active ? r : { ...r, assertions: r.assertions.map((a) => ({ ...a, matched: [], negated: [] })) },
    );
  return {
    pageVersion: run.pageVersion,
    trigger: run.trigger,
    finishedAt: run.finishedAt,
    summary: summarise(results),
    results,
    warnings: run.warnings,
    evaluatorVersion: run.evaluatorVersion,
    current:
      active &&
      run.epoch === runbook.epoch &&
      run.suiteSeq === runbook.suiteSeq &&
      run.evaluatorVersion === EVALUATOR_VERSION,
  };
}
