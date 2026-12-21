import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_VERSIONS, RESTART_COMMAND } from '../demo/paymentsRunbook';
import { doc, h, li, ol, p } from '../domain/adfNodes';
import { approveTest, createDraft, type AuthoringDeps } from './authoring';
import { ServiceError } from './errors';
import { extractPageSteps } from './extraction';
import { suggestPageTests, suggestedTitle } from './pageSuggestions';

const PAGE = '4096002';

function setup(adf: unknown = PAYMENTS_VERSIONS.v1) {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(adf, 'alice');
  const deps: AuthoringDeps = { store, pages, now: fakeClock(), newTestId: fakeIds() };
  return { deps, pages };
}

describe('extractPageSteps', () => {
  test('reads the steps under recovery-style sections, commands included', () => {
    const steps = extractPageSteps(PAYMENTS_VERSIONS.v1).map((c) => c.proposal);
    expect(steps).toEqual([
      expect.objectContaining({
        kind: 'action',
        phrase: 'Drain the payment queue so no new transactions are accepted',
      }),
      expect.objectContaining({ kind: 'command', command: RESTART_COMMAND }),
      expect.objectContaining({
        kind: 'action',
        phrase: 'Set PAYMENT_RETRY_LIMIT=3 until the backlog clears',
      }),
      expect.objectContaining({ kind: 'action', phrase: 'Promote the replica' }),
      expect.objectContaining({ kind: 'action', phrase: 'Update the connection string' }),
    ]);
  });

  test('falls back to a numbered list when no section names the procedure', () => {
    const page = doc(
      h(2, 'Payments'),
      p('Background text that is not a step.'),
      ol(li('Page the on-call lead.'), li('Freeze deploys.')),
    );
    expect(extractPageSteps(page).map((c) => c.proposal)).toEqual([
      expect.objectContaining({ phrase: 'Page the on-call lead' }),
      expect.objectContaining({ phrase: 'Freeze deploys' }),
    ]);
    expect(extractPageSteps(doc(p('Just notes.')))).toEqual([]);
  });
});

describe('suggestPageTests', () => {
  test('turns each step into a ready test and marks steps a test already checks', async () => {
    const { deps, pages } = setup();
    const alice = fakeAccess('alice');
    const { testId } = await createDraft(deps, alice, PAGE, {
      title: 'Drain',
      procedure: 'Drain the payment queue first.',
      assertions: [{ id: 'drain', kind: 'action', phrase: 'drain the payment queue' }],
    });
    await approveTest(deps, alice, { testId, publishToPageAudience: true });
    const result = await suggestPageTests(deps, alice, pages, PAGE);
    expect(result.pageVersion).toBe(1);
    expect(result.steps.map((s) => [s.test.title, s.covered])).toEqual([
      ['Drain the payment queue so no new transactions are accepted', true],
      [`Run ${RESTART_COMMAND}`, false],
      ['Set PAYMENT_RETRY_LIMIT=3 until the backlog clears', false],
      ['Promote the replica', false],
      ['Update the connection string', false],
    ]);
    expect(result.steps[3]?.test).toEqual({
      title: 'Promote the replica',
      procedure: 'The runbook tells the responder to promote the replica.',
      assertions: [{ id: 'step', kind: 'action', phrase: 'Promote the replica', aliases: [] }],
    });
  });

  test('a suggestion saves as a valid draft', async () => {
    const { deps, pages } = setup();
    const [step] = (await suggestPageTests(deps, fakeAccess('alice'), pages, PAGE)).steps;
    if (!step) throw new Error('no step');
    const draft = await createDraft(deps, fakeAccess('alice'), PAGE, { ...step.test, severity: 'HIGH' });
    expect(draft).toMatchObject({ status: 'DRAFT', pageId: PAGE });
    expect(draft.draft?.origin).toBe('MANUAL');
  });

  test('only for people who can edit the page, and the page must be readable as them', async () => {
    const { deps, pages } = setup();
    await expect(
      suggestPageTests(deps, fakeAccess('vic', { edit: false }), pages, PAGE),
    ).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    pages.currentStatus = 404;
    await expect(suggestPageTests(deps, fakeAccess('alice'), pages, PAGE)).rejects.toBeInstanceOf(
      ServiceError,
    );
    pages.currentStatus = 503;
    await expect(suggestPageTests(deps, fakeAccess('alice'), pages, PAGE)).rejects.toMatchObject({
      status: 503,
    });
  });

  test('titles stay within the limit', () => {
    const long = 'restart '.repeat(40).trim();
    expect(suggestedTitle({ id: 'x', kind: 'action', phrase: long, aliases: [] }).length).toBeLessThanOrEqual(
      120,
    );
  });
});
