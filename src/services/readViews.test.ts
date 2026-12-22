import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { DEMO_INCIDENTS } from '../demo/incidents';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import { extractCandidates } from './extraction';
import { approveTest, createDraft, retireTest, reviseTest, type AuthoringDeps } from './authoring';
import { bylineProperties, QUIET_BYLINE } from './byline';
import { ServiceError } from './errors';
import { MAX_HISTORY_VERSIONS, runHistory } from './history';
import { visibleRunbooks } from './insight';
import { previewChecks } from './preview';
import { runPage, type RunDeps } from './runs';

// The read-only views added for the report (D-033): run history, the checks preview and the
// byline status. Each requires the user to view the page and returns no page or incident text.

const PAGE = '2002';
const drainTest = PAYMENTS_TESTS[0];
if (!drainTest) throw new Error('no demo test');

async function approved() {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const now = fakeClock();
  const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const runs: RunDeps = { store, pages, now };
  const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, drainTest);
  await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  await runPage(runs, PAGE, 'EVENT');
  return { store, pages, runs, testId: draft.testId };
}

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ServiceError ? error.code : 'UNEXPECTED';
  }
};

describe('runHistory', () => {
  test('refuses users who cannot view the page', async () => {
    const { store } = await approved();
    expect(await code(runHistory(store, fakeAccess('eve', { view: false }), PAGE))).toBe('FORBIDDEN');
  });

  test('summarises each version once, oldest first, with its regressions and no page text', async () => {
    const { store, pages, runs, testId } = await approved();
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    await runPage(runs, PAGE, 'EVENT');
    await runPage(runs, PAGE, 'RUN_NOW');
    const history = await runHistory(store, fakeAccess('alice', { version: 2 }), PAGE);
    expect(history.versions.map((v) => v.pageVersion)).toEqual([1, 2]);
    expect(history.versions[0]).toMatchObject({ failing: [], regressed: [] });
    expect(history.versions[1]).toMatchObject({ failing: [testId], regressed: [testId], gaps: 0 });
    const json = JSON.stringify(history);
    expect(json).not.toContain('payment queue');
    expect(json).not.toContain('mallory');
  });

  test('keeps the latest evaluation of a repeated version', async () => {
    const { store } = await approved();
    const [run] = await store.listRecentRuns(PAGE, 1);
    if (!run) throw new Error('no run');
    const failing = run.results.map((r) => ({ ...r, outcome: 'FAIL' as const }));
    store.runs.set(`${run.runKey}-again`, {
      ...run,
      runKey: `${run.runKey}-again`,
      runOrder: `${run.runOrder}~`, // sorts after the original
      results: failing,
      summary: { ...run.summary, pass: 0, fail: failing.length },
    });
    const history = await runHistory(store, fakeAccess('alice'), PAGE);
    expect(history.versions).toHaveLength(1);
    expect(history.versions[0]?.summary.fail).toBe(1);
  });

  test(`shows at most ${String(MAX_HISTORY_VERSIONS)} versions, the most recent`, async () => {
    const { store, pages, runs } = await approved();
    for (let i = 0; i < 11; i += 1) {
      pages.publish(i % 2 === 0 ? PAYMENTS_VERSIONS.v2 : PAYMENTS_VERSIONS.v1, 'alice');
      await runPage(runs, PAGE, 'EVENT');
    }
    const history = await runHistory(store, fakeAccess('alice', { version: 12 }), PAGE);
    expect(history.versions.map((v) => v.pageVersion)).toEqual([3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  });

  test('never shows runs from an earlier document history', async () => {
    const { store } = await approved();
    const runbook = await store.getRunbook(PAGE);
    if (!runbook) throw new Error('no runbook');
    store.runbooks.set(PAGE, { ...runbook, epoch: runbook.epoch + 1 });
    expect((await runHistory(store, fakeAccess('alice'), PAGE)).versions).toEqual([]);
  });
});

describe('previewChecks', () => {
  const input = { page: PAGE, assertions: drainTest.assertions };

  test('rejects malformed input', async () => {
    const { pages } = await approved();
    expect(await code(previewChecks(pages, fakeAccess('alice'), { page: 'nope', assertions: [] }))).toBe(
      'INVALID',
    );
    expect(await code(previewChecks(pages, fakeAccess('alice'), null))).toBe('INVALID');
  });

  test('refuses users who cannot view the page', async () => {
    const { pages } = await approved();
    expect(await code(previewChecks(pages, fakeAccess('eve', { view: false }), input))).toBe('FORBIDDEN');
  });

  test('returns outcomes and reasons only, and stores nothing', async () => {
    const { store, pages } = await approved();
    const before = store.runs.size;
    const preview = await previewChecks(pages, fakeAccess('alice'), input);
    expect(preview).toMatchObject({
      pageVersion: 1,
      outcome: 'PASS',
      checks: [{ id: 'drain', outcome: 'PASS' }],
    });
    expect(JSON.stringify(preview)).not.toContain('payment queue');
    expect(store.runs.size).toBe(before);
  });
});

describe('previewChecks with the approved tests', () => {
  test('marks incident steps an approved test already checks, and only those', async () => {
    const { store, pages } = await approved();
    const demo = DEMO_INCIDENTS[0];
    if (!demo) throw new Error('no demo incident');
    const candidates = extractCandidates({
      description: demo.description,
      comments: demo.comments.map((body, i) => ({ id: String(500 + i), body })),
    });
    const assertions = candidates.map((c, i) => ({ ...c.proposal, id: `s${String(i)}` }));
    const preview = await previewChecks(pages, fakeAccess('alice'), { page: PAGE, assertions }, store);
    const marks = candidates.map((c, i) => [c.excerpt.slice(0, 40), preview?.checks[i]?.covered]);
    // The drain step has an approved test; the restart command has none; the comment's wording
    // is not on the page, so it stays offered (the walkthrough's Not this step card).
    expect(marks).toEqual([
      [expect.stringMatching(/^Drain the payment queue/), true],
      [expect.stringContaining('kubectl rollout restart'), false],
      [expect.stringMatching(/^Recovery: we drained the payment queue/), false],
    ]);
  });

  test('without the store, nothing is marked', async () => {
    const { pages } = await approved();
    const preview = await previewChecks(pages, fakeAccess('alice'), {
      page: PAGE,
      assertions: drainTest.assertions,
    });
    expect(preview?.checks[0]).not.toHaveProperty('covered');
  });
});

describe('bylineProperties', () => {
  test('keeps the static byline for users who cannot view the page', async () => {
    const { store, pages } = await approved();
    expect(await bylineProperties(store, pages, fakeAccess('eve', { view: false }), PAGE)).toEqual({});
  });

  test('shows only the quiet BLACKOUT label on a page without approved tests', async () => {
    const store = new MemoryStore();
    expect(await bylineProperties(store, new FakePages(PAGE), fakeAccess('alice'), PAGE)).toEqual(
      QUIET_BYLINE,
    );
    expect(QUIET_BYLINE).toEqual({
      title: 'BLACKOUT',
      icon: 'resource:ui;icon.svg',
      tooltip: 'Runbook regression tests',
    });
  });

  test('goes quiet again once every test of the page is retired', async () => {
    const { store, pages, testId } = await approved();
    const authoring: AuthoringDeps = {
      store,
      pages,
      now: fakeClock(Date.UTC(2026, 11, 15)),
      newTestId: fakeIds(),
    };
    await retireTest(authoring, fakeAccess('alice'), { testId });
    expect(await bylineProperties(store, pages, fakeAccess('alice'), PAGE)).toEqual(QUIET_BYLINE);
  });

  test('names the drafts waiting for approval to editors, and only to them', async () => {
    const store = new MemoryStore();
    const pages = new FakePages(PAGE);
    pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
    const authoring: AuthoringDeps = { store, pages, now: fakeClock(), newTestId: fakeIds() };
    await createDraft(authoring, fakeAccess('alice'), PAGE, drainTest);
    await createDraft(authoring, fakeAccess('alice'), PAGE, drainTest);
    expect(await bylineProperties(store, pages, fakeAccess('bob'), PAGE)).toMatchObject({
      title: '2 drafts to approve',
      icon: 'resource:ui;byline/pending.svg',
    });
    expect(await bylineProperties(store, pages, fakeAccess('eve', { edit: false }), PAGE)).toEqual(
      QUIET_BYLINE,
    );
  });

  test('counts a pending edit of an approved test as a draft to approve', async () => {
    const { store, pages, testId } = await approved();
    const authoring: AuthoringDeps = {
      store,
      pages,
      now: fakeClock(Date.UTC(2026, 11, 15)),
      newTestId: fakeIds(),
    };
    await reviseTest(authoring, fakeAccess('alice'), { ...drainTest, testId });
    const props = await bylineProperties(store, pages, fakeAccess('alice'), PAGE);
    expect(props.title).toBe('Tests 1/1');
    expect(props.tooltip).toContain('1 draft to approve');
  });

  test('keeps the results title and adds waiting drafts to the tooltip', async () => {
    const { store, pages } = await approved();
    const authoring: AuthoringDeps = {
      store,
      pages,
      now: fakeClock(Date.UTC(2026, 11, 15)),
      newTestId: () => 'tsecond01',
    };
    await createDraft(authoring, fakeAccess('alice'), PAGE, { ...drainTest, title: 'Second test' });
    const props = await bylineProperties(store, pages, fakeAccess('alice'), PAGE);
    expect(props.title).toBe('Tests 1/1');
    expect(props.tooltip).toContain('1 draft to approve');
  });

  test('still shows the results when the draft count cannot be checked', async () => {
    const { store, pages } = await approved();
    const authoring: AuthoringDeps = {
      store,
      pages,
      now: fakeClock(Date.UTC(2026, 11, 15)),
      newTestId: () => 'tsecond01',
    };
    await createDraft(authoring, fakeAccess('alice'), PAGE, { ...drainTest, title: 'Second test' });
    // Confluence's permission check fails, as it can for a moment.
    const flaky = { ...fakeAccess('alice'), canEdit: () => Promise.reject(new Error('busy')) };
    expect(await bylineProperties(store, pages, flaky, PAGE)).toMatchObject({
      title: 'Tests 1/1',
      icon: 'resource:ui;byline/pass.svg',
      tooltip: 'All approved tests pass on version 1',
    });
  });

  test('shows passing counts for the version being viewed', async () => {
    const { store, pages } = await approved();
    expect(await bylineProperties(store, pages, fakeAccess('alice'), PAGE)).toMatchObject({
      title: 'Tests 1/1',
      icon: 'resource:ui;byline/pass.svg',
    });
  });

  test('shows a regression on the current version', async () => {
    const { store, pages, runs } = await approved();
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    await runPage(runs, PAGE, 'EVENT');
    const props = await bylineProperties(store, pages, fakeAccess('alice', { version: 2 }), PAGE);
    expect(props).toMatchObject({ title: 'Tests 0/1', icon: 'resource:ui;byline/fail.svg' });
    expect(props.tooltip).toContain('1 approved test failing');
  });

  test('reports results as pending when the viewed version has not been evaluated', async () => {
    const { store, pages } = await approved();
    expect(await bylineProperties(store, pages, fakeAccess('alice', { version: 2 }), PAGE)).toMatchObject({
      title: 'Tests pending',
      tooltip: 'Results pending for version 2',
    });
  });
});

describe('visibleRunbooks', () => {
  test('says how many drafts wait on a runbook without approved tests, to editors only', async () => {
    const store = new MemoryStore();
    const pages = new FakePages(PAGE);
    pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
    const authoring: AuthoringDeps = { store, pages, now: fakeClock(), newTestId: fakeIds() };
    await createDraft(authoring, fakeAccess('alice'), PAGE, drainTest);
    expect(await visibleRunbooks(store, fakeAccess('bob'))).toEqual([
      expect.objectContaining({ pageId: PAGE, drafts: 1 }),
    ]);
    const [forViewer] = await visibleRunbooks(store, fakeAccess('vic', { edit: false }));
    expect(forViewer?.drafts).toBeUndefined();
  });
});
