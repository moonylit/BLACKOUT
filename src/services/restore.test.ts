import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { doc, h, li, ol, p } from '../../test/fixtures/adf';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import { normalise } from '../engine/adf';
import { approveTest, createDraft, type AuthoringDeps } from './authoring';
import { ServiceError } from './errors';
import { MAX_PASSAGE_CHARS, MAX_RESTORE_PASSAGES, restorePassages, restoreView } from './restore';
import { runPage, type RunDeps } from './runs';

// The restore view (D-035): for a failing test, the exact text of the last passing version that
// satisfied each failed check, read live from the page's history and evaluated again.

const PAGE = '2002';

const testNamed = (id: string) => {
  const found = PAYMENTS_TESTS.find((t) => t.testId === id);
  if (!found) throw new Error(`no test ${id}`);
  return found;
};

/** A runbook with one approved test, evaluated on each published version in turn. */
async function runbook(testId: string, versions: readonly unknown[]) {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  const now = fakeClock();
  const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const runs: RunDeps = { store, pages, now };
  const [first, ...rest] = versions;
  pages.publish(first, 'alice');
  const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, testNamed(testId));
  await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  await runPage(runs, PAGE, 'EVENT');
  for (const v of rest) {
    pages.publish(v, 'mallory');
    await runPage(runs, PAGE, 'EVENT');
  }
  return { store, pages, testId: draft.testId, viewer: fakeAccess('carol', { version: versions.length }) };
}

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ServiceError ? error.code : 'UNEXPECTED';
  }
};

describe('restoreView', () => {
  test('shows the deleted step exactly as the last passing version had it', async () => {
    const { store, pages, testId, viewer } = await runbook('tc-drain', [
      PAYMENTS_VERSIONS.v1,
      PAYMENTS_VERSIONS.v2,
    ]);
    const view = await restoreView(store, pages, viewer, PAGE, { testId });
    expect(view).toEqual({
      status: 'READY',
      pageId: PAGE,
      lastPassingVersion: 1,
      currentVersion: 2,
      checks: [
        {
          id: 'drain',
          passages: [
            {
              section: 'Recovery procedure',
              kind: 'listItem',
              text: 'Drain the payment queue so no new transactions are accepted.',
              truncated: false,
              presentNow: false,
            },
          ],
        },
      ],
    });
  });

  test('marks text that is still on the current version', async () => {
    const { store, pages, testId, viewer } = await runbook('tc-order', [
      PAYMENTS_VERSIONS.v1,
      PAYMENTS_VERSIONS.v3,
    ]);
    const view = await restoreView(store, pages, viewer, PAGE, { testId });
    if (view.status !== 'READY') throw new Error(view.status);
    const passages = view.checks.flatMap((c) => c.passages);
    expect(passages.some((x) => x.text.startsWith('Drain the payment queue') && x.presentNow === false)).toBe(
      true,
    );
    expect(passages.some((x) => x.text.includes('kubectl rollout restart') && x.presentNow === true)).toBe(
      true,
    );
  });

  test('stores nothing and reads only through the reader it is given', async () => {
    const { store, pages, testId, viewer } = await runbook('tc-drain', [
      PAYMENTS_VERSIONS.v1,
      PAYMENTS_VERSIONS.v2,
    ]);
    const runs = store.runs.size;
    const before = JSON.stringify([...store.runbooks.values(), ...store.revisions.values()]);
    const reads = pages.reads;
    await restoreView(store, pages, viewer, PAGE, { testId });
    expect(pages.reads - reads).toBe(2);
    expect(store.runs.size).toBe(runs);
    expect(JSON.stringify([...store.runbooks.values(), ...store.revisions.values()])).toBe(before);
  });

  test('refuses users who cannot view the page, before reading it', async () => {
    const { store, pages, testId } = await runbook('tc-drain', [PAYMENTS_VERSIONS.v1, PAYMENTS_VERSIONS.v2]);
    const reads = pages.reads;
    expect(await code(restoreView(store, pages, fakeAccess('eve', { view: false }), PAGE, { testId }))).toBe(
      'FORBIDDEN',
    );
    expect(pages.reads).toBe(reads);
  });

  test('rejects malformed input', async () => {
    const { store, pages, viewer } = await runbook('tc-drain', [PAYMENTS_VERSIONS.v1, PAYMENTS_VERSIONS.v2]);
    expect(await code(restoreView(store, pages, viewer, PAGE, { testId: '../x' }))).toBe('INVALID');
    expect(await code(restoreView(store, pages, viewer, PAGE, null))).toBe('INVALID');
  });

  test('has nothing to restore for a passing test or one that never passed', async () => {
    const passing = await runbook('tc-drain', [PAYMENTS_VERSIONS.v1]);
    expect(
      await code(restoreView(passing.store, passing.pages, passing.viewer, PAGE, { testId: passing.testId })),
    ).toBe('NOT_FOUND');
    const gap = await runbook('tc-drain', [PAYMENTS_VERSIONS.v2]);
    expect(await code(restoreView(gap.store, gap.pages, gap.viewer, PAGE, { testId: gap.testId }))).toBe(
      'NOT_FOUND',
    );
  });

  test('says so when the last passing version cannot be read', async () => {
    const { store, pages, testId, viewer } = await runbook('tc-drain', [
      PAYMENTS_VERSIONS.v1,
      PAYMENTS_VERSIONS.v2,
    ]);
    pages.unreadable.set(1, 404);
    expect(await restoreView(store, pages, viewer, PAGE, { testId })).toEqual({
      status: 'UNREADABLE',
      pageId: PAGE,
      lastPassingVersion: 1,
      currentVersion: 2,
    });
  });

  test('shows no text when the recorded version no longer passes the test', async () => {
    const { store, pages, testId, viewer } = await runbook('tc-drain', [
      PAYMENTS_VERSIONS.v1,
      PAYMENTS_VERSIONS.v2,
      PAYMENTS_VERSIONS.v2,
    ]);
    // Point the result at a version that fails: what passed then no longer passes now.
    const runbookRecord = await store.getRunbook(PAGE);
    const run = runbookRecord?.latestRunKey ? store.runs.get(runbookRecord.latestRunKey) : undefined;
    if (!run) throw new Error('no run');
    store.runs.set(run.runKey, {
      ...run,
      results: run.results.map((r) => ({ ...r, lastPassingVersion: 2 })),
    });
    const view = await restoreView(store, pages, viewer, PAGE, { testId });
    expect(view.status).toBe('NOT_REPRODUCED');
    expect(JSON.stringify(view)).not.toContain('payment queue');
  });
});

describe('restorePassages', () => {
  const passing = normalise(
    doc(h(2, 'Steps'), ol(li('First step.'), li('Second step.')), p('x'.repeat(MAX_PASSAGE_CHARS + 50))),
  );
  const ids = passing.blocks.map((b) => b.blockId);

  test('keeps page order, drops duplicates and unknown blocks, and leaves presentNow out without a current version', () => {
    const [heading, first, second] = ids;
    if (!heading || !first || !second) throw new Error('blocks');
    const out = restorePassages(
      passing,
      new Map([['a', [second, first, second, 'missing']]]),
      ['a'],
      undefined,
    );
    expect(out).toEqual([
      {
        id: 'a',
        passages: [
          { section: 'Steps', kind: 'listItem', text: 'First step.', truncated: false },
          { section: 'Steps', kind: 'listItem', text: 'Second step.', truncated: false },
        ],
      },
    ]);
  });

  test('gives a check with nothing matched an empty list', () => {
    expect(restorePassages(passing, new Map(), ['absent-check'], undefined)).toEqual([
      { id: 'absent-check', passages: [] },
    ]);
  });

  test('cuts a long block and marks it', () => {
    const long = ids.at(-1);
    if (!long) throw new Error('blocks');
    const [check] = restorePassages(passing, new Map([['a', [long]]]), ['a'], passing);
    const passage = check?.passages[0];
    expect(passage?.truncated).toBe(true);
    expect(passage?.text).toHaveLength(MAX_PASSAGE_CHARS);
    expect(passage?.text.endsWith('…')).toBe(true);
    expect(passage?.presentNow).toBe(true);
  });

  test(`returns at most ${String(MAX_RESTORE_PASSAGES)} passages in all`, () => {
    const many = normalise(doc(ol(...Array.from({ length: 20 }, (_, i) => li(`Step ${String(i)}.`)))));
    const all = many.blocks.map((b) => b.blockId);
    const out = restorePassages(
      many,
      new Map([
        ['a', all.slice(0, 8)],
        ['b', all.slice(8)],
      ]),
      ['a', 'b'],
      undefined,
    );
    expect(out.map((c) => c.passages.length)).toEqual([8, MAX_RESTORE_PASSAGES - 8]);
  });
});
