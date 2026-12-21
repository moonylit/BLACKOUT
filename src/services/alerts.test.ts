import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import { alertsView, openAlertTickets, setAlerts } from './alerts';
import { approveTest, createDraft, pageState, type AuthoringDeps } from './authoring';
import { ServiceError } from './errors';
import {
  createRemediation,
  remediationKey,
  STALE_CLAIM_MS,
  withRemediations,
  type NewIssue,
  type RemediationJira,
} from './remediation';
import { runPage, type RunDeps } from './runs';

// Break alerts (D-037): an opted-in runbook opens its remediation ticket as the app when a run
// shows a confirmed regression, once per episode, with the test's approver and creator watching.

const PAGE = '2002';
const SITE = 'https://example.atlassian.net';

function fakeJira(options: { canCreate?: boolean; failCreate?: boolean; failWatchers?: boolean } = {}) {
  const created: NewIssue[] = [];
  const watchers: [string, string][] = [];
  const jira: RemediationJira = {
    issueTypeFor: (projectKey) =>
      options.canCreate === false
        ? Promise.reject(new ServiceError('FORBIDDEN', `No create permission in ${projectKey}.`))
        : Promise.resolve('10001'),
    createIssue: (issue) => {
      if (options.failCreate) return Promise.reject(new ServiceError('INVALID', 'Jira rejected it.'));
      created.push(issue);
      return Promise.resolve({ id: String(20000 + created.length), key: `OPS-${String(created.length)}` });
    },
    findByLabel: (label) => {
      const index = created.findIndex((i) => i.labels.includes(label));
      return Promise.resolve(
        index < 0 ? undefined : { id: String(20001 + index), key: `OPS-${String(index + 1)}` },
      );
    },
    addWatcher: (key, accountId) => {
      if (options.failWatchers) return Promise.reject(new ServiceError('FORBIDDEN', 'No.'));
      watchers.push([key, accountId]);
      return Promise.resolve();
    },
  };
  return { jira, created, watchers };
}

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ServiceError ? error.code : 'UNEXPECTED';
  }
};

/** A page whose drain test (created by alice, approved by bob) passes on version 1. */
async function approvedPage(app: RemediationJira) {
  const store = new MemoryStore();
  const pages = new FakePages(PAGE);
  pages.publish(PAYMENTS_VERSIONS.v1, 'alice');
  const now = fakeClock();
  const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
  const runs: RunDeps = { store, pages, now, alertJira: app };
  const t = PAYMENTS_TESTS[0];
  if (!t) throw new Error('no demo test');
  const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, t);
  await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
  await runPage(runs, PAGE, 'EVENT');
  const deps = { store, pages, now };
  const turnOn = (user = fakeJira().jira) =>
    setAlerts(
      deps,
      fakeAccess('erin'),
      user,
      app,
      PAGE,
      { enabled: true, projectKey: 'OPS', shareWithProject: true },
      SITE,
    );
  const regress = async () => {
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    await runPage(runs, PAGE, 'EVENT');
  };
  return { store, pages, runs, deps, turnOn, regress, testId: draft.testId };
}

describe('turning alerts on', () => {
  test('needs edit rights, and the user and the app able to create issues in the project', async () => {
    const app = fakeJira();
    const { deps, store } = await approvedPage(app.jira);
    const on = { enabled: true, projectKey: 'OPS', shareWithProject: true };
    const viewer = fakeAccess('vic', { edit: false });
    expect(await code(setAlerts(deps, viewer, app.jira, app.jira, PAGE, on))).toBe('FORBIDDEN');
    const userBlocked = fakeJira({ canCreate: false }).jira;
    expect(await code(setAlerts(deps, fakeAccess('erin'), userBlocked, app.jira, PAGE, on))).toBe(
      'FORBIDDEN',
    );
    const appBlocked = fakeJira({ canCreate: false }).jira;
    expect(await code(setAlerts(deps, fakeAccess('erin'), app.jira, appBlocked, PAGE, on))).toBe('INVALID');
    expect(
      await code(
        setAlerts(deps, fakeAccess('erin'), app.jira, app.jira, PAGE, { ...on, shareWithProject: false }),
      ),
    ).toBe('INVALID');
    expect(store.alerts.size).toBe(0);
  });

  test('stores no account, and anyone who can view the page sees that alerts are on', async () => {
    const app = fakeJira();
    const { store, turnOn } = await approvedPage(app.jira);
    expect(await turnOn()).toEqual({ enabled: true, projectKey: 'OPS', canChange: true });
    expect(JSON.stringify(store.alerts.get(PAGE))).not.toContain('erin');
    expect(await alertsView({ store }, fakeAccess('vic', { edit: false }), PAGE)).toEqual({
      enabled: true,
      projectKey: 'OPS',
      canChange: false,
    });
    expect(await code(alertsView({ store }, fakeAccess('eve', { view: false }), PAGE))).toBe('FORBIDDEN');
  });

  test('can be turned off by any editor', async () => {
    const app = fakeJira();
    const { deps, store, turnOn, regress } = await approvedPage(app.jira);
    await turnOn();
    await setAlerts(deps, fakeAccess('frank'), app.jira, app.jira, PAGE, { enabled: false });
    expect(store.alerts.size).toBe(0);
    await regress();
    expect(app.created).toHaveLength(0);
  });
});

describe('alert tickets', () => {
  test('nothing is opened for a runbook without alerts', async () => {
    const app = fakeJira();
    const { regress } = await approvedPage(app.jira);
    await regress();
    expect(app.created).toHaveLength(0);
  });

  test('a regression opens one ticket as the app, watched by the approver and the creator', async () => {
    const app = fakeJira();
    const { store, runs, deps, turnOn, regress, testId } = await approvedPage(app.jira);
    await turnOn();
    await regress();
    expect(app.created).toHaveLength(1);
    expect(app.created[0]?.projectKey).toBe('OPS');
    expect(app.watchers).toEqual([
      ['OPS-1', 'bob'],
      ['OPS-1', 'alice'],
    ]);
    // Later runs and the manual button find the same ticket.
    await runPage(runs, PAGE, 'RECONCILE');
    expect(app.created).toHaveLength(1);
    const editor = fakeAccess('erin', { version: 2, incidents: ['20001'] });
    expect(
      await createRemediation(deps, editor, app.jira, PAGE, {
        testId,
        projectKey: 'OPS',
        shareWithProject: true,
      }),
    ).toMatchObject({ status: 'OPEN', issueKey: 'OPS-1', created: false });
    const record = [...(await store.listRemediations(PAGE))][0];
    expect(record?.claimedBy).toBeUndefined();
  });

  test('a test that never passed opens nothing', async () => {
    const app = fakeJira();
    const store = new MemoryStore();
    const pages = new FakePages(PAGE);
    pages.publish(PAYMENTS_VERSIONS.v2, 'alice');
    const now = fakeClock();
    const authoring: AuthoringDeps = { store, pages, now, newTestId: fakeIds() };
    const t = PAYMENTS_TESTS[0];
    if (!t) throw new Error('no demo test');
    const draft = await createDraft(authoring, fakeAccess('alice'), PAGE, t);
    await approveTest(authoring, fakeAccess('bob'), { testId: draft.testId, publishToPageAudience: true });
    await store.putAlertSetting({ pageId: PAGE, projectKey: 'OPS', enabledAt: now() });
    await runPage({ store, pages, now, alertJira: app.jira }, PAGE, 'EVENT');
    expect(app.created).toHaveLength(0);
  });

  test('when the app cannot create issues, editors see why and the button stays', async () => {
    const app = fakeJira();
    const blocked = fakeJira({ canCreate: false });
    const { store, pages, deps, turnOn } = await approvedPage(app.jira);
    await turnOn();
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    await runPage({ ...deps, alertJira: blocked.jira }, PAGE, 'EVENT');
    expect(blocked.created).toHaveLength(0);
    expect((await alertsView({ store }, fakeAccess('erin'), PAGE)).lastFailure).toMatchObject({
      reason: 'NO_PROJECT_ACCESS',
    });
    expect(
      (await alertsView({ store }, fakeAccess('vic', { edit: false }), PAGE)).lastFailure,
    ).toBeUndefined();
    const view = await withRemediations(
      deps,
      fakeAccess('erin', { version: 2 }),
      await pageState({ ...deps, newTestId: fakeIds() }, fakeAccess('erin', { version: 2 }), PAGE),
    );
    expect(view.latestRun?.results[0]?.remediation).toBeUndefined();
  });

  test('a refused ticket is marked failed so the button is offered, and is not retried', async () => {
    const failing = fakeJira({ failCreate: true });
    const { store, runs, turnOn, regress } = await approvedPage(failing.jira);
    await turnOn();
    await regress();
    const [record] = await store.listRemediations(PAGE);
    expect(record?.status).toBe('FAILED');
    expect((await store.getAlertSetting(PAGE))?.lastFailure?.reason).toBe('CREATE_FAILED');
    await runPage(runs, PAGE, 'RECONCILE');
    expect(await store.listRemediations(PAGE)).toHaveLength(1);
  });

  test('a ticket whose watchers Jira refuses is still opened, and editors are told', async () => {
    const app = fakeJira({ failWatchers: true });
    const { store, turnOn, regress } = await approvedPage(app.jira);
    await turnOn();
    await regress();
    expect(app.created).toHaveLength(1);
    expect((await store.getAlertSetting(PAGE))?.lastFailure?.reason).toBe('WATCHERS_FAILED');
  });

  test('an unfinished alert claim is settled by a later run', async () => {
    const app = fakeJira();
    const { store, deps, turnOn, regress, testId } = await approvedPage(app.jira);
    await regress();
    await turnOn();
    const run = store.runs.get(store.runbooks.get(PAGE)?.latestRunKey ?? '');
    if (!run) throw new Error('no run');
    const lastPassing = run.results[0]?.lastPassingVersion ?? 1;
    const longAgo = new Date(Date.parse(deps.now()) - STALE_CLAIM_MS - 1000).toISOString();
    await store.createRemediation({
      dedupeKey: remediationKey(PAGE, testId, lastPassing),
      pageId: PAGE,
      testId,
      status: 'CLAIMED',
      projectKey: 'OPS',
      pageVersion: run.pageVersion,
      lastPassingVersion: lastPassing,
      claimedAt: longAgo,
      updatedAt: longAgo,
    });
    expect(await openAlertTickets(deps, app.jira, run)).toBe(0);
    expect((await store.listRemediations(PAGE))[0]?.status).toBe('FAILED');
  });
});
