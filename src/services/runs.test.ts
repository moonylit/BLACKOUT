import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { EXPECTED } from '../../test/golden/paymentsRunbook.expected';
import { doc, p } from '../demo/adf';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import type { TestRun } from '../domain/records';
import { approveTest, createDraft, retireTest, type AuthoringDeps } from './authoring';
import { TransientError } from './errors';
import { runPage, type RunDeps, type RunOutcome } from './runs';

const PAGE = '2002';

async function setup(tests = PAYMENTS_TESTS) {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const now = fakeClock();
  const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const ids = new Map<string, string>();
  for (const t of tests) {
    const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, {
      title: t.title,
      procedure: t.procedure,
      assertions: t.assertions,
    });
    await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
    ids.set(draft.testId, t.testId);
  }
  const deps: RunDeps = { store, pages, now };
  return { store, pages, deps, authoring, ids };
}

const ran = (outcome: RunOutcome): TestRun => {
  if (outcome.kind !== 'RAN') throw new Error(`expected a run, got ${outcome.kind}`);
  return outcome.run;
};

describe('runPage on the payments runbook', () => {
  test('follows the golden results across real version changes, with verified attribution', async () => {
    const { pages, deps, ids } = await setup();
    const authors = { v1: 'alice', v2: 'mallory', v3: 'trent', v4: 'alice' } as const;
    for (const name of ['v1', 'v2', 'v3', 'v4'] as const) {
      if (name !== 'v1') pages.publish(PAYMENTS_VERSIONS[name], authors[name]);
      const run = ran(await runPage(deps, PAGE, 'EVENT'));
      const rows = run.results
        .map((r) => [
          ids.get(r.testId),
          r.outcome,
          r.transition,
          r.assertions.map((a) => `${a.id}:${a.reason}`).join(' '),
        ])
        .sort(
          (a, b) =>
            PAYMENTS_TESTS.findIndex((t) => t.testId === a[0]) -
            PAYMENTS_TESTS.findIndex((t) => t.testId === b[0]),
        );
      expect(rows).toEqual(EXPECTED[name]);
      const byName = (testId: string) => run.results.find((r) => ids.get(r.testId) === testId);
      if (name === 'v2') {
        expect(byName('tc-drain')?.attribution).toEqual({
          status: 'VERIFIED',
          version: 2,
          authorId: 'mallory',
        });
        expect(byName('tc-drain')?.lastPassingVersion).toBe(1);
        expect(run.summary).toMatchObject({ pass: 5, fail: 2, regressions: 2 });
      }
      if (name === 'v3') {
        // Still failing keeps the episode's attribution; new regressions are attributed to v3.
        expect(byName('tc-drain')?.attribution).toEqual({
          status: 'VERIFIED',
          version: 2,
          authorId: 'mallory',
        });
        expect(byName('tc-refund')?.attribution).toEqual({
          status: 'VERIFIED',
          version: 3,
          authorId: 'trent',
        });
      }
      if (name === 'v4') expect(run.summary).toMatchObject({ pass: 7, fixed: 4 });
    }
  });

  test('a duplicate run for the same version, suite and evaluator is not repeated', async () => {
    const { store, deps } = await setup(PAYMENTS_TESTS.slice(0, 2));
    const first = ran(await runPage(deps, PAGE, 'EVENT'));
    const second = await runPage(deps, PAGE, 'RUN_NOW');
    expect(second).toEqual({ kind: 'EXISTING', run: first });
    expect(store.runs.size).toBe(1);
  });

  test('a lost create race returns the stored run', async () => {
    const { store, deps } = await setup(PAYMENTS_TESTS.slice(0, 1));
    const create = store.createRun.bind(store);
    store.createRun = async (run) => {
      await create(run);
      return false;
    };
    expect((await runPage(deps, PAGE, 'EVENT')).kind).toBe('EXISTING');
  });

  test('an older run never moves the runbook back (stale-write guard)', async () => {
    const { store, pages, deps } = await setup(PAYMENTS_TESTS.slice(0, 1));
    ran(await runPage(deps, PAGE, 'EVENT'));
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    const newer = ran(await runPage(deps, PAGE, 'EVENT'));
    const health = store.runbooks.get(PAGE)?.health;
    expect(store.runbooks.get(PAGE)?.latestRunOrder).toBe(newer.runOrder);
    const lowered = await store.advanceRunbook(PAGE, '0000000001:0000000001:00001.00000.00000', {
      health: { pass: 9, fail: 0, review: 0, total: 9 },
      title: 'stale',
      updatedAt: 'x',
    });
    expect(lowered).toBe(false);
    expect(store.runbooks.get(PAGE)?.health).toEqual(health);
  });
});

describe('attribution never blames an edit for a test or evaluator change', () => {
  test('a new test revision is NEW and stays unattributed while it keeps failing', async () => {
    const { store, pages, deps, authoring, ids } = await setup(PAYMENTS_TESTS.slice(0, 1));
    const [testId] = [...ids.keys()];
    if (!testId) throw new Error('no test');
    ran(await runPage(deps, PAGE, 'EVENT'));

    // Revise the test to something the page does not say, then approve it.
    const head = store.testCases.get(testId);
    if (!head) throw new Error('no head');
    store.testCases.set(testId, {
      ...head,
      updatedAt: 'edited',
      draft: {
        procedure: 'Pause the payment gateway.',
        assertions: [{ id: 'pause', kind: 'action', phrase: 'pause the payment gateway', aliases: [] }],
        sources: [],
        origin: 'MANUAL',
        authoredBy: 'alice',
        createdAt: 'edited',
      },
    });
    await approveTest(authoring, fakeAccess('bob'), { testId, publishToPageAudience: true });
    const afterRevision = ran(await runPage(deps, PAGE, 'TEST_CHANGE')).results[0];
    expect(afterRevision).toMatchObject({ outcome: 'FAIL', transition: 'NEW', lastPassingVersion: 1 });
    expect(afterRevision?.attribution).toBeUndefined();

    pages.publish(doc(p('Unrelated wording change.')), 'innocent-editor');
    const later = ran(await runPage(deps, PAGE, 'EVENT')).results[0];
    expect(later).toMatchObject({ outcome: 'FAIL', transition: 'STILL_FAILING' });
    expect(later?.attribution).toBeUndefined();
  });

  test('a suite change at the same page version is never attributed', async () => {
    const { deps, authoring, ids } = await setup(PAYMENTS_TESTS.slice(0, 2));
    ran(await runPage(deps, PAGE, 'EVENT'));
    const [first] = [...ids.keys()];
    if (!first) throw new Error('no test');
    await retireTest(authoring, fakeAccess('alice'), { testId: first });
    const run = ran(await runPage(deps, PAGE, 'TEST_CHANGE'));
    expect(run.results).toHaveLength(1);
    expect(run.results[0]).toMatchObject({ transition: 'STILL_PASSING' });
  });

  test('an unreadable version in between leaves the regression unverified', async () => {
    const { pages, deps } = await setup(PAYMENTS_TESTS.slice(0, 1));
    ran(await runPage(deps, PAGE, 'EVENT'));
    pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    pages.unreadable.set(2, 403);
    const result = ran(await runPage(deps, PAGE, 'EVENT')).results[0];
    expect(result).toMatchObject({ transition: 'REGRESSED' });
    expect(result?.attribution).toEqual({ status: 'UNVERIFIED', afterVersion: 1, byVersion: 3 });
  });
});

describe('page availability', () => {
  test('missing and forbidden pages change the runbook status; transient errors are retried', async () => {
    const { store, pages, deps } = await setup(PAYMENTS_TESTS.slice(0, 1));
    pages.currentStatus = 404;
    expect(await runPage(deps, PAGE, 'EVENT')).toEqual({ kind: 'UNAVAILABLE', status: 'ORPHANED' });
    pages.currentStatus = 403;
    expect(await runPage(deps, PAGE, 'EVENT')).toEqual({ kind: 'UNAVAILABLE', status: 'INACCESSIBLE' });
    expect(store.runbooks.get(PAGE)?.status).toBe('INACCESSIBLE');
    pages.currentStatus = 429;
    await expect(runPage(deps, PAGE, 'EVENT')).rejects.toBeInstanceOf(TransientError);
    expect(store.runs.size).toBe(0);
  });

  test('pages without a runbook or without approved tests are skipped', async () => {
    const store = new MemoryStore();
    const pages = new FakePages(PAGE);
    pages.publish(PAYMENTS_VERSIONS.v1);
    const now = fakeClock();
    expect(await runPage({ store, pages, now }, PAGE, 'EVENT')).toEqual({
      kind: 'SKIPPED',
      reason: 'NO_RUNBOOK',
    });
    await createDraft({ store, pages, now, newTestId: fakeIds() }, fakeAccess('alice'), PAGE, {
      title: 'Draft only',
      procedure: 'Drain the queue.',
      assertions: [{ id: 'a', kind: 'action', phrase: 'drain the queue' }],
    });
    expect(await runPage({ store, pages, now }, PAGE, 'EVENT')).toEqual({
      kind: 'SKIPPED',
      reason: 'NO_TESTS',
    });
  });
});
