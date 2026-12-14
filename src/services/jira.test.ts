import { describe, expect, test, vi } from 'vitest';
import { DEMO_INCIDENTS, DEMO_LABEL } from '../demo/incidents';

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({}) },
  route: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
}));

const { createDemoIncidents, listResolvedIncidents, readIncident, remediationJira } = await import('./jira');
const { ServiceError } = await import('./errors');

type Handler = (body: unknown) => { status: number; body?: unknown };

/** A Jira double that answers by "METHOD path-prefix" and records every request. */
function fakeJira(routes: Record<string, Handler>) {
  const calls: string[] = [];
  const requester = {
    requestJira: (path: string, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? 'GET';
      calls.push(`${method} ${path}`);
      const match = Object.keys(routes)
        .filter((k) => `${method} ${path}`.startsWith(k))
        .sort((a, b) => b.length - a.length)[0];
      const answer = match
        ? routes[match]?.(init?.body ? JSON.parse(init.body) : undefined)
        : { status: 404 };
      return Promise.resolve(
        new Response(answer?.body === undefined ? null : JSON.stringify(answer.body), {
          status: answer?.status ?? 500,
        }),
      );
    },
  };
  return { requester: requester as never, calls };
}

const issue = (fields: Record<string, unknown>) => ({
  id: '10021',
  key: 'BLK-21',
  fields: { summary: 'Outage', ...fields },
});

describe('readIncident', () => {
  test('is resolved when a resolution is set or the status is in the Done category', async () => {
    const done = fakeJira({
      'GET /rest/api/3/issue/10021': () => ({
        status: 200,
        body: issue({ status: { name: 'Closed', statusCategory: { key: 'done' } } }),
      }),
    });
    const read = await readIncident(done.requester, '10021');
    expect(read).toMatchObject({
      ok: true,
      incident: { issueKey: 'BLK-21', resolved: true, status: 'Closed' },
    });
    const fixed = fakeJira({
      'GET /rest/api/3/issue/10021': () => ({ status: 200, body: issue({ resolution: { name: 'Fixed' } }) }),
    });
    expect(await readIncident(fixed.requester, '10021')).toMatchObject({
      ok: true,
      incident: { resolved: true },
    });
    const open = fakeJira({
      'GET /rest/api/3/issue/10021': () => ({
        status: 200,
        body: issue({ status: { name: 'In Progress', statusCategory: { key: 'indeterminate' } } }),
      }),
    });
    expect(await readIncident(open.requester, '10021')).toMatchObject({
      ok: true,
      incident: { resolved: false },
    });
  });

  test('reports Jira refusals by status and rejects an answer about another issue', async () => {
    expect(await readIncident(fakeJira({}).requester, '10021')).toEqual({ ok: false, status: 404 });
    const other = fakeJira({
      'GET /rest/api/3/issue/10021': () => ({ status: 200, body: { ...issue({}), id: '1', key: 'X-1' } }),
    });
    await expect(readIncident(other.requester, '10021')).rejects.toMatchObject({ status: 502 });
  });
});

describe('listResolvedIncidents', () => {
  test('lists resolved incidents of the project, newest first', async () => {
    const jira = fakeJira({
      'GET /rest/api/3/search/jql': () => ({
        status: 200,
        body: {
          issues: [
            {
              key: 'BLK-3',
              fields: { summary: 'Queue backlog', resolutiondate: '2026-12-01T10:00:00.000+0000' },
            },
          ],
        },
      }),
    });
    expect(await listResolvedIncidents(jira.requester, 'BLK')).toEqual([
      { issueKey: 'BLK-3', summary: 'Queue backlog', resolvedAt: '2026-12-01T10:00:00.000+0000' },
    ]);
    expect(jira.calls[0]).toContain('statusCategory = Done');
  });

  test('an unknown project is reported to the user, not as busy', async () => {
    const jira = fakeJira({ 'GET /rest/api/3/search/jql': () => ({ status: 400 }) });
    await expect(listResolvedIncidents(jira.requester, 'NOPE')).rejects.toBeInstanceOf(ServiceError);
  });
});

describe('createDemoIncidents', () => {
  function demoJira(existingSlugs: string[], doneTransition = true) {
    let next = 100;
    const created: unknown[] = [];
    const jira = fakeJira({
      'GET /rest/api/3/search/jql': () => ({
        status: 200,
        body: {
          issues: existingSlugs.map((slug, i) => ({
            key: `BLK-${String(i + 1)}`,
            fields: { labels: [DEMO_LABEL, `${DEMO_LABEL}-${slug}`] },
          })),
        },
      }),
      'GET /rest/api/3/issue/createmeta/BLK/issuetypes': () => ({
        status: 200,
        body: {
          issueTypes: [
            { id: '1', name: 'Task' },
            { id: '2', name: 'Incident' },
            { id: '3', name: 'Sub-task', subtask: true },
          ],
        },
      }),
      'POST /rest/api/3/issue/': () => ({ status: 201, body: { id: '1' } }),
      'POST /rest/api/3/issue': (body) => {
        created.push(body);
        next += 1;
        return { status: 201, body: { id: String(next), key: `BLK-${String(next)}` } };
      },
      'GET /rest/api/3/issue/': () => ({
        status: 200,
        body: {
          transitions: [
            { id: '31', to: { statusCategory: { key: doneTransition ? 'done' : 'indeterminate' } } },
          ],
        },
      }),
    });
    return { ...jira, created };
  }

  test('creates the missing incidents as incidents, with comments, and resolves them', async () => {
    const jira = demoJira(['queue-backlog']);
    const result = await createDemoIncidents(jira.requester, 'BLK');
    expect(result).toEqual({
      created: ['BLK-101', 'BLK-102', 'BLK-103', 'BLK-104'],
      existing: 1,
      unresolved: [],
    });
    expect(jira.created[0]).toMatchObject({
      fields: {
        project: { key: 'BLK' },
        issuetype: { id: '2' },
        labels: [DEMO_LABEL, `${DEMO_LABEL}-refund-approval`],
      },
    });
    const comments = DEMO_INCIDENTS.slice(1).reduce((n, d) => n + d.comments.length, 0);
    expect(jira.calls.filter((c) => c.endsWith('/comment'))).toHaveLength(comments);
    expect(jira.calls.filter((c) => c.startsWith('POST') && c.endsWith('/transitions'))).toHaveLength(4);
  });

  test('sends Jira valid ADF documents: the root node carries the version', async () => {
    const jira = demoJira([]);
    const documents: unknown[] = [];
    const requestJira = (path: string, init?: { method?: string; body?: string }) => {
      const sent = init?.body ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      const fields = sent.fields as { description?: unknown } | undefined;
      if (fields) documents.push(fields.description);
      if (path.endsWith('/comment')) documents.push(sent.body);
      return (jira.requester as { requestJira: (p: string, i?: unknown) => unknown }).requestJira(path, init);
    };
    await createDemoIncidents({ requestJira } as never, 'BLK');
    expect(documents.length).toBeGreaterThan(DEMO_INCIDENTS.length);
    for (const document of documents) expect(document).toMatchObject({ type: 'doc', version: 1 });
  });

  test('logs what Jira rejected, without the request content', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const jira = fakeJira({
      'GET /rest/api/3/search/jql': () => ({
        status: 400,
        body: { errorMessages: ["The value 'BLK' does not exist for the field 'project'."], errors: {} },
      }),
    });
    await expect(listResolvedIncidents(jira.requester, 'BLK')).rejects.toBeInstanceOf(ServiceError);
    const logged = warn.mock.calls.flat().join(' ');
    expect(logged).toContain('"status":400');
    expect(logged).toContain("does not exist for the field 'project'");
    expect(logged).not.toContain('statusCategory');
    warn.mockRestore();
  });

  test('creates nothing when every demo incident exists, and reports ones it could not resolve', async () => {
    const all = demoJira(DEMO_INCIDENTS.map((d) => d.slug));
    expect(await createDemoIncidents(all.requester, 'BLK')).toEqual({
      created: [],
      existing: 5,
      unresolved: [],
    });
    expect(all.calls.some((c) => c.startsWith('POST'))).toBe(false);
    const noDone = demoJira(
      DEMO_INCIDENTS.slice(1).map((d) => d.slug),
      false,
    );
    expect(await createDemoIncidents(noDone.requester, 'BLK')).toMatchObject({ unresolved: ['BLK-101'] });
  });
});

describe('remediationJira', () => {
  test('creates the ticket as a task with its labels, and finds it again by label', async () => {
    let sent: { fields: Record<string, unknown> } | undefined;
    const jira = fakeJira({
      'GET /rest/api/3/issue/createmeta/OPS/issuetypes': () => ({
        status: 200,
        body: {
          issueTypes: [
            { id: '1', name: 'Bug' },
            { id: '2', name: 'Task' },
          ],
        },
      }),
      'POST /rest/api/3/issue': (body) => {
        sent = body as typeof sent;
        return { status: 201, body: { id: '20001', key: 'OPS-1' } };
      },
      'GET /rest/api/3/search/jql': () => ({
        status: 200,
        body: { issues: [{ id: '20001', key: 'OPS-1', fields: { summary: 'Runbook regression' } }] },
      }),
    });
    const remediation = remediationJira(jira.requester);
    const type = await remediation.issueTypeFor('OPS');
    expect(type).toBe('2');
    const description = { type: 'doc', version: 1, content: [] };
    const created = await remediation.createIssue({
      projectKey: 'OPS',
      issueTypeId: type,
      summary: 'Runbook regression: Drain the queue',
      description,
      labels: ['blackout-remediation', 'blackout-0123456789ab'],
    });
    expect(created).toEqual({ id: '20001', key: 'OPS-1' });
    expect(sent?.fields).toMatchObject({
      project: { key: 'OPS' },
      issuetype: { id: '2' },
      labels: ['blackout-remediation', 'blackout-0123456789ab'],
      description,
    });
    expect(await remediation.findByLabel('blackout-0123456789ab')).toEqual({ id: '20001', key: 'OPS-1' });
    expect(jira.calls.at(-1)).toContain('labels = "blackout-0123456789ab"');
  });

  test('a project without creatable issue types, or one Jira hides, is refused as forbidden', async () => {
    const empty = fakeJira({
      'GET /rest/api/3/issue/createmeta/OPS/issuetypes': () => ({ status: 200, body: { issueTypes: [] } }),
    });
    await expect(remediationJira(empty.requester).issueTypeFor('OPS')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const hidden = fakeJira({});
    await expect(remediationJira(hidden.requester).issueTypeFor('OPS')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });
    warn.mockRestore();
  });
});
