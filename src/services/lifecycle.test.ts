import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import type { PageAccess } from './confluence';
import { approveTest, createDraft, pageState, type AuthoringDeps } from './authoring';
import { bylineProperties } from './byline';
import { runbookReport } from './insight';
import { createRemediation, remediationKey, withRemediations, type RemediationJira } from './remediation';
import { runPage, type RunDeps } from './runs';

// Regression lifecycles that cross missed or interrupted events (release acceptance).

const PAGE = '2002';
const SITE = 'https://example.atlassian.net';
const { v1, v2, v3 } = PAYMENTS_VERSIONS;
/** The primary-database test fails on this content, and needs review on `v3`'s conditional wording. */
const restartsPrimary: unknown = JSON.parse(
  JSON.stringify(v3).replace('If needed, restart the primary database.', 'Restart the primary database.'),
);

const jira: RemediationJira = {
  issueTypeFor: () => Promise.resolve('10001'),
  createIssue: () => Promise.resolve({ id: '20001', key: 'BLK-7' }),
  findByLabel: () => Promise.resolve(undefined),
  addWatcher: () => Promise.resolve(),
};

async function setup(testIndex: number) {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(v1, 'alice');
  const now = fakeClock();
  const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const runs: RunDeps = { store, pages, now };
  const t = PAYMENTS_TESTS[testIndex];
  if (!t) throw new Error('no demo test');
  const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, t);
  await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  await runPage(runs, PAGE, 'EVENT');
  const ticket = (version: number) =>
    createRemediation(
      { store, pages, now },
      fakeAccess('erin', { version, incidents: ['20001'] }),
      jira,
      PAGE,
      { testId: draft.testId, projectKey: 'BLK', shareWithProject: true },
      SITE,
    );
  return { store, pages, runs, authoring, testId: draft.testId, ticket, now };
}

const viewer = (version: number): PageAccess =>
  fakeAccess('vic', { edit: false, version, incidents: ['20001'] });

describe('interrupted publication', () => {
  test('a stored run of replaced content is neither published nor allowed to resolve a ticket', async () => {
    const { store, pages, runs, authoring, testId, ticket } = await setup(0);
    pages.publish(v2, 'mallory'); // v2 fails
    await runPage(runs, PAGE, 'EVENT');
    await ticket(2);
    const key = remediationKey(PAGE, testId, 1);
    expect(store.remediations.get(key)).toMatchObject({ status: 'OPEN' });

    // v3 passes and its run is stored, but publishing it is interrupted.
    pages.publish(v1, 'alice');
    const failingWrites = new Proxy(store, {
      get: (target, prop, receiver) =>
        prop === 'replaceRunbook'
          ? () => Promise.reject(new Error('interrupted'))
          : (Reflect.get(target, prop, receiver) as unknown),
    });
    await expect(runPage({ ...runs, store: failingWrites }, PAGE, 'EVENT')).rejects.toThrow('interrupted');
    const obsolete = [...store.runs.values()].find((r) => r.pageVersion === 3);
    expect(obsolete?.results[0]?.outcome).toBe('PASS');
    expect(store.runbooks.get(PAGE)?.latestRunKey).not.toBe(obsolete?.runKey);

    // Version 4 is a failing edit; deleting the historical version 3 renumbers it to 3.
    pages.publish(v2, 'trent');
    pages.deleteVersion(3);
    expect(pages.versions).toHaveLength(3);

    // The first retry must not reuse the stored PASS.
    const first = await runPage(runs, PAGE, 'EVENT');
    expect(first.kind).toBe('RAN');
    if (first.kind === 'RAN') expect(first.run.results[0]?.outcome).toBe('FAIL');
    const runbook = store.runbooks.get(PAGE);
    expect(runbook?.latestRunKey).not.toBe(obsolete?.runKey);
    expect(runbook?.health).toMatchObject({ pass: 0, fail: 1 });
    expect(store.remediations.get(key)).toMatchObject({ status: 'OPEN' });
    expect(store.remediations.get(key)?.resolvedVersion).toBeUndefined();
    expect(await bylineProperties(store, pages, fakeAccess('alice', { version: 3 }), PAGE)).toMatchObject({
      title: 'Tests 0/1',
      icon: 'resource:ui;byline/fail.svg',
    });
    const state = await withRemediations(
      { store, pages, now: runs.now },
      viewer(3),
      await pageState(authoring, viewer(3), PAGE),
    );
    expect(state.latestRun).toMatchObject({ current: true, summary: { pass: 0, fail: 1 } });

    // A second retry changes nothing.
    expect((await runPage(runs, PAGE, 'EVENT')).kind).toBe('EXISTING');
    expect(store.remediations.get(key)).toMatchObject({ status: 'OPEN' });
  });

  test('a cached pass is not shown by the byline once its version number holds failing content', async () => {
    const { store, pages } = await setup(0);
    pages.publish(v2, 'mallory');
    pages.deleteVersion(1);
    expect(await bylineProperties(store, pages, fakeAccess('alice', { version: 1 }), PAGE)).toMatchObject({
      title: 'Tests pending',
    });
  });
});

describe('a missed recovery followed by REVIEW_REQUIRED', () => {
  test('resolves the ticket at the verified recovery and keeps it off the later episode and Rovo', async () => {
    const { store, pages, runs, authoring, testId, ticket, now } = await setup(5);
    pages.publish(restartsPrimary, 'mallory'); // v2: FAIL, ticket opened
    await runPage(runs, PAGE, 'EVENT');
    await ticket(2);
    const key = remediationKey(PAGE, testId, 1);
    expect(store.remediations.get(key)).toMatchObject({ status: 'OPEN', pageVersion: 2 });

    pages.publish(v1, 'alice'); // v3: PASS, event missed
    pages.publish(v3, 'trent'); // v4: REVIEW_REQUIRED
    await runPage(runs, PAGE, 'EVENT');
    const reviewed = store.runs.get(store.runbooks.get(PAGE)?.latestRunKey ?? '');
    expect(reviewed?.results[0]).toMatchObject({ outcome: 'REVIEW_REQUIRED', lastPassingVersion: 3 });
    expect(store.remediations.get(key)).toMatchObject({ status: 'DONE', resolvedVersion: 3 });

    pages.publish(v1, 'alice'); // v5: PASS
    await runPage(runs, PAGE, 'EVENT');
    expect(store.remediations.get(key)).toMatchObject({ status: 'DONE', resolvedVersion: 3 });

    const access = viewer(5);
    const state = await withRemediations(
      { store, pages, now },
      access,
      await pageState(authoring, access, PAGE),
    );
    expect(state.latestRun?.results[0]).toMatchObject({ outcome: 'PASS' });
    expect(state.latestRun?.results[0]?.remediation).toBeUndefined();
    const rovo = await runbookReport(
      authoring,
      fakeAccess('olga', { version: 5, incidents: ['20001'] }),
      PAGE,
    );
    expect(JSON.stringify(rovo)).not.toContain('BLK-7');
    expect(JSON.stringify(rovo)).not.toContain('RESOLVED');
  });
});
