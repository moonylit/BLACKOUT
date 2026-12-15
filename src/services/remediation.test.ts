import { describe, expect, test } from 'vitest';
import { FakePages, MemoryStore, fakeAccess, fakeClock, fakeIds } from '../../test/fakes/memoryStore';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import type { PageState, TestRun } from '../domain/records';
import { approveTest, createDraft, pageState, type AuthoringDeps } from './authoring';
import { ServiceError, TransientError } from './errors';
import {
  createRemediation,
  remediationKey,
  STALE_CLAIM_MS,
  withRemediations,
  type NewIssue,
  type RemediationJira,
} from './remediation';
import { runPage, type RunDeps } from './runs';

const PAGE = '2002';
const SITE = 'https://example.atlassian.net';

/** A Jira double that records created issues and answers label searches from them. */
function fakeJira(options: { canCreate?: boolean; failCreate?: boolean } = {}) {
  const created: NewIssue[] = [];
  const jira: RemediationJira = {
    issueTypeFor: (projectKey) =>
      options.canCreate === false
        ? Promise.reject(new ServiceError('FORBIDDEN', `No create permission in ${projectKey}.`))
        : Promise.resolve('10001'),
    createIssue: async (issue) => {
      await Promise.resolve(); // let concurrent requests interleave
      if (options.failCreate) throw new ServiceError('INVALID', 'Jira rejected the request.');
      created.push(issue);
      return { id: String(20000 + created.length), key: `OPS-${String(created.length)}` };
    },
    findByLabel: (label) => {
      const index = created.findIndex((i) => i.labels.includes(label));
      return Promise.resolve(
        index < 0 ? undefined : { id: String(20001 + index), key: `OPS-${String(index + 1)}` },
      );
    },
  };
  return { jira, created };
}

/** A page whose first demo test passed on version 1 and regressed on version 2 (edited by mallory). */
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
  const deps = { store, now };
  const editor = fakeAccess('erin', { version: 2, incidents: ['20001', '20002'] });
  const input = { testId: draft.testId, projectKey: 'OPS', shareWithProject: true };
  return { store, pages, runs, deps, editor, input, testId: draft.testId, authoring };
}

const code = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise;
    return 'OK';
  } catch (error) {
    return error instanceof ServiceError ? error.code : 'UNEXPECTED';
  }
};

const latestRun = (store: MemoryStore): TestRun => {
  const run = store.runs.get(store.runbooks.get(PAGE)?.latestRunKey ?? '');
  if (!run) throw new Error('no run');
  return run;
};

describe('createRemediation', () => {
  test('creates one ticket with the failed requirement, verified evidence, link and correction', async () => {
    const { store, deps, editor, input, testId } = await regressed();
    const { jira, created } = fakeJira();
    const outcome = await createRemediation(deps, editor, jira, PAGE, input, SITE);
    expect(outcome).toEqual({ status: 'OPEN', issueKey: 'OPS-1', created: true });

    expect(created).toHaveLength(1);
    const issue = created[0];
    if (!issue) throw new Error('no issue');
    const key = remediationKey(PAGE, testId, 1);
    expect(issue.projectKey).toBe('OPS');
    expect(issue.labels).toContain(`blackout-${key.slice(0, 12)}`);
    expect(issue.summary).toContain(PAYMENTS_TESTS[0]?.title);
    const text = JSON.stringify(issue.description);
    expect(text).toContain(PAYMENTS_TESTS[0]?.procedure);
    expect(text).toContain('NOT_FOUND');
    expect(text).toContain('version 2');
    expect(text).toContain('Last passed on page version 1');
    expect(text).toContain(`${SITE}/wiki/pages/viewpage.action?pageId=${PAGE}&pageVersion=2`);
    expect(text).toContain('Recommended correction');
    // Never the editor, page snippets or anything else read from the page or incidents.
    expect(text).not.toContain('mallory');
    const evidence = latestRun(store).results.flatMap((r) =>
      r.assertions.flatMap((a) => [...a.matched, ...a.negated]),
    );
    for (const ref of evidence) expect(text).not.toContain(ref.snippet);
    expect(issue.description).toMatchObject({ type: 'doc', version: 1 });

    expect(store.remediations.get(key)).toMatchObject({
      status: 'OPEN',
      issueKey: 'OPS-1',
      pageVersion: 2,
      lastPassingVersion: 1,
    });
  });

  test('repeated and concurrent clicks create exactly one ticket per regression episode', async () => {
    const { deps, editor, input } = await regressed();
    const { jira, created } = fakeJira();
    const concurrent = await Promise.all(
      Array.from({ length: 5 }, () => createRemediation(deps, editor, jira, PAGE, input, SITE)),
    );
    expect(concurrent.filter((o) => o.created)).toHaveLength(1);
    expect(concurrent.every((o) => o.status === 'OPEN' || o.status === 'PENDING')).toBe(true);
    for (let i = 0; i < 10; i += 1) {
      expect(await createRemediation(deps, editor, jira, PAGE, input, SITE)).toEqual({
        status: 'OPEN',
        issueKey: 'OPS-1',
        pageVersion: 2,
        created: false,
      });
    }
    // An editor who cannot browse the ticket in Jira is told it exists, not its key.
    const blind = fakeAccess('eve', { version: 2 });
    expect(await createRemediation(deps, blind, jira, PAGE, input, SITE)).toEqual({
      status: 'OPEN',
      pageVersion: 2,
      created: false,
    });
    expect(created).toHaveLength(1);
  });

  test('REVIEW REQUIRED, passing and never-passing results never create a ticket', async () => {
    const { store, deps, editor, input } = await regressed();
    const { jira, created } = fakeJira();
    const run = latestRun(store);
    const result = run.results[0];
    if (!result) throw new Error('no result');
    for (const changed of [
      { ...result, outcome: 'REVIEW_REQUIRED' as const, transition: 'NEEDS_REVIEW' as const },
      { ...result, outcome: 'PASS' as const, transition: 'FIXED' as const },
      { ...result, lastPassingVersion: undefined },
    ]) {
      store.runs.set(run.runKey, { ...run, results: [changed] });
      expect(await code(createRemediation(deps, editor, jira, PAGE, input, SITE))).toBe('CONFLICT');
    }
    expect(created).toHaveLength(0);
    expect(store.remediations.size).toBe(0);
  });

  test('revalidates: stale results, another page, non-editors and unconfirmed sharing are refused', async () => {
    const { pages, deps, input } = await regressed();
    const { jira, created } = fakeJira();
    // The user views a newer version than the one the published run checked.
    pages.publish(PAYMENTS_VERSIONS.v2, 'mallory');
    const newer = fakeAccess('erin', { version: 3 });
    expect(await code(createRemediation(deps, newer, jira, PAGE, input, SITE))).toBe('CONFLICT');
    const editor = fakeAccess('erin', { version: 2 });
    expect(await code(createRemediation(deps, editor, jira, '9999', input, SITE))).toBe('INVALID');
    const viewer = fakeAccess('vic', { edit: false, version: 2 });
    expect(await code(createRemediation(deps, viewer, jira, PAGE, input, SITE))).toBe('FORBIDDEN');
    const unconfirmed = { ...input, shareWithProject: false };
    expect(await code(createRemediation(deps, editor, jira, PAGE, unconfirmed, SITE))).toBe('INVALID');
    expect(created).toHaveLength(0);
  });

  test('a project the user cannot create issues in is refused before anything is claimed', async () => {
    const { store, deps, editor, input } = await regressed();
    const { jira, created } = fakeJira({ canCreate: false });
    expect(await code(createRemediation(deps, editor, jira, PAGE, input, SITE))).toBe('FORBIDDEN');
    expect(created).toHaveLength(0);
    expect(store.remediations.size).toBe(0);
  });

  test('a failed creation can be retried, and an issue Jira created anyway is found by its label', async () => {
    const { store, deps, editor, input, testId } = await regressed();
    const key = remediationKey(PAGE, testId, 1);
    const failing = fakeJira({ failCreate: true });
    expect(await code(createRemediation(deps, editor, failing.jira, PAGE, input, SITE))).toBe('INVALID');
    expect(store.remediations.get(key)?.status).toBe('FAILED');

    const working = fakeJira();
    expect(await createRemediation(deps, editor, working.jira, PAGE, input, SITE)).toMatchObject({
      status: 'OPEN',
      created: true,
    });
    // The record is lost before OPEN was written: the label search finds the ticket.
    const record = store.remediations.get(key);
    if (!record) throw new Error('no record');
    store.remediations.set(key, { ...record, status: 'FAILED' });
    expect(await createRemediation(deps, editor, working.jira, PAGE, input, SITE)).toEqual({
      status: 'OPEN',
      issueKey: 'OPS-1',
      created: false,
    });
    expect(working.created).toHaveLength(1);
  });

  test('a fresh claim is reported as pending; a stale one is taken over only if no ticket exists', async () => {
    const { store, deps, editor, input, testId, authoring } = await regressed();
    const key = remediationKey(PAGE, testId, 1);
    const claimedAt = deps.now();
    store.remediations.set(key, {
      dedupeKey: key,
      pageId: PAGE,
      testId,
      status: 'CLAIMED',
      projectKey: 'OPS',
      pageVersion: 2,
      lastPassingVersion: 1,
      claimedAt,
      claimedBy: 'erin',
      updatedAt: claimedAt,
    });
    const { jira, created } = fakeJira();
    expect(await createRemediation(deps, editor, jira, PAGE, input, SITE)).toEqual({
      status: 'PENDING',
      pageVersion: 2,
      created: false,
    });
    const later = {
      ...deps,
      now: () => new Date(Date.parse(claimedAt) + STALE_CLAIM_MS + 1000).toISOString(),
    };
    // A stale claim is not shown as pending, so the button comes back.
    const view = await withRemediations(later, editor, await pageState(authoring, editor, PAGE));
    expect(view.latestRun?.results[0]?.remediation).toBeUndefined();
    expect(await createRemediation(later, editor, jira, PAGE, input, SITE)).toMatchObject({
      status: 'OPEN',
      created: true,
    });
    expect(created).toHaveLength(1);
  });

  test('an unfinished attempt blocks other editors, even those who cannot see its ticket', async () => {
    const { store, deps, editor, input, testId, authoring } = await regressed();
    const key = remediationKey(PAGE, testId, 1);
    const { jira, created } = fakeJira();
    // Jira creates the ticket but the answer never arrives: nobody knows whether it exists.
    const lost: RemediationJira = {
      ...jira,
      createIssue: async (issue) => {
        await jira.createIssue(issue);
        throw new TransientError(502);
      },
    };
    await expect(createRemediation(deps, editor, lost, PAGE, input, SITE)).rejects.toBeInstanceOf(
      TransientError,
    );
    expect(store.remediations.get(key)).toMatchObject({ status: 'CLAIMED', claimedBy: 'erin' });

    const later = {
      ...deps,
      now: () => new Date(Date.parse(deps.now()) + STALE_CLAIM_MS).toISOString(),
    };
    const blind = fakeAccess('eve', { version: 2 });
    const cannotSee: RemediationJira = { ...jira, findByLabel: () => Promise.resolve(undefined) };
    expect(await createRemediation(later, blind, cannotSee, PAGE, input, SITE)).toEqual({
      status: 'UNCONFIRMED',
      created: false,
    });
    const view = await withRemediations(later, blind, await pageState(authoring, blind, PAGE));
    expect(view.latestRun?.results[0]?.remediation).toEqual({ status: 'UNCONFIRMED' });

    // The person who started it finds the ticket.
    expect(await createRemediation(later, editor, jira, PAGE, input, SITE)).toEqual({
      status: 'OPEN',
      issueKey: 'OPS-1',
      created: false,
    });
    expect(created).toHaveLength(1);
  });
});

describe('resolution and the page view', () => {
  test('a corrected runbook resolves the regression without touching Jira; a recurrence gets a new ticket', async () => {
    const { store, pages, runs, deps, editor, input, testId, authoring } = await regressed();
    const { jira, created } = fakeJira();
    await createRemediation(deps, editor, jira, PAGE, input, SITE);
    const shown = async (version: number): Promise<PageState> => {
      const access = fakeAccess('vic', { edit: false, version, incidents: ['20001', '20002'] });
      return withRemediations(deps, access, await pageState(authoring, access, PAGE));
    };
    expect((await shown(2)).latestRun?.results[0]?.remediation).toEqual({
      status: 'OPEN',
      issueKey: 'OPS-1',
      pageVersion: 2,
    });

    pages.publish(PAYMENTS_VERSIONS.v1, 'alice'); // v3: the drain step is back
    await runPage(runs, PAGE, 'EVENT');
    const first = store.remediations.get(remediationKey(PAGE, testId, 1));
    expect(first).toMatchObject({ status: 'DONE', resolvedVersion: 3, issueKey: 'OPS-1' });
    expect((await shown(3)).latestRun?.results[0]?.remediation).toEqual({
      status: 'RESOLVED',
      issueKey: 'OPS-1',
      pageVersion: 2,
      resolvedVersion: 3,
    });

    pages.publish(PAYMENTS_VERSIONS.v2, 'trent'); // v4: broken again, a new episode
    await runPage(runs, PAGE, 'EVENT');
    const again = fakeAccess('erin', { version: 4 });
    expect(await createRemediation(deps, again, jira, PAGE, input, SITE)).toMatchObject({
      issueKey: 'OPS-2',
      created: true,
    });
    expect(created).toHaveLength(2);
  });

  test('the ticket key is shown only to users who can browse it in Jira', async () => {
    const { deps, editor, input, authoring } = await regressed();
    await createRemediation(deps, editor, fakeJira().jira, PAGE, input, SITE);
    const access = fakeAccess('vic', { edit: false, version: 2, incidents: [] });
    const state = await withRemediations(deps, access, await pageState(authoring, access, PAGE));
    expect(state.latestRun?.results[0]?.remediation).toEqual({
      status: 'OPEN',
      pageVersion: 2,
    });
  });

  test('a ticket keeps the version it was created for when a later episode recovers without one', async () => {
    const { pages, runs, deps, editor, input, authoring } = await regressed();
    await createRemediation(deps, editor, fakeJira().jira, PAGE, input, SITE);
    const { v1, v2 } = PAYMENTS_VERSIONS;
    for (const content of [v1, v2]) {
      pages.publish(content, 'alice');
      await runPage(runs, PAGE, 'EVENT');
    }
    const shown = async (version: number) => {
      const access = fakeAccess('vic', { edit: false, version, incidents: ['20001'] });
      const state = await withRemediations(deps, access, await pageState(authoring, access, PAGE));
      return state.latestRun?.results[0]?.remediation;
    };
    // v4 failed again: the earlier ticket is not this regression's.
    expect(await shown(4)).toBeUndefined();

    pages.publish(v1, 'alice'); // v5 recovers with no ticket of its own
    await runPage(runs, PAGE, 'EVENT');
    expect(await shown(5)).toEqual({
      status: 'RESOLVED',
      issueKey: 'OPS-1',
      pageVersion: 2,
      resolvedVersion: 3,
    });
  });
});
