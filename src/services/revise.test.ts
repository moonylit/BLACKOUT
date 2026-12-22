import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import {
  approveTest,
  createDraft,
  discardEdit,
  pageState,
  retireTest,
  reviseTest,
  type AuthoringDeps,
} from './authoring';
import { ServiceError } from './errors';
import { runPage } from './runs';

// Editing a test (D-039): a draft changes in place; an approved test gets a draft of its next
// revision that runs only once approved, while the approved revision keeps running.

const PAGE = '2002';
const drain = PAYMENTS_TESTS[0];
if (!drain) throw new Error('no demo test');

async function approved() {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const now = fakeClock();
  const deps: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const draft = await createDraft(deps, fakeAccess('alice'), PAGE, drain);
  await approveTest(deps, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  await runPage({ store, pages, now }, PAGE, 'EVENT');
  return { store, pages, deps, testId: draft.testId };
}

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ServiceError ? error.code : 'UNEXPECTED';
  }
};

const edited = (testId: string) => ({
  testId,
  title: 'A new title',
  severity: 'CRITICAL',
  procedure: 'Drain or flush the payment queue before restarting.',
  assertions: [
    { id: 'drain', kind: 'action', phrase: 'drain the payment queue', aliases: ['flush the payment queue'] },
  ],
});

describe('editing an approved test', () => {
  test('creates a pending next revision while the approved one keeps running', async () => {
    const { store, pages, deps, testId } = await approved();
    await reviseTest(deps, fakeAccess('carol'), edited(testId));
    expect(store.runbooks.get(PAGE)?.suite).toEqual([{ testId, revision: 1 }]);
    const state = await pageState(deps, fakeAccess('carol'), PAGE);
    const view = state.tests[0];
    expect(view).toMatchObject({ status: 'APPROVED', revision: 1, title: drain.title });
    expect(view?.draft?.procedure).toBe('Drain or flush the payment queue before restarting.');

    await approveTest(deps, fakeAccess('bob'), { testId, publishToPageAudience: true });
    expect(store.runbooks.get(PAGE)?.suite).toEqual([{ testId, revision: 2 }]);
    const outcome = await runPage({ store, pages, now: deps.now }, PAGE, 'TEST_CHANGE');
    expect(outcome.kind).toBe('RAN');
    if (outcome.kind === 'RAN')
      expect(outcome.run.results[0]).toMatchObject({ revision: 2, outcome: 'PASS' });
    // The title and severity were published with revision 1 and stay as approved.
    expect(store.testCases.get(testId)).toMatchObject({ title: drain.title, revision: 2 });
  });

  test('a pending edit can be dropped without touching the approved revision', async () => {
    const { store, deps, testId } = await approved();
    await reviseTest(deps, fakeAccess('carol'), edited(testId));
    await discardEdit(deps, fakeAccess('carol'), { testId });
    expect(store.testCases.get(testId)?.draft).toBeUndefined();
    expect(store.testCases.get(testId)?.status).toBe('APPROVED');
    expect(store.runbooks.get(PAGE)?.suite).toEqual([{ testId, revision: 1 }]);
  });

  test('needs edit rights, valid checks and a test that is not retired', async () => {
    const { deps, testId } = await approved();
    expect(await code(reviseTest(deps, fakeAccess('vic', { edit: false }), edited(testId)))).toBe(
      'FORBIDDEN',
    );
    expect(await code(reviseTest(deps, fakeAccess('carol'), { ...edited(testId), assertions: [] }))).toBe(
      'INVALID',
    );
    await retireTest(deps, fakeAccess('carol'), { testId });
    expect(await code(reviseTest(deps, fakeAccess('carol'), edited(testId)))).toBe('CONFLICT');
  });
});

describe('editing a draft', () => {
  test('changes its title, severity and checks in place', async () => {
    const store = new MemoryStore();
    const pages = new FakePages(PAGE);
    pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
    const deps: AuthoringDeps = { store, pages, now: fakeClock(), newTestId: fakeIds() };
    const draft = await createDraft(deps, fakeAccess('alice'), PAGE, drain);
    await reviseTest(deps, fakeAccess('alice'), edited(draft.testId));
    expect(store.testCases.get(draft.testId)).toMatchObject({
      status: 'DRAFT',
      title: 'A new title',
      severity: 'CRITICAL',
      revision: 0,
    });
    expect(store.testCases.get(draft.testId)?.draft?.assertions[0]).toMatchObject({
      aliases: ['flush the payment queue'],
    });
  });
});
