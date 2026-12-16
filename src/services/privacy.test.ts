import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { FakeKvs } from '../../test/fakes/fakeKvs';
import { fakeAccess, fakeClock, fakeIds, FakePages } from '../../test/fakes/memoryStore';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import { approveTest, createDraft, pageState, retireTest } from './authoring';
import { createHash } from 'node:crypto';
import { redactHistory } from './redactHistory';
import { runPage } from './runs';
import { kvsStore } from './kvsStore';
import { revisionKey } from './store';
import { cleanHistory, retryDelay, privacySweep, type ReportAccount, WEEK } from './privacy';

const pageId = '1234';
const author = '5be24ba3f91c106033269289';
const editor = '5be24ad8b1653240376955d2';
const start = Date.parse('2026-12-15T12:00:00Z');
let db: FakeKvs;
let uninstall: () => void;
beforeEach(() => {
  db = new FakeKvs();
  uninstall = db.install();
});
afterEach(() => {
  uninstall();
});
const reportNone: (accounts: ReportAccount[]) => Promise<[]> = () => Promise.resolve([]);
const sweep = (report: (accounts: ReportAccount[]) => Promise<unknown>, time = start, budget = 60) =>
  privacySweep(report, () => time, budget);
async function setup() {
  const pages = new FakePages(pageId);
  pages.publish(PAYMENTS_VERSIONS.v1, editor);
  const deps = { store: kvsStore, pages, now: fakeClock(), newTestId: fakeIds() };
  const t = PAYMENTS_TESTS[0];
  if (!t) throw Error('test');
  const head = await createDraft(deps, fakeAccess(author), pageId, {
    title: t.title,
    procedure: t.procedure,
    assertions: t.assertions,
  });
  const testId = head.testId;
  await approveTest(deps, fakeAccess(editor), { testId, publishToPageAudience: true });
  const key = revisionKey(testId, 1);
  return { testId, key, deps, head };
}
const installation = '74b83819-b69b-47e8-862d-0fd280195947';
function request(testId: string, field: string, revision = 1) {
  return {
    installation,
    pageId,
    testId,
    revision,
    expires: start + 60000,
    digest: createHash('sha256')
      .update(installation + ':' + field)
      .digest('hex'),
    start: field.indexOf('payment'),
    end: field.indexOf('payment') + 7,
  };
}
test('redaction rejects live requirements, mismatched installation, stale input and expiry', async () => {
  const { testId, deps } = await setup();
  const original = await kvsStore.getRevision(testId, 1);
  if (!original) throw Error('missing');
  const op = request(testId, original.procedure);
  expect(await redactHistory(op, installation, start)).toBe('blocked');
  await retireTest(deps, fakeAccess(editor), { testId });
  expect(await redactHistory(op, 'another', start)).toBe('skip');
  expect(await redactHistory(op, installation, op.expires)).toBe('skip');
  expect(await redactHistory({ ...op, pageId: '5678' }, installation, start)).toBe('blocked');
  expect(await redactHistory({ ...op, digest: '0'.repeat(64) }, installation, start)).toBe('no match');
  expect(await kvsStore.getRevision(testId, 1)).toEqual(original);
});
test('retired text is selectively erased without changing outcome history or attribution', async () => {
  const { testId, deps, head } = await setup();
  await runPage(deps, pageId, 'RUN_NOW');
  await retireTest(deps, fakeAccess(editor), { testId });
  const runs = await kvsStore.listRecentRuns(pageId, 10);
  expect(runs.length).toBeGreaterThan(0);
  const revision = await kvsStore.getRevision(testId, 1);
  if (!revision) throw Error('missing');
  const op = request(testId, revision.procedure);
  expect(await redactHistory(op, installation, start)).toBe('changed');
  expect(await redactHistory(op, installation, start)).toBe('no match');
  expect(await kvsStore.getRevision(testId, 1)).toEqual({
    ...revision,
    procedure: 'Drain the REDACTED queue before recovery.',
  });
  expect(await redactHistory(request(testId, 'drain the payment queue'), installation, start)).toBe(
    'changed',
  );
  expect((await kvsStore.getRevision(testId, 1))?.assertions[0]).toMatchObject({
    phrase: 'drain the REDACTED queue',
    aliases: ['flush the payment queue'],
  });
  expect(await redactHistory(request(testId, head.title, 0), installation, start)).toBe('changed');
  expect(await kvsStore.replaceTestCase(head, head.updatedAt)).toBe(false);
  await sweep(reportNone, start + WEEK);
  expect((await kvsStore.getRevision(testId, 1))?.procedure).toBe(
    'Drain the REDACTED queue before recovery.',
  );
  expect((await kvsStore.getRevision(testId, 1))?.assertions[0]).toMatchObject({
    phrase: 'drain the REDACTED queue',
  });
  expect((await kvsStore.getTestCase(testId))?.title).toBe('Drain the REDACTED queue');
  expect(await kvsStore.listRecentRuns(pageId, 10)).toEqual(runs);
});
test('reports only IDs and oldest retained times, once per default cycle', async () => {
  const { head, key } = await setup();
  const report = vi.fn(reportNone);
  await sweep(report);
  const rows = report.mock.calls.flatMap(([accounts]) => accounts);
  expect(rows).toEqual(
    expect.arrayContaining([
      { accountId: author, updatedAt: head.createdAt },
      { accountId: editor, updatedAt: db.value('test_revision', key)?.approvedAt },
    ]),
  );
  expect(rows).toHaveLength(2);
  await sweep(report, start + WEEK - 1);
  expect(report.mock.calls.flatMap(([accounts]) => accounts)).toHaveLength(2);
  await sweep(report, start + WEEK);
  expect(report.mock.calls.flatMap(([accounts]) => accounts)).toHaveLength(4);
});
test('closure and update unlink actors without destroying the approved procedure', async () => {
  const { key, testId } = await setup();
  const stored = db.value('test_revision', key);
  if (!stored) throw Error('missing');
  db.put('test_revision', key, {
    ...stored,
    authoredBy: author,
    sources: [
      {
        issueId: '9',
        issueKey: 'PAY-9',
        commentId: '8',
        field: 'comment',
        excerpt: 'old name',
        excerptHash: 'old hash',
      },
    ],
  });
  await sweep(async (accounts) =>
    Promise.resolve(
      accounts.map(({ accountId }) => ({ accountId, status: accountId === author ? 'closed' : 'updated' })),
    ),
  );
  expect(db.value('test_case', testId)?.createdBy).toBeUndefined();
  expect(db.value('test_revision', key)).toMatchObject({
    procedure: stored.procedure,
    approvedAt: stored.approvedAt,
    sources: [{ commentId: '8', issueId: '9' }],
  });
  expect(JSON.stringify(db.value('test_revision', key))).not.toMatch(
    /old name|old hash|approvedBy|authoredBy/,
  );
  const report = vi.fn(reportNone);
  await sweep(report, start + WEEK);
  expect(report).not.toHaveBeenCalled();
});
test('raw page evidence never enters new runs, but is rebuilt only on a verified page', async () => {
  const { deps } = await setup();
  const result = await runPage(deps, pageId, 'EVENT');
  if (result.kind !== 'RAN') throw Error('expected run');
  const raw = db.value('test_run', result.run.runKey);
  expect(JSON.stringify(raw)).not.toMatch(/snippet|pageVersionAuthor|authorId/);
  const state = await pageState(deps, fakeAccess(editor), pageId);
  expect(JSON.stringify(state.latestRun)).toContain('snippet');
});
const hour = 3600000;
test('honors exposed Retry-After, resumes the failed page and treats omitted users as unchanged', async () => {
  await setup();
  const report = vi
    .fn(reportNone)
    .mockRejectedValueOnce({ status: 429, headers: new Headers({ 'Retry-After': '10800' }) });
  await sweep(report);
  expect(report).toHaveBeenCalledTimes(1);
  await sweep(report, start + 2 * hour);
  expect(report).toHaveBeenCalledTimes(1);
  await sweep(report, start + 3 * hour);
  expect(report.mock.calls[1]).toEqual(report.mock.calls[0]);
  expect(report.mock.calls.flatMap(([batch]) => batch).map((a) => a.accountId)).toEqual([
    author,
    author,
    editor,
  ]);
  expect(retryDelay(new Error('offline'), 100)).toBe(24 * hour);
});

test('does not erase an unrequested account or accept an invalid status', async () => {
  const { key, testId } = await setup();
  const report = vi
    .fn()
    .mockResolvedValueOnce([{ accountId: editor, status: 'closed' }])
    .mockResolvedValueOnce([{ accountId: author, status: 'active' }])
    .mockResolvedValue([]);
  await sweep(report);
  await sweep(report, start + hour);
  expect(report).toHaveBeenCalledTimes(2);
  await sweep(report, start + 3 * hour);
  expect(db.value('test_case', testId)?.createdBy).toBe(author);
  expect(db.value('test_revision', key)?.approvedBy).toBe(editor);
});

test('an interrupted receipt is replayed without asking again about a closed account', async () => {
  const { testId } = await setup();
  const report = vi.fn((accounts: ReportAccount[]) => {
    if (accounts.some((a) => a.accountId === author)) {
      db.fail('set', { afterApply: true });
      return Promise.resolve([{ accountId: author, status: 'closed' }]);
    }
    return Promise.resolve([]);
  });
  await expect(sweep(report)).rejects.toThrow();
  await sweep(report, start + hour);
  expect(report.mock.calls.flatMap(([batch]) => batch).filter((a) => a.accountId === author)).toHaveLength(1);
  expect(db.value('test_case', testId)?.createdBy).toBeUndefined();
});
test('resumes by key across short wakes and reports the oldest reference across pages and tables', async () => {
  const { head, key } = await setup();
  const revision = db.value('test_revision', key);
  if (!revision) throw Error('missing');
  const oldest = '2024-01-01T00:00:00.000Z';
  db.put('test_revision', key, { ...revision, approvedBy: author, approvedAt: oldest });
  for (let i = 0; i < 94; i++) {
    const id = 'tactor' + String(i).padStart(3, '0');
    db.put('test_case', id, { ...head, testId: id, createdBy: 'synthetic-' + String(i) });
  }
  db.put('test_case', 'tunknown', { ...head, testId: 'tunknown', createdBy: 'unknown' });
  const report = vi.fn(reportNone);
  for (let pass = 0; pass < 30; pass++) await sweep(report, start, 1);
  const rows = report.mock.calls.flatMap(([batch]) => batch);
  expect(rows).toHaveLength(95);
  expect(new Set(rows.map((a) => a.accountId)).size).toBe(95);
  expect(rows.find((a) => a.accountId === author)?.updatedAt).toBe(oldest);
  expect(rows.some((a) => a.accountId === 'unknown')).toBe(false);
  expect(report.mock.calls.every(([batch]) => batch.length <= 90)).toBe(true);
});
test('closed IDs stay suppressed, updated users can supply new actions after invalidation', async () => {
  const { head } = await setup();
  await sweep(async (accounts) =>
    Promise.resolve(
      accounts.map(({ accountId }) => ({ accountId, status: accountId === editor ? 'updated' : 'closed' })),
    ),
  );
  const later = new Date(start + hour).toISOString();
  for (const [id, creator, stamp] of [
    ['tclosed', author, later],
    ['toldactor', editor, head.createdAt],
    ['tnewactor', editor, later],
  ] as const)
    await kvsStore.createTestCase({ ...head, testId: id, createdBy: creator, createdAt: stamp });
  expect(db.value('test_case', 'tclosed')?.createdBy).toBeUndefined();
  expect(db.value('test_case', 'toldactor')?.createdBy).toBeUndefined();
  expect(db.value('test_case', 'tnewactor')?.createdBy).toBe(editor);
  const report = vi.fn(reportNone);
  await sweep(report, start + WEEK);
  expect(report.mock.calls.flatMap(([batch]) => batch)).toEqual([{ accountId: editor, updatedAt: later }]);
});
test('active claim ownership is reported, completed claims shed identity and preserve issue linkage', async () => {
  const claim = {
    dedupeKey: 'a'.repeat(64),
    pageId,
    testId: 'tclaim01',
    status: 'CLAIMED' as const,
    projectKey: 'PAY',
    pageVersion: 2,
    lastPassingVersion: 1,
    claimedAt: '2025-01-01T00:00:00.000Z',
    claimedBy: author,
    updatedAt: '2025-01-01T00:00:00.000Z',
  };
  await kvsStore.createRemediation(claim);
  const finished = {
    ...claim,
    dedupeKey: 'b'.repeat(64),
    status: 'DONE',
    issueKey: 'PAY-9',
    issueId: '10',
    claimedBy: editor,
  };
  db.put('remediation', finished.dedupeKey, finished);
  const report = vi.fn(async (accounts: ReportAccount[]) =>
    Promise.resolve(accounts.map(({ accountId }) => ({ accountId, status: 'closed' }))),
  );
  await sweep(report);
  expect(report.mock.calls.flatMap(([batch]) => batch)).toEqual([
    { accountId: author, updatedAt: claim.claimedAt },
  ]);
  expect(db.value('remediation', claim.dedupeKey)?.claimedBy).toBeUndefined();
  expect(db.value('remediation', finished.dedupeKey)?.claimedBy).toBeUndefined();
  expect(db.value('remediation', finished.dedupeKey)?.issueKey).toBe('PAY-9');
});

test('migrates editor IDs, copied snippets and details even on non-current historical runs', async () => {
  const { deps } = await setup();
  const result = await runPage(deps, pageId, 'EVENT');
  if (result.kind !== 'RAN') throw Error('expected run');
  const run = {
    ...result.run,
    runKey: 'historical',
    pageVersionAuthor: author,
    results: result.run.results.map((r) => ({
      ...r,
      explanation: 'old quote',
      attribution: { status: 'VERIFIED', version: 1, authorId: author },
      assertions: r.assertions.map((a) => ({ ...a, detail: 'old quote' })),
    })),
  };
  db.put('test_run', run.runKey, run);
  const book = db.value('runbook', pageId);
  if (!book) throw Error('missing');
  db.put('runbook', pageId, { ...book, title: 'old name' });
  await cleanHistory(() => start, 1);
  await cleanHistory(() => start, 10);
  const saved = await kvsStore.getRun(run.runKey);
  expect(saved?.results[0]?.attribution).toMatchObject({ status: 'VERIFIED', version: 1 });
  expect(saved?.summary).toEqual(run.summary);
  expect(JSON.stringify(saved)).not.toMatch(/old quote|snippet|pageVersionAuthor|5be24ba3f91c106033269289/);
  expect((await kvsStore.getRunbook(pageId))?.title).toBe('Page ' + pageId);
  await runPage(deps, pageId, 'RECONCILE');
  expect((await kvsStore.getRunbook(pageId))?.title).toBe('Page ' + pageId);
});
test('draft scrubbing preserves comment access checks and cannot restore stale identities from the index', async () => {
  const { head, deps } = await setup();
  const testId = 'tprivate';
  const draft = head.draft;
  if (!draft) throw Error('missing draft');
  const source = {
    issueId: '9',
    issueKey: 'PAY-9',
    commentId: '8',
    field: 'comment' as const,
    excerpt: 'old name',
    excerptHash: 'old hash',
  };
  db.put('test_case', testId, { ...head, testId, draft: { ...draft, sources: [source] } });
  db.lagIndexes(true);
  await sweep(async (accounts) =>
    Promise.resolve(accounts.map(({ accountId }) => ({ accountId, status: 'closed' }))),
  );
  const stored = await kvsStore.getTestCase(testId);
  expect(stored?.draft?.sources).toEqual([
    { issueId: '9', issueKey: 'PAY-9', commentId: '8', field: 'comment' },
  ]);
  expect(JSON.stringify(stored)).not.toContain(author);
  const access = {
    ...fakeAccess(editor, { incidents: ['9'] }),
    canReadComments: () => Promise.resolve(false),
  };
  expect((await pageState(deps, access, pageId)).tests.some((t) => t.testId === testId)).toBe(false);
  await expect(
    approveTest(deps, access, { testId, publishToPageAudience: true, publishIncidentContent: true }),
  ).rejects.toMatchObject({ code: 'FORBIDDEN' });
});

test('a rate limit on another batch does not hold an acknowledged erasure hostage', async () => {
  const { testId, key } = await setup();
  const report = vi
    .fn()
    .mockResolvedValueOnce([{ accountId: author, status: 'closed' }])
    .mockRejectedValueOnce({ status: 429, headers: new Headers({ 'Retry-After': '14400' }) })
    .mockResolvedValue([]);
  await sweep(report);
  await sweep(report, start + hour);
  expect(db.value('test_case', testId)?.createdBy).toBeUndefined();
  expect(db.value('test_revision', key)?.approvedBy).toBe(editor);
  expect(report).toHaveBeenCalledTimes(2);
  await sweep(report, start + 4 * hour);
  expect(report).toHaveBeenCalledTimes(3);
});

test('a persistently rejected batch cannot prevent other accounts from reporting', async () => {
  const { head } = await setup();
  const report = vi
    .fn()
    .mockRejectedValueOnce(Error('offline'))
    .mockRejectedValueOnce(Error('offline'))
    .mockRejectedValueOnce(Error('offline'))
    .mockResolvedValue([]);
  for (const hours of [0, 1, 3, 7]) await sweep(report, start + hours * hour);
  expect(report).toHaveBeenCalledTimes(4);
  expect(report).toHaveBeenNthCalledWith(4, [expect.objectContaining({ accountId: editor })]);
  await sweep(report, start + 32 * hour);
  expect(report).toHaveBeenLastCalledWith([{ accountId: author, updatedAt: head.createdAt }]);
});

test('a stale index cannot roll back a concurrent retirement while scrubbing a legacy draft', async () => {
  const { head } = await setup();
  const id = 'tlegacy';
  const draft = head.draft;
  if (!draft) throw Error('missing draft');
  db.put('test_case', id, { ...head, testId: id });
  db.lagIndexes(true);
  db.before(
    'transaction',
    () => {
      const updatedAt = new Date(start + 1).toISOString();
      db.put('test_case', id, { ...head, testId: id, status: 'RETIRED', draft: undefined, updatedAt });
      return Promise.resolve();
    },
    'test_case',
  );
  await expect(sweep(reportNone)).rejects.toThrow('Concurrent test change');
  await sweep(reportNone, start + hour);
  expect(db.value('test_case', id)?.status).toBe('RETIRED');
  expect(db.value('test_case', id)?.draft).toBeUndefined();
});
