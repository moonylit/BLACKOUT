import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import { approveTest, createDraft, pageState, retireTest, type AuthoringDeps } from './authoring';
import { ServiceError } from './errors';
import { suiteRevisionOf } from './suite';

const PAGE = '1001';
const input = {
  title: 'Drain the payment queue',
  procedure: 'Drain the payment queue before recovery.',
  assertions: [{ id: 'drain', kind: 'action', phrase: 'drain the payment queue' }],
};

function setup(): { deps: AuthoringDeps; store: MemoryStore } {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  return { deps: { store, pages, now: fakeClock(), newTestId: fakeIds() }, store };
}

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ServiceError ? error.code : 'UNEXPECTED';
  }
};

describe('createDraft', () => {
  test('creates the runbook and a draft for page editors', async () => {
    const { deps, store } = setup();
    const draft = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    expect(draft).toMatchObject({ status: 'DRAFT', revision: 0, severity: 'HIGH', createdBy: 'alice' });
    expect(draft.draft?.origin).toBe('MANUAL');
    expect(store.runbooks.get(PAGE)).toMatchObject({ suiteSeq: 0, status: 'ACTIVE', latestRunOrder: '0' });
  });

  test('refuses users who cannot edit the page, and invalid tests', async () => {
    const { deps, store } = setup();
    expect(await code(createDraft(deps, fakeAccess('viewer', { edit: false }), PAGE, input))).toBe(
      'FORBIDDEN',
    );
    expect(await code(createDraft(deps, fakeAccess('alice'), PAGE, { ...input, assertions: [] }))).toBe(
      'INVALID',
    );
    expect(
      await code(
        createDraft(deps, fakeAccess('alice'), PAGE, {
          ...input,
          assertions: [{ id: 'o', kind: 'order', before: 'a', after: 'b' }],
        }),
      ),
    ).toBe('INVALID');
    expect(store.testCases.size).toBe(0);
  });
});

describe('approveTest', () => {
  test('creates an immutable revision, publishes it and changes the suite', async () => {
    const { deps, store } = setup();
    const { testId } = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    const approved = await approveTest(deps, fakeAccess('bob'), { testId, publishToPageAudience: true });
    expect(approved).toEqual({ pageId: PAGE, testId, revision: 1 });
    expect(await store.getRevision(testId, 1)).toMatchObject({
      approvedBy: 'bob',
      authoredBy: 'alice',
      publishedToPageAudience: true,
    });
    expect(store.testCases.get(testId)).toMatchObject({ status: 'APPROVED', revision: 1 });
    expect(store.testCases.get(testId)?.draft).toBeUndefined();
    expect(store.runbooks.get(PAGE)).toMatchObject({
      suiteSeq: 1,
      suiteRevision: suiteRevisionOf([{ testId, revision: 1 }]),
    });
  });

  test('requires explicit publication, edit permission and a pending draft', async () => {
    const { deps } = setup();
    const { testId } = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    expect(await code(approveTest(deps, fakeAccess('bob'), { testId }))).toBe('INVALID');
    expect(await code(approveTest(deps, fakeAccess('bob'), { testId, publishToPageAudience: false }))).toBe(
      'INVALID',
    );
    expect(
      await code(
        approveTest(deps, fakeAccess('eve', { edit: false }), { testId, publishToPageAudience: true }),
      ),
    ).toBe('FORBIDDEN');
    await approveTest(deps, fakeAccess('bob'), { testId, publishToPageAudience: true });
    // Approving again is idempotent: same revision, no new one.
    expect(await approveTest(deps, fakeAccess('bob'), { testId, publishToPageAudience: true })).toMatchObject(
      {
        revision: 1,
      },
    );
    await retireTest(deps, fakeAccess('bob'), { testId });
    expect(await code(approveTest(deps, fakeAccess('bob'), { testId, publishToPageAudience: true }))).toBe(
      'CONFLICT',
    );
    expect(
      await code(approveTest(deps, fakeAccess('bob'), { testId: 'tnope00', publishToPageAudience: true })),
    ).toBe('NOT_FOUND');
  });

  test('a concurrent change to the test makes approval fail without writing a revision', async () => {
    const { deps, store } = setup();
    const { testId } = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    const commit = store.commitTestChange.bind(store);
    store.commitTestChange = async (change) => {
      // Someone edits the test between the read and the write.
      const head = store.testCases.get(change.head.testId);
      if (head) store.testCases.set(head.testId, { ...head, updatedAt: 'someone-else-wrote-first' });
      return commit(change);
    };
    expect(await code(approveTest(deps, fakeAccess('bob'), { testId, publishToPageAudience: true }))).toBe(
      'CONFLICT',
    );
    expect(store.revisions.size).toBe(0);
  });
});

describe('approval retries', () => {
  test('a retry racing a retirement does not put the retired test back in the suite', async () => {
    const { deps, store } = setup();
    const { testId } = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    const approve = { testId, publishToPageAudience: true };
    await approveTest(deps, fakeAccess('bob'), approve);
    // The approval's response was lost. Its retry reads the approved test; a retirement then
    // commits before the retry repairs the suite.
    const getTestCase = store.getTestCase.bind(store);
    let retired = false;
    store.getTestCase = async (id) => {
      const head = await getTestCase(id);
      if (!retired) {
        retired = true;
        await retireTest(deps, fakeAccess('bob'), { testId });
      }
      return head;
    };
    expect(await code(approveTest(deps, fakeAccess('bob'), approve))).toBe('CONFLICT');
    expect(store.testCases.get(testId)?.status).toBe('RETIRED');
    expect(store.runbooks.get(PAGE)?.suite).toEqual([]);
  });
});

describe('retireTest and pageState', () => {
  test('retiring removes the test from the suite', async () => {
    const { deps, store } = setup();
    const { testId } = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    await approveTest(deps, fakeAccess('alice'), { testId, publishToPageAudience: true });
    await retireTest(deps, fakeAccess('alice'), { testId });
    expect(store.runbooks.get(PAGE)).toMatchObject({ suiteSeq: 2, suiteRevision: suiteRevisionOf([]) });
    expect((await pageState(deps, fakeAccess('alice'), PAGE)).tests).toEqual([]);
  });

  test('drafts are shown only to editors; non-viewers are refused', async () => {
    const { deps } = setup();
    const { testId } = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    await createDraft(deps, fakeAccess('alice'), PAGE, { ...input, title: 'Second' });
    await approveTest(deps, fakeAccess('alice'), { testId, publishToPageAudience: true });

    const editor = await pageState(deps, fakeAccess('alice'), PAGE);
    expect(editor.canEdit).toBe(true);
    expect(editor.tests.map((t) => [t.title, t.status, Boolean(t.draft)])).toEqual([
      ['Drain the payment queue', 'APPROVED', false],
      ['Second', 'DRAFT', true],
    ]);

    const viewer = await pageState(deps, fakeAccess('vic', { edit: false }), PAGE);
    expect(viewer.tests.map((t) => t.title)).toEqual(['Drain the payment queue']);
    expect(viewer.tests[0]?.procedure).toBe(input.procedure);
    // The approval date is shown; who approved is not.
    expect(viewer.tests[0]?.approvedAt).toMatch(/^2026-12-14T/);
    expect(JSON.stringify(viewer.tests)).not.toContain('alice');
    expect(editor.tests[1]?.approvedAt).toBeUndefined();

    expect(await code(pageState(deps, fakeAccess('x', { view: false, edit: false }), PAGE))).toBe(
      'FORBIDDEN',
    );
  });
});

describe('incident-derived drafts (source-level access)', () => {
  const source = {
    issueKey: 'BLK-7',
    issueId: '10007',
    field: 'resolution' as const,
    excerpt: 'Drained the payment queue, then restarted the workers.',
    excerptHash: 'h1',
  };

  async function sourcedDraft(): Promise<{ deps: AuthoringDeps; store: MemoryStore; testId: string }> {
    const { deps, store } = setup();
    const { testId } = await createDraft(deps, fakeAccess('alice'), PAGE, input);
    const head = store.testCases.get(testId);
    if (!head?.draft) throw new Error('no draft');
    // Stands in for Jira ingestion, which is not built yet.
    store.testCases.set(testId, {
      ...head,
      draft: { ...head.draft, origin: 'EXTRACTED', sources: [source] },
    });
    return { deps, store, testId };
  }

  test('editors who cannot browse every source incident do not see the draft or its title', async () => {
    const { deps } = await sourcedDraft();
    const state = await pageState(deps, fakeAccess('bob'), PAGE);
    expect(state.tests).toEqual([]);
    expect(JSON.stringify(state)).not.toContain(input.title);
  });

  test('editors who can browse the sources see the draft, never the excerpts', async () => {
    const { deps } = await sourcedDraft();
    const state = await pageState(deps, fakeAccess('bob', { incidents: ['10007'] }), PAGE);
    expect(state.tests[0]?.draft).toMatchObject({ sourceCount: 1 });
    expect(JSON.stringify(state)).not.toContain(source.excerpt);
  });

  test('approval needs source access and an explicit incident-content confirmation', async () => {
    const { deps, store, testId } = await sourcedDraft();
    const both = { testId, publishToPageAudience: true, publishIncidentContent: true };
    expect(await code(approveTest(deps, fakeAccess('bob'), both))).toBe('FORBIDDEN');
    expect(
      await code(
        approveTest(deps, fakeAccess('bob', { incidents: ['10007'] }), {
          testId,
          publishToPageAudience: true,
        }),
      ),
    ).toBe('INVALID');
    expect(store.testCases.get(testId)?.status).toBe('DRAFT');
    expect(await approveTest(deps, fakeAccess('bob', { incidents: ['10007'] }), both)).toMatchObject({
      revision: 1,
    });
    expect(await store.getRevision(testId, 1)).toMatchObject({ origin: 'EXTRACTED', sources: [source] });
  });
});
