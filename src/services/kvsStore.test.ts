import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { FakeKvs } from '../../test/fakes/fakeKvs';
import { FakePages, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import type { Runbook, TestRun } from '../domain/records';
import { approveTest, createDraft, pageState, retireTest, type AuthoringDeps } from './authoring';
import { kvsStore } from './kvsStore';
import { runPage, type RunDeps } from './runs';

// The production Custom Entity Store adapter, driven through the real @forge/kvs client against
// a fake KVS service with controlled interleavings, index lag and injected failures.

const PAGE = '3003';
let kvs: FakeKvs;
let uninstall: () => void;

beforeEach(() => {
  kvs = new FakeKvs();
  uninstall = kvs.install();
});
afterEach(() => {
  uninstall();
});

function deps() {
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const now = fakeClock();
  const authoring: AuthoringDeps = { store: kvsStore, pages, now, newTestId: fakeIds() };
  const run: RunDeps = { store: kvsStore, pages, now };
  return { pages, authoring, run };
}

async function addTest(authoring: AuthoringDeps, index: number, approve = true): Promise<string> {
  const t = PAYMENTS_TESTS[index];
  if (!t) throw new Error('no such test');
  const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, {
    title: t.title,
    procedure: t.procedure,
    assertions: t.assertions,
  });
  if (approve)
    await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  return draft.testId;
}

const runbook = (): Runbook => kvs.value('runbook', PAGE) as unknown as Runbook;
const ranRun = (outcome: Awaited<ReturnType<typeof runPage>>): TestRun => {
  if (outcome.kind !== 'RAN' && outcome.kind !== 'EXISTING') throw new Error(`no run: ${outcome.kind}`);
  return outcome.run;
};

describe('concurrent writes to one runbook (H3)', () => {
  test('a suite change racing a run publication keeps both', async () => {
    const { authoring, run } = deps();
    await addTest(authoring, 0);
    const second = await addTest(authoring, 1, false);
    // The approval reads the runbook; a run publishes before the approval writes it.
    let published: TestRun | undefined;
    kvs.before(
      'transaction',
      async () => {
        published = ranRun(await runPage(run, PAGE, 'EVENT'));
      },
      'runbook',
    );
    await approveTest(authoring, fakeAccess('bob'), { testId: second, publishToPageAudience: true });
    expect(published).toBeDefined();
    const state = runbook();
    expect(state.latestRunOrder).toBe(published?.runOrder);
    expect(state.suiteSeq).toBe(2);
    expect(state.health.total).toBe(2);
  });

  test('a run publication racing a suite change never lowers the suite sequence', async () => {
    const { authoring, run } = deps();
    const first = await addTest(authoring, 0);
    await addTest(authoring, 1);
    // The run reads the runbook; the suite changes before the run publishes.
    kvs.before(
      'transaction',
      async () => {
        await retireTest(authoring, fakeAccess('alice'), { testId: first });
      },
      'runbook',
    );
    await runPage(run, PAGE, 'EVENT');
    const state = runbook();
    expect(state.suiteSeq).toBe(3);
    expect(state.suiteRevision).not.toBe('');
    // Health only counts the current suite: the retired test is gone.
    expect(state.health.total).toBe(1);
  });

  test('an older status observation written late does not revert a newer run', async () => {
    const { authoring, run, pages } = deps();
    await addTest(authoring, 0);
    // Access is lost and observed, but the write lands after a newer successful run.
    pages.currentStatus = 403;
    let newer: TestRun | undefined;
    let started = false;
    const publishNewer = async (): Promise<void> => {
      if (started) return;
      started = true;
      pages.currentStatus = null;
      newer = ranRun(await runPage(run, PAGE, 'EVENT'));
    };
    // Whichever write the status change uses, the newer run lands between its read and write.
    kvs.before('transaction', publishNewer, 'runbook');
    kvs.before('entity/set', publishNewer, 'runbook');
    await runPage(run, PAGE, 'EVENT').catch(() => undefined);
    const state = runbook();
    expect(newer).toBeDefined();
    expect(state.latestRunOrder).toBe(newer?.runOrder);
    expect(state.health.total).toBe(1);
  });
});

describe('index delays (H6)', () => {
  test('a lagging test index never drops an approved test from a run', async () => {
    const { authoring, run } = deps();
    await addTest(authoring, 0);
    kvs.lagIndexes(true);
    await addTest(authoring, 1);
    const outcome = await runPage(run, PAGE, 'EVENT').catch((e: unknown) => e);
    if (outcome instanceof Error) return; // retrying is acceptable; silently omitting is not
    expect(ranRun(outcome as Awaited<ReturnType<typeof runPage>>).results).toHaveLength(2);
  });

  test('the page view shows approved tests the index has not caught up with', async () => {
    const { authoring } = deps();
    await addTest(authoring, 0);
    kvs.lagIndexes(true);
    await addTest(authoring, 1);
    const state = await pageState(authoring, fakeAccess('vic', { edit: false }), PAGE);
    expect(state.tests).toHaveLength(2);
  });
});

describe('partial failures converge on retry (H4)', () => {
  test('an approval whose response was lost succeeds on retry, once', async () => {
    const { authoring } = deps();
    const testId = await addTest(authoring, 0, false);
    kvs.fail('transaction', { afterApply: true }, 'test_revision');
    await expect(
      approveTest(authoring, fakeAccess('bob'), { testId, publishToPageAudience: true }),
    ).rejects.toThrow();
    const retried = await approveTest(authoring, fakeAccess('bob'), { testId, publishToPageAudience: true });
    expect(retried.revision).toBe(1);
    expect(kvs.count('test_revision')).toBe(1);
    expect(runbook().suiteSeq).toBe(1);
  });

  test('a run stored without its publication is published by the retry', async () => {
    const { authoring, run } = deps();
    await addTest(authoring, 0);
    kvs.fail('transaction', {}, 'runbook');
    await expect(runPage(run, PAGE, 'EVENT')).rejects.toThrow();
    expect(kvs.count('test_run')).toBe(1);
    const retried = ranRun(await runPage(run, PAGE, 'EVENT'));
    expect(runbook().latestRunOrder).toBe(retried.runOrder);
    expect(runbook().health).toMatchObject({ pass: retried.summary.pass, total: 1 });
  });
});

describe('pagination (M5)', () => {
  test('pages with more tests than one query page are read completely', async () => {
    const { authoring } = deps();
    await addTest(authoring, 0, false);
    const base = kvs.value('test_case', 't000001');
    if (!base) throw new Error('no test');
    for (let i = 2; i <= 150; i += 1) {
      const testId = `t${String(i).padStart(6, '0')}`;
      kvs.put('test_case', testId, {
        ...base,
        testId,
        createdAt: `2026-12-14T00:00:${String(i).padStart(3, '0')}Z`,
      });
    }
    expect(await kvsStore.listTestCases(PAGE)).toHaveLength(150);
  });
});

describe('reconciliation position (key index and plain storage)', () => {
  test('lists runbooks after a page ID in key order and keeps the sweep position', async () => {
    for (const pageId of ['3', '1', '2', '4']) {
      const record: Runbook = {
        pageId,
        spaceId: '100',
        title: 'Runbook',
        suiteRevision: 'r0',
        suiteSeq: 0,
        latestRunOrder: '0',
        health: { pass: 0, fail: 0, review: 0, total: 0 },
        status: 'ACTIVE',
        createdAt: '2026-12-14T00:00:00.000Z',
        updatedAt: '2026-12-14T00:00:00.000Z',
        epoch: 0,
      };
      kvs.put('runbook', pageId, record);
    }
    expect((await kvsStore.listRunbooksAfter('2')).runbooks.map((r) => r.pageId)).toEqual(['3', '4']);
    expect((await kvsStore.listRunbooksAfter(undefined)).runbooks.map((r) => r.pageId)).toEqual([
      '1',
      '2',
      '3',
      '4',
    ]);

    expect(await kvsStore.getReconcilePosition()).toBeUndefined();
    await kvsStore.setReconcilePosition('3');
    expect(await kvsStore.getReconcilePosition()).toBe('3');
    await kvsStore.setReconcilePosition(undefined);
    expect(await kvsStore.getReconcilePosition()).toBeUndefined();
  });
});

describe('remediation records', () => {
  test('one claim per episode, conditional replacement, and listing by page', async () => {
    const claim = {
      dedupeKey: 'a'.repeat(64),
      pageId: PAGE,
      testId: 't000001',
      status: 'CLAIMED' as const,
      projectKey: 'OPS',
      pageVersion: 2,
      lastPassingVersion: 1,
      claimedAt: '2026-12-14T10:00:00.000Z',
      updatedAt: '2026-12-14T10:00:00.000Z',
    };
    expect(await kvsStore.createRemediation(claim)).toBe(true);
    expect(await kvsStore.createRemediation({ ...claim, projectKey: 'OTHER' })).toBe(false);
    const open = {
      ...claim,
      status: 'OPEN' as const,
      issueId: '20001',
      issueKey: 'OPS-1',
      updatedAt: '2026-12-14T10:00:01.000Z',
    };
    expect(await kvsStore.replaceRemediation(open, claim.updatedAt)).toBe(true);
    expect(await kvsStore.replaceRemediation({ ...open, status: 'FAILED' }, claim.updatedAt)).toBe(false);
    expect(await kvsStore.getRemediation(claim.dedupeKey)).toEqual(open);
    kvs.syncIndexes();
    expect(await kvsStore.listRemediations(PAGE)).toEqual([open]);
    expect(await kvsStore.listRemediations('9999')).toEqual([]);
  });
});
