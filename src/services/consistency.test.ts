import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { doc, li, ol, p, panel } from '../demo/adf';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import type { Runbook, TestRun } from '../domain/records';
import { normalise } from '../engine/adf';
import { approveTest, createDraft, pageState, retireTest, type AuthoringDeps } from './authoring';
import { ServiceError, TransientError } from './errors';
import { MAX_RECONCILED_RUNBOOKS, reconcileJobs } from './reconcile';
import { runPage, type RunDeps, type RunOutcome } from './runs';
import { EVIDENCE_TRIMMED, MAX_RUN_BYTES } from './runSize';

// Suite identity, partial failures, attribution continuity, version identity and storage bounds
// at the service level (in-memory store with the adapter's conditional semantics).

const PAGE = '4004';

function setup() {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const now = fakeClock();
  const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const deps: RunDeps = { store, pages, now };
  return { store, pages, authoring, deps };
}

async function addTest(authoring: AuthoringDeps, index: number): Promise<string> {
  const t = PAYMENTS_TESTS[index];
  if (!t) throw new Error('no such test');
  const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, {
    title: t.title,
    procedure: t.procedure,
    assertions: t.assertions,
  });
  await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  return draft.testId;
}

const ran = (outcome: RunOutcome): TestRun => {
  if (outcome.kind !== 'RAN') throw new Error(`expected a run, got ${outcome.kind}`);
  return outcome.run;
};

/**
 * Makes the `nth` write from now fail once, like a crash. With `applied`, the write is stored
 * first and only its response is lost.
 */
function failWrite(store: MemoryStore, nth: number, applied: boolean): void {
  let writes = 0;
  for (const name of Object.getOwnPropertyNames(MemoryStore.prototype)) {
    const original: unknown = (store as unknown as Record<string, unknown>)[name];
    if (typeof original !== 'function' || name === 'constructor' || /^(get|list)/.test(name)) continue;
    (store as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      writes += 1;
      if (writes !== nth) return (original as (...a: unknown[]) => Promise<unknown>).apply(store, args);
      if (applied) await (original as (...a: unknown[]) => Promise<unknown>).apply(store, args);
      throw new Error('crash');
    };
  }
}

describe('suite identity: A → A+B → A → empty (H5)', () => {
  test('health and the page view follow the current suite only', async () => {
    const { store, authoring, deps } = setup();
    const a = await addTest(authoring, 0);
    ran(await runPage(deps, PAGE, 'TEST_CHANGE'));
    const b = await addTest(authoring, 1);
    ran(await runPage(deps, PAGE, 'TEST_CHANGE'));
    expect(store.runbooks.get(PAGE)?.health.total).toBe(2);

    await retireTest(authoring, fakeAccess('alice'), { testId: b });
    // Retired tests never count, even before the next run.
    expect(store.runbooks.get(PAGE)?.health.total).toBe(1);
    await runPage(deps, PAGE, 'TEST_CHANGE');
    expect(store.runbooks.get(PAGE)?.health).toMatchObject({ pass: 1, total: 1 });
    const viewA = await pageState(authoring, fakeAccess('vic', { edit: false }), PAGE);
    expect(viewA.latestRun?.results.map((r) => r.testId)).toEqual([a]);

    await retireTest(authoring, fakeAccess('alice'), { testId: a });
    await runPage(deps, PAGE, 'TEST_CHANGE');
    expect(store.runbooks.get(PAGE)?.health).toEqual({ pass: 0, fail: 0, review: 0, total: 0 });
    const empty = await pageState(authoring, fakeAccess('vic', { edit: false }), PAGE);
    expect(empty.latestRun?.results ?? []).toEqual([]);
  });
});

describe('partial failures (H4)', () => {
  test('a run stored before a crash is published by the retry', async () => {
    const { store, authoring, deps } = setup();
    await addTest(authoring, 0);
    failWrite(store, 2, false); // the run is stored, its publication crashes
    await expect(runPage(deps, PAGE, 'EVENT')).rejects.toThrow('crash');
    expect(store.runs.size).toBe(1);
    const retried = await runPage(deps, PAGE, 'EVENT');
    const run = retried.kind === 'RAN' || retried.kind === 'EXISTING' ? retried.run : undefined;
    expect(store.runbooks.get(PAGE)).toMatchObject({
      latestRunOrder: run?.runOrder,
      health: { pass: 1, total: 1 },
    });
  });

  test('approving again after an interrupted approval completes it, once', async () => {
    const { store, authoring } = setup();
    const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, {
      title: 'Drain',
      procedure: 'Drain the payment queue.',
      assertions: [{ id: 'd', kind: 'action', phrase: 'drain the payment queue' }],
    });
    failWrite(store, 1, true); // the approval is stored, its response is lost
    await expect(
      approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true }),
    ).rejects.toThrow();
    const again = await approveTest(authoring, fakeAccess('bob'), {
      testId: draft.testId,
      publishToPageAudience: true,
    });
    expect(again.revision).toBe(1);
    expect(store.revisions.size).toBe(1);
    expect(store.runbooks.get(PAGE)?.suiteSeq).toBe(1);
  });
});

describe('regression attribution continuity (H7)', () => {
  test('a recovery between runs starts a new episode, attributed to the new editor', async () => {
    const { pages, authoring, deps } = setup();
    await addTest(authoring, 0); // drain
    ran(await runPage(deps, PAGE, 'EVENT')); // v1 passes
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    const v2 = ran(await runPage(deps, PAGE, 'EVENT')).results[0];
    expect(v2?.attribution).toEqual({ status: 'VERIFIED', version: 2, authorId: 'mallory' });
    pages.publish(PAYMENTS_VERSIONS.v1, 'alice'); // v3 recovered, but no run happened
    pages.publish(PAYMENTS_VERSIONS.v2, 'trent'); // v4 broken again
    const v4 = ran(await runPage(deps, PAGE, 'EVENT')).results[0];
    expect(v4).toMatchObject({ outcome: 'FAIL', transition: 'REGRESSED', lastPassingVersion: 3 });
    expect(v4?.attribution).toEqual({ status: 'VERIFIED', version: 4, authorId: 'trent' });
  });

  test('a failure carried across unreadable versions is not pinned on the old editor', async () => {
    const { pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    ran(await runPage(deps, PAGE, 'EVENT'));
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    ran(await runPage(deps, PAGE, 'EVENT'));
    pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
    pages.publish(PAYMENTS_VERSIONS.v2, 'trent');
    pages.unreadable.set(3, 403);
    const v4 = ran(await runPage(deps, PAGE, 'EVENT')).results[0];
    expect(v4?.attribution).toEqual({ status: 'UNVERIFIED', afterVersion: 2, byVersion: 4 });
  });
});

describe('version identity (H8)', () => {
  test('content identity includes evaluation-relevant structure', () => {
    const plain = normalise(doc(p('Drain the payment queue.')));
    const warned = normalise(doc(panel('warning', p('Drain the payment queue.'))));
    const info = normalise(doc(panel('info', p('Drain the payment queue.'))));
    expect(warned.contentHash).not.toBe(info.contentHash);
    const first = normalise(doc(ol(li('Restart.'), li('Drain the payment queue.'))));
    const second = normalise(doc(ol(li('Drain the payment queue.'), li('Restart.'))));
    expect(first.contentHash).not.toBe(second.contentHash);
    expect(plain.contentHash).not.toBe(warned.contentHash);
  });

  test('a renumbered version is re-evaluated, never served from an obsolete run', async () => {
    const { store, pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    pages.publish(PAYMENTS_VERSIONS.v1, 'bob');
    pages.publish(PAYMENTS_VERSIONS.v1, 'carol');
    ran(await runPage(deps, PAGE, 'EVENT')); // v3 passes
    pages.deleteVersion(2); // v3 becomes v2
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory'); // the new v3 fails
    const outcome = await runPage(deps, PAGE, 'EVENT');
    expect(outcome.kind).toBe('RAN');
    const result = ran(outcome).results[0];
    expect(result?.outcome).toBe('FAIL');
    // History changed, so no editor is named across it.
    expect(result?.attribution?.status).not.toBe('VERIFIED');
    expect(store.runbooks.get(PAGE)?.health).toMatchObject({ fail: 1, total: 1 });
  });

  test('a current version below the published one is handled, not stuck', async () => {
    const { store, pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    pages.publish(PAYMENTS_VERSIONS.v1, 'bob');
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    ran(await runPage(deps, PAGE, 'EVENT')); // v3 fails
    pages.deleteVersion(2); // the failing content is now v2
    const outcome = await runPage(deps, PAGE, 'EVENT');
    expect(outcome.kind).toBe('RAN');
    expect(store.runbooks.get(PAGE)).toMatchObject({ health: { fail: 1, total: 1 } });
    const view = await pageState(authoring, fakeAccess('vic', { edit: false }), PAGE);
    expect(view.latestRun?.pageVersion).toBe(2);
  });
});

describe('storage bounds (M5)', () => {
  test('a large suite with long evidence is stored within the entity size limit', async () => {
    const { store, pages, authoring, deps } = setup();
    const long = (i: number) =>
      `Step ${String(i)}: ${'Drain the payment queue and confirm the backlog is empty before you continue. '.repeat(6)}`;
    pages.publish(doc(...Array.from({ length: 40 }, (_, i) => p(long(i)))), 'alice');
    const assertions = Array.from({ length: 10 }, (_, i) => ({
      id: `a${String(i)}`,
      kind: 'action' as const,
      phrase: 'drain the payment queue',
      aliases: [`flush payment queue ${String(i)}`],
    }));
    for (let i = 0; i < 30; i += 1) {
      const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, {
        title: `Test ${String(i)}`,
        procedure: 'Drain the payment queue.',
        assertions,
      });
      await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
    }
    const run = ran(await runPage(deps, PAGE, 'EVENT'));
    expect(run.results).toHaveLength(30);
    expect(Buffer.byteLength(JSON.stringify(store.runs.get(run.runKey)))).toBeLessThanOrEqual(MAX_RUN_BYTES);
    expect(run.warnings).toContain(EVIDENCE_TRIMMED);
    expect(run.results.every((r) => r.outcome === 'PASS' && r.assertions.length === 10)).toBe(true);
  }, 30_000);

  test('a suite cannot grow past its limit', async () => {
    const { store, authoring } = setup();
    for (let i = 0; i < 100; i += 1) {
      const testId = `t9${String(i).padStart(6, '0')}`;
      store.testCases.set(testId, {
        testId,
        pageId: PAGE,
        title: 'x',
        severity: 'HIGH',
        status: 'APPROVED',
        revision: 1,
        createdBy: 'alice',
        createdAt: 'c',
        updatedAt: 'c',
      });
    }
    await createDraft(authoring, fakeAccess('alice'), PAGE, {
      title: 'Seed',
      procedure: 'Drain the payment queue.',
      assertions: [{ id: 'd', kind: 'action', phrase: 'drain the payment queue' }],
    });
    const runbook = store.runbooks.get(PAGE);
    if (!runbook) throw new Error('no runbook');
    store.runbooks.set(PAGE, {
      ...runbook,
      suite: [...store.testCases.values()]
        .filter((t) => t.status === 'APPROVED')
        .map((t) => ({ testId: t.testId, revision: t.revision })),
    });
    const extra = await createDraft(authoring, fakeAccess('alice'), PAGE, {
      title: 'One too many',
      procedure: 'Drain the payment queue.',
      assertions: [{ id: 'd', kind: 'action', phrase: 'drain the payment queue' }],
    });
    const error = await approveTest(authoring, fakeAccess('bob'), {
      testId: extra.testId,
      publishToPageAudience: true,
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ServiceError);
  });
});

describe('availability (M6)', () => {
  test('a page readable again after being inaccessible becomes active and runs', async () => {
    const { store, pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    pages.currentStatus = 403;
    await runPage(deps, PAGE, 'EVENT');
    expect(store.runbooks.get(PAGE)?.status).toBe('INACCESSIBLE');
    pages.currentStatus = null;
    ran(await runPage(deps, PAGE, 'EVENT'));
    expect(store.runbooks.get(PAGE)?.status).toBe('ACTIVE');
  });

  test('a failed read does not override a later successful read that changed nothing', async () => {
    const { store, pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    ran(await runPage(deps, PAGE, 'EVENT'));
    // Run A reads the page while access briefly fails; before A records that, run B reads it
    // successfully, finds the same run and leaves the status as it was.
    const read = pages.read.bind(pages);
    const getRunbook = store.getRunbook.bind(store);
    let armed = false;
    let interleaved: RunOutcome | undefined;
    pages.read = async (id, version) => {
      const result = await read(id, version);
      if (!result.ok && !interleaved) armed = true;
      return result;
    };
    store.getRunbook = async (id) => {
      if (armed) {
        armed = false;
        pages.currentStatus = null;
        interleaved = await runPage(deps, PAGE, 'EVENT');
      }
      return getRunbook(id);
    };
    pages.currentStatus = 403;
    expect((await runPage(deps, PAGE, 'EVENT')).kind).toBe('UNAVAILABLE');
    expect(interleaved?.kind).toBe('EXISTING');
    expect(store.runbooks.get(PAGE)?.status).toBe('ACTIVE');
  });

  test('a successful read does not override a later failed read', async () => {
    const { store, pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    ran(await runPage(deps, PAGE, 'EVENT'));
    // Run A reads the page successfully; before it publishes, run B finds the page inaccessible.
    const read = pages.read.bind(pages);
    let interleaved: RunOutcome | undefined;
    pages.read = async (id, version) => {
      const result = await read(id, version);
      if (result.ok && !interleaved) {
        pages.currentStatus = 403;
        interleaved = await runPage(deps, PAGE, 'EVENT');
        pages.currentStatus = null;
      }
      return result;
    };
    expect((await runPage(deps, PAGE, 'EVENT')).kind).toBe('EXISTING');
    expect(interleaved?.kind).toBe('UNAVAILABLE');
    expect(store.runbooks.get(PAGE)?.status).toBe('INACCESSIBLE');
  });

  test('an event for a version the API does not show yet is retried', async () => {
    const { authoring, deps } = setup();
    await addTest(authoring, 0);
    await expect(runPage(deps, PAGE, 'EVENT', { pageVersion: 2 })).rejects.toBeInstanceOf(TransientError);
  });

  test('an approval whose run was never queued is run by reconciliation', async () => {
    const { store, authoring, deps } = setup();
    await addTest(authoring, 0); // approved; suppose queueing its run failed
    const other = new FakePages('5005');
    other.publish(PAYMENTS_VERSIONS.v1);
    await createDraft({ ...authoring, pages: other }, fakeAccess('alice'), '5005', {
      title: 'Draft only',
      procedure: 'Drain the payment queue.',
      assertions: [{ id: 'd', kind: 'action', phrase: 'drain the payment queue' }],
    });
    const jobs = await reconcileJobs(store);
    expect(jobs).toEqual([{ pageId: PAGE, trigger: 'RECONCILE' }]);
    for (const job of jobs) await runPage(deps, job.pageId, job.trigger);
    expect(store.runbooks.get(PAGE)?.health).toMatchObject({ pass: 1, total: 1 });
    // A second sweep finds nothing to change except the time the page was last observed.
    const stable = (): Partial<Runbook> => {
      const copy: Partial<Runbook> = { ...store.runbooks.get(PAGE) };
      delete copy.updatedAt;
      delete copy.statusAt;
      return copy;
    };
    const before = stable();
    expect((await runPage(deps, PAGE, 'RECONCILE')).kind).toBe('EXISTING');
    expect(stable()).toEqual(before);
  });

  test('a stale read of an older current version is retried, not treated as rewritten history', async () => {
    const { store, pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    ran(await runPage(deps, PAGE, 'EVENT')); // v2 published
    const stale: RunDeps = {
      ...deps,
      pages: { read: (id, version) => pages.read(id, version ?? 1) },
    };
    await expect(runPage(stale, PAGE, 'EVENT')).rejects.toBeInstanceOf(TransientError);
    expect(store.runbooks.get(PAGE)?.epoch).toBe(0);
  });
});

describe('fair reconciliation', () => {
  function seed(store: MemoryStore, count: number, needsRun: (i: number) => boolean = () => true): void {
    for (let i = 0; i < count; i += 1) {
      const pageId = String(100000 + i);
      store.runbooks.set(pageId, {
        pageId,
        spaceId: '100',
        title: `Runbook ${String(i)}`,
        suiteRevision: 'r0',
        suiteSeq: 1,
        latestRunOrder: '0',
        health: { pass: 0, fail: 0, review: 0, total: 0 },
        status: 'ACTIVE',
        createdAt: '2026-12-14T00:00:00.000Z',
        updatedAt: '2026-12-14T00:00:00.000Z',
        suite: needsRun(i) ? [{ testId: `t${String(i)}`, revision: 1 }] : [],
        epoch: 0,
      });
    }
  }

  test('runbooks beyond one sweep are reached by the following sweeps', async () => {
    const store = new MemoryStore();
    const count = MAX_RECONCILED_RUNBOOKS * 2 + 37;
    seed(store, count);
    // Successive sweeps continue one rotation in page-ID order, so each runbook is reached
    // once per ceil(count / sweep size) sweeps, however many runbooks there are.
    const ids = [...store.runbooks.keys()].sort();
    const visited: string[] = [];
    let sweeps = 0;
    while (visited.length < count + 50) {
      const jobs = await reconcileJobs(store);
      sweeps += 1;
      expect(jobs.length).toBeGreaterThan(0);
      expect(jobs.length).toBeLessThanOrEqual(MAX_RECONCILED_RUNBOOKS);
      visited.push(...jobs.map((j) => j.pageId));
    }
    expect(visited).toEqual(visited.map((_, i) => ids[i % count]));
    expect(sweeps).toBeGreaterThan(2);
  });

  test('a sweep wraps around once and skips runbooks without tests', async () => {
    const store = new MemoryStore();
    seed(store, 9, (i) => i % 3 !== 0);
    store.reconcilePosition = '100004';
    const jobs = (await reconcileJobs(store)).map((j) => j.pageId);
    expect(jobs).toEqual(['100005', '100007', '100008', '100001', '100002', '100004']);
    expect(store.reconcilePosition).toBeUndefined();
  });
});

describe('page view: verified evidence and the authoritative suite', () => {
  test('evidence and details are shown only for the version the user is viewing, never the editor', async () => {
    const { store, pages, authoring, deps } = setup();
    await addTest(authoring, 0);
    ran(await runPage(deps, PAGE, 'EVENT')); // v1 passes
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory'); // removes the drain step
    ran(await runPage(deps, PAGE, 'EVENT'));
    const run = store.runs.get(store.runbooks.get(PAGE)?.latestRunKey ?? '');
    expect(run?.results[0]?.attribution).toMatchObject({ status: 'VERIFIED', authorId: 'mallory' });

    const same = await pageState(authoring, fakeAccess('vic', { edit: false, version: 2 }), PAGE);
    expect(same.latestRun?.current).toBe(true);
    expect(JSON.stringify(same)).not.toContain('mallory');
    expect(same.latestRun?.results[0]?.attribution).toEqual({ status: 'VERIFIED', version: 2 });

    // The page moved on (or the user sees another version): outcomes only, nothing quoted.
    const other = await pageState(authoring, fakeAccess('vic', { edit: false, version: 3 }), PAGE);
    expect(other.latestRun?.current).toBe(false);
    for (const a of other.latestRun?.results.flatMap((r) => r.assertions) ?? []) {
      expect(a).toMatchObject({ matched: [], negated: [] });
      expect(a.detail).toBeUndefined();
    }
  });

  test('a run from an earlier epoch is not shown', async () => {
    const { store, authoring, deps } = setup();
    await addTest(authoring, 0);
    ran(await runPage(deps, PAGE, 'EVENT'));
    const runbook = store.runbooks.get(PAGE);
    if (!runbook) throw new Error('no runbook');
    store.runbooks.set(PAGE, { ...runbook, epoch: runbook.epoch + 1 });
    expect((await pageState(authoring, fakeAccess('vic', { edit: false }), PAGE)).latestRun).toBeUndefined();
  });

  test('approved tests shown are the suite members at their member revision', async () => {
    const { store, authoring } = setup();
    const a = await addTest(authoring, 0);
    const b = await addTest(authoring, 1);
    // B's record claims approval, but the suite (authoritative) does not include it.
    const runbook = store.runbooks.get(PAGE);
    if (!runbook) throw new Error('no runbook');
    store.runbooks.set(PAGE, { ...runbook, suite: (runbook.suite ?? []).filter((m) => m.testId !== b) });
    const view = await pageState(authoring, fakeAccess('vic', { edit: false }), PAGE);
    expect(view.tests.map((t) => [t.testId, t.status, t.revision])).toEqual([[a, 'APPROVED', 1]]);
  });
});
