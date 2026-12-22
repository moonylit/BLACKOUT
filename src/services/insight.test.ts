import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import type { Runbook } from '../domain/records';
import { approveTest, createDraft, type AuthoringDeps } from './authoring';
import type { PageAccess } from './confluence';
import { findRunbook, previewDraft, runbookReport } from './insight';
import { createRemediation, type RemediationJira } from './remediation';
import { runPage, type RunDeps } from './runs';

// What the Rovo agent may report (ARCHITECTURE §8): the page view's data, with its permissions.

const PAGE = '2002';
const SITE = 'https://example.atlassian.net';

const jira: RemediationJira = {
  issueTypeFor: () => Promise.resolve('10001'),
  createIssue: () => Promise.resolve({ id: '20001', key: 'OPS-1' }),
  findByLabel: () => Promise.resolve(undefined),
  addWatcher: () => Promise.resolve(),
};

const withSite = (access: PageAccess): PageAccess => ({ ...access, siteUrl: () => Promise.resolve(SITE) });

/** The first demo test passed on version 1 and regressed on version 2 (edited by mallory). */
async function regressed() {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const now = fakeClock();
  const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const runs: RunDeps = { store, pages, now };
  const t = PAYMENTS_TESTS[0];
  if (!t) throw new Error('no demo test');
  const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, t);
  await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  await runPage(runs, PAGE, 'EVENT');
  pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
  await runPage(runs, PAGE, 'EVENT');
  return { store, pages, runs, authoring, testId: draft.testId, title: t.title };
}

type Report = Awaited<ReturnType<typeof runbookReport>> & {
  tests: Record<string, unknown>[];
};
const report = async (authoring: AuthoringDeps, access: PageAccess, focus?: string): Promise<Report> =>
  (await runbookReport(authoring, access, PAGE, focus)) as Report;

describe('runbookReport', () => {
  test('reports a current regression with its checks, correction and verified version, never the editor', async () => {
    const { authoring, title } = await regressed();
    const r = await report(authoring, withSite(fakeAccess('erin', { version: 2 })));
    expect(r).toMatchObject({
      ok: true,
      runbook: {
        pageId: PAGE,
        title: 'Payments recovery',
        link: `${SITE}/wiki/pages/viewpage.action?pageId=${PAGE}`,
      },
      freshness: 'CURRENT',
      checkedVersion: 2,
      currentVersion: 2,
      health: { fail: 1, regressions: 1 },
    });
    expect(r.coverageNote).toMatch(/not show that the infrastructure/);
    const [regression] = r.tests;
    expect(regression).toMatchObject({
      title,
      outcome: 'FAIL',
      transition: 'REGRESSED',
      lastPassingVersion: 1,
      stoppedPassing: expect.stringMatching(/version: 2/) as unknown,
    });
    const [check] = regression?.failedChecks as Record<string, string>[];
    expect(check?.meaning).toBeTruthy();
    expect(check?.correction).toContain(check?.check ?? '?');
    expect(JSON.stringify(r)).not.toContain('mallory');
  });

  test('says results are stale and withholds page evidence when the user sees another version', async () => {
    const { authoring } = await regressed();
    const r = await report(authoring, fakeAccess('erin', { version: 3 }));
    expect(r.freshness).toBe('STALE');
    expect(r.freshnessNote).toMatch(/version 2, but the page is now at version 3/);
    expect(JSON.stringify(r)).not.toMatch(/pageEvidence|pageDetail/);
  });

  test('shows the remediation ticket only to users who can browse it', async () => {
    const { authoring, store, testId } = await regressed();
    const editor = fakeAccess('erin', { version: 2, incidents: ['20001'] });
    await createRemediation(
      { store, pages: authoring.pages, now: authoring.now },
      editor,
      jira,
      PAGE,
      { testId, projectKey: 'OPS', shareWithProject: true },
      SITE,
    );
    const allowed = await report(authoring, withSite(editor));
    expect(allowed.tests[0]?.remediation).toMatchObject({
      status: 'OPEN',
      ticket: { key: 'OPS-1', link: `${SITE}/browse/OPS-1` },
    });
    const other = await report(authoring, fakeAccess('olga', { version: 2 }));
    expect(other.tests[0]?.remediation).toMatchObject({ status: 'OPEN' });
    expect(JSON.stringify(other)).not.toContain('OPS-1');
  });

  test('refuses a page the user cannot view', async () => {
    const { authoring } = await regressed();
    await expect(report(authoring, fakeAccess('eve', { view: false }))).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
  });

  test('focuses on one test by title words and keeps passing tests brief', async () => {
    const { authoring, title } = await regressed();
    const r = await report(authoring, fakeAccess('erin', { version: 2 }), 'queue drain');
    expect(r.tests).toHaveLength(1);
    expect(r.tests[0]).toMatchObject({ title });
  });
});

describe('findRunbook', () => {
  const runbook = (pageId: string, title: string): Runbook => ({
    pageId,
    spaceId: '100',
    title,
    suiteRevision: 'r',
    suiteSeq: 0,
    latestRunOrder: '0',
    health: { pass: 0, fail: 0, review: 0, total: 0 },
    status: 'ACTIVE',
    createdAt: 'x',
    updatedAt: 'x',
    epoch: 0,
  });

  async function stored(): Promise<MemoryStore> {
    const store = new MemoryStore();
    await store.createRunbook(runbook('11', 'Payments recovery'));
    await store.createRunbook(runbook('12', 'Database failover'));
    await store.createRunbook(runbook('13', 'Payments secret rotation'));
    return store;
  }

  test('matches title words among runbooks the user can view', async () => {
    const store = await stored();
    expect(await findRunbook(store, fakeAccess('u'), 'is our payments recovery runbook healthy')).toEqual({
      pageId: '11',
    });
    const hidden: PageAccess = { ...fakeAccess('u'), canView: (id) => Promise.resolve(id !== '11') };
    // The page the user cannot view is never matched; the best visible match is.
    expect(await findRunbook(store, hidden, 'payments recovery')).toEqual({ pageId: '13' });
  });

  test('takes a page link as given and lists candidates when the name is ambiguous', async () => {
    const store = await stored();
    expect(await findRunbook(store, fakeAccess('u'), `${SITE}/wiki/spaces/OPS/pages/12/Database`)).toEqual({
      pageId: '12',
    });
    const ambiguous = await findRunbook(store, fakeAccess('u'), 'payments');
    expect('candidates' in ambiguous && ambiguous.candidates.map((c) => c.pageId)).toEqual(['11', '13']);
  });
});

describe('previewDraft', () => {
  test('evaluates a draft on the current page without returning page text', async () => {
    const { authoring, pages, store } = await regressed();
    const t = PAYMENTS_TESTS[0];
    if (!t) throw new Error('no demo test');
    const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, { ...t, title: 'Again' });
    const head = store.testCases.get(draft.testId);
    if (!head) throw new Error('no draft');
    const preview = await previewDraft(pages, head);
    expect(preview).toMatchObject({ pageVersion: 2, outcome: 'FAIL' });
    expect(JSON.stringify(preview)).not.toMatch(/snippet|matched/);
  });
});
