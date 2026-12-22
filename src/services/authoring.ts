import type { IncidentLink } from '../domain/incidents';
import {
  ApproveTestInputSchema,
  CreateTestInputSchema,
  MAX_OPEN_TESTS_PER_PAGE,
  MAX_SUITE_TESTS,
  NO_RUN_ORDER,
  ReviseTestInputSchema,
  TestIdInputSchema,
  type Draft,
  type PageState,
  type ResultView,
  type Runbook,
  type StoredRevision,
  type SuiteMember,
  type TestCase,
  type TestFields,
  type TestRun,
  type TestView,
} from '../domain/records';
import type { SourceRef, TestResult } from '../domain/schemas';
import { EVALUATOR_VERSION } from '../engine/version';
import type { PageAccess, PageReader } from './confluence';
import { verifiedDocument } from './contentIdentity';
import { evaluateTest } from '../engine/evaluate';
import { boundRun } from './runSize';
import { isTransientStatus, ServiceError, TransientError } from './errors';
import { CONFLICT_STATUS, EMPTY_HEALTH, nextStamp, withSuite } from './runbookState';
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
 * Commits a test change together with the runbook's new suite: one transaction, retried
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

/**
 * Makes sure an approved test is in the suite, for an approval repeated after a lost response.
 * The suite change commits only if the test is unchanged since it was read, so a retirement in
 * between cannot be undone by the retry.
 */
async function ensureMember(deps: AuthoringDeps, testCase: TestCase): Promise<void> {
  const member = { testId: testCase.testId, revision: testCase.revision };
  const has = (suite: readonly SuiteMember[]): boolean =>
    suite.some((m) => m.testId === member.testId && m.revision === member.revision);
  const runbook = await deps.store.getRunbook(testCase.pageId);
  if (runbook && has(await suiteMembers(deps.store, runbook))) return;
  await commitWithSuite(deps, testCase, testCase, (suite) => (has(suite) ? null : upsert(suite, member)));
}

export async function createDraft(
  deps: AuthoringDeps,
  access: PageAccess,
  pageId: string,
  input: unknown,
): Promise<TestCase> {
  const parsed = CreateTestInputSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError('INVALID', 'The test is not valid. Check every field.');
  return saveDraft(deps, access, pageId, parsed.data, { sources: [], origin: 'MANUAL' });
}

/** Where a draft came from. Incident-derived drafts carry their sources and links (D-019). */
export interface DraftOrigin {
  readonly sources: readonly SourceRef[];
  readonly origin: Draft['origin'];
  readonly links?: readonly Omit<IncidentLink, 'testId' | 'pageId' | 'createdAt'>[];
}

/** Stores a validated draft on a page the user can edit. Shared by every way of authoring a test. */
export async function saveDraft(
  deps: AuthoringDeps,
  access: PageAccess,
  pageId: string,
  fields: TestFields,
  from: DraftOrigin,
): Promise<TestCase> {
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
    title: fields.title,
    severity: fields.severity,
    status: 'DRAFT',
    revision: 0,
    draft: {
      procedure: fields.procedure,
      assertions: fields.assertions,
      sources: [...from.sources],
      origin: from.origin,
      authoredBy: access.accountId,
      createdAt: now,
    },
    createdBy: access.accountId,
    createdAt: now,
    updatedAt: now,
  };
  const links = (from.links ?? []).map((l) => ({ ...l, testId: testCase.testId, pageId, createdAt: now }));
  if (!(await deps.store.createTestCase(testCase, links))) throw new ServiceError('CONFLICT', 'Try again.');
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

/**
 * True when the user may see a draft's incident-derived content: every source incident must be
 * browsable and every source comment readable as this user (a restricted comment is hidden even
 * from someone who can browse the issue). A failed check fails closed (D-019).
 */
export async function canSeeSources(access: PageAccess, draft: Draft): Promise<boolean> {
  if (draft.sources.length === 0) return true;
  if (!(await access.canBrowseIssues([...new Set(draft.sources.map((s) => s.issueId))]))) return false;
  const comments = draft.sources.flatMap((s) =>
    s.commentId ? [{ issueId: s.issueId, commentId: s.commentId }] : [],
  );
  return comments.length === 0 || access.canReadComments(comments);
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
    // Incident-derived content needs source-level access and its own confirmation (D-019).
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

/**
 * Edits a test (D-039). A draft gets its new content in place. An approved test gets a draft of its
 * next revision; the approved revision keeps running until an editor approves the edit through the
 * usual approval, and its title and severity stay as approved, since they were published with it.
 * The source incidents stay attached, so approving the edit checks access to them again.
 */
export async function reviseTest(
  deps: AuthoringDeps,
  access: PageAccess,
  input: unknown,
): Promise<{ pageId: string; testId: string }> {
  const parsed = ReviseTestInputSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError('INVALID', 'The test is not valid. Check every field.');
  const { testId, title, severity, procedure, assertions } = parsed.data;
  const testCase = await loadTest(deps, testId);
  await requireEdit(access, testCase.pageId);
  const now = deps.now();
  let next: TestCase;
  if (testCase.status === 'DRAFT' && testCase.draft) {
    next = {
      ...testCase,
      title,
      severity,
      draft: { ...testCase.draft, procedure, assertions, createdAt: now },
      updatedAt: nextStamp(testCase.updatedAt, now),
    };
  } else if (testCase.status === 'APPROVED') {
    const approved = await deps.store.getRevision(testId, testCase.revision);
    if (!approved) throw new TransientError(CONFLICT_STATUS);
    next = {
      ...testCase,
      draft: {
        procedure,
        assertions,
        sources: [...approved.sources],
        origin: 'MANUAL',
        authoredBy: access.accountId,
        createdAt: now,
      },
      updatedAt: nextStamp(testCase.updatedAt, now),
    };
  } else {
    throw new ServiceError('CONFLICT', 'This test was retired, so it cannot be edited.');
  }
  if (!(await deps.store.replaceTestCase(next, testCase.updatedAt))) {
    throw new ServiceError('CONFLICT', 'This test changed at the same time. Reload and try again.');
  }
  return { pageId: testCase.pageId, testId };
}

/** Drops an approved test's pending edit; the approved revision is untouched. */
export async function discardEdit(
  deps: AuthoringDeps,
  access: PageAccess,
  input: unknown,
): Promise<{ pageId: string }> {
  const parsed = TestIdInputSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError('INVALID', 'Unknown test.');
  const testCase = await loadTest(deps, parsed.data.testId);
  await requireEdit(access, testCase.pageId);
  if (testCase.status !== 'APPROVED' || !testCase.draft) return { pageId: testCase.pageId };
  const next = withoutDraft({ ...testCase, updatedAt: nextStamp(testCase.updatedAt, deps.now()) });
  if (!(await deps.store.replaceTestCase(next, testCase.updatedAt))) {
    throw new ServiceError('CONFLICT', 'This test changed at the same time. Reload and try again.');
  }
  return { pageId: testCase.pageId };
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

/**
 * Everything the page view shows. Approved tests are exactly the members of the authoritative
 * suite, at their member revision; other tests appear only as drafts to users allowed to see
 * them (D-019).
 */
export async function pageState(deps: AuthoringDeps, access: PageAccess, pageId: string): Promise<PageState> {
  const viewed = await access.viewedVersion(pageId);
  if (viewed === undefined) throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  const [runbook, listed, canEdit] = await Promise.all([
    deps.store.getRunbook(pageId),
    deps.store.listTestCases(pageId),
    access.canEdit(pageId),
  ]);
  const suite = runbook ? await suiteMembers(deps.store, runbook) : [];
  // The index may lag: suite members it does not show yet are read directly.
  const missing = suite.filter((m) => !listed.some((t) => t.testId === m.testId));
  const direct = await Promise.all(missing.map((m) => deps.store.getTestCase(m.testId)));
  const heads = [...listed, ...direct.filter((t): t is TestCase => t !== undefined)];
  const tests: TestView[] = [];
  const revisions = new Map<string, StoredRevision>();
  for (const head of heads.sort((a, b) => a.createdAt.localeCompare(b.createdAt))) {
    const member = suite.find((m) => m.testId === head.testId);
    const approved = member ? await deps.store.getRevision(member.testId, member.revision) : undefined;
    if (approved) revisions.set(head.testId, approved);
    const showDraft =
      head.status !== 'RETIRED' &&
      canEdit &&
      head.draft !== undefined &&
      (await canSeeSources(access, head.draft));
    // A test outside the suite is visible only as a draft (its title may come from incidents).
    if (!approved && !showDraft) continue;
    const sources = await browsableKeys(access, [
      ...(approved?.sources ?? []),
      ...(showDraft && head.draft ? head.draft.sources : []),
    ]);
    tests.push({
      testId: head.testId,
      title: head.title,
      severity: head.severity,
      status: approved ? 'APPROVED' : 'DRAFT',
      revision: approved ? approved.revision : 0,
      ...(approved
        ? {
            procedure: approved.procedure,
            assertions: approved.assertions,
            approvedAt: approved.approvedAt ?? approved.createdAt,
          }
        : {}),
      ...(sources.length > 0 ? { sources } : {}),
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
  // A run from another epoch is about a document history that no longer exists: never shown.
  const shown = runbook && latestRun && latestRun.epoch === runbook.epoch ? latestRun : undefined;
  // The same version number is not the same content (a deleted version's number is reused).
  const doc =
    runbook?.status === 'ACTIVE' && shown !== undefined && shown.pageVersion === viewed
      ? await verifiedDocument(deps.pages, shown)
      : undefined;
  // Render evidence from the authorized, content-matched page. Never cache it again.
  const display =
    shown && doc
      ? boundRun({
          ...shown,
          results: shown.results.map((result) => {
            const revision = revisions.get(result.testId);
            if (revision?.revision !== result.revision) return result;
            const fresh = evaluateTest(doc, revision);
            return { ...result, assertions: [...fresh.assertions], explanation: fresh.explanation };
          }),
        })
      : shown;
  return {
    pageId,
    canEdit,
    ...(runbook
      ? {
          runbook: {
            status: runbook.status,
            health: runbook.health,
            title: (await access.viewedTitle?.(pageId)) ?? runbook.title,
          },
        }
      : {}),
    ...(runbook && display ? { latestRun: latestRunView(runbook, suite, display, !!doc) } : {}),
    tests,
    evaluatorVersion: EVALUATOR_VERSION,
  };
}

/**
 * Source incident keys the user can browse, for traceability. Keys of incidents the user cannot
 * see are left out; a failed check leaves the key out rather than failing the page view.
 */
async function browsableKeys(access: PageAccess, sources: readonly SourceRef[]): Promise<string[]> {
  const keys: string[] = [];
  for (const source of sources) {
    if (keys.includes(source.issueKey)) continue;
    const visible = await access.canBrowseIssues([source.issueId]).catch(() => false);
    if (visible) keys.push(source.issueKey);
  }
  return keys;
}

/** A result without anything quoted or derived from page content, and without the editor. */
function withoutEvidence(result: TestResult): ResultView {
  const summary = result.explanation.split('. ')[0] ?? '';
  return {
    ...withoutEditor(result),
    explanation: summary.endsWith('.') ? summary : `${summary}.`,
    assertions: result.assertions.map((a) => {
      const copy = { ...a, matched: [], negated: [] };
      delete copy.detail;
      return copy;
    }),
  };
}

function withoutEditor(result: TestResult): ResultView {
  const { attribution, ...rest } = result;
  if (!attribution) return rest;
  return {
    ...rest,
    attribution:
      attribution.status === 'VERIFIED' ? { status: 'VERIFIED', version: attribution.version } : attribution,
  };
}

/**
 * The published run as the page view shows it: results of retired or replaced tests are
 * left out, and evidence is shown only when the run evaluated the content the user is viewing now
 * (`verified`: same version and same content). The editor is never shown.
 */
function latestRunView(
  runbook: Runbook,
  suite: readonly SuiteMember[],
  run: TestRun,
  verified: boolean,
): NonNullable<PageState['latestRun']> {
  const inSuite = run.results.filter((r) =>
    suite.some((m) => m.testId === r.testId && m.revision === r.revision),
  );
  return {
    pageVersion: run.pageVersion,
    trigger: run.trigger,
    finishedAt: run.finishedAt,
    summary: summarise(inSuite),
    results: inSuite.map(verified ? withoutEditor : withoutEvidence),
    warnings: run.warnings,
    evaluatorVersion: run.evaluatorVersion,
    current: verified && run.suiteSeq === runbook.suiteSeq && run.evaluatorVersion === EVALUATOR_VERSION,
  };
}
