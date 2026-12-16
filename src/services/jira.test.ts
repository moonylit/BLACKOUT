import { describe, expect, test, vi } from 'vitest';

vi.mock('@forge/api', () => ({
  default: { asUser: () => ({}) },
  route: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
}));

const { listResolvedIncidents, readIncident, remediationJira } = await import('./jira');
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
    expect(jira.calls).toHaveLength(1);
    expect(jira.calls[0]).toMatch(/^GET .*statusCategory = Done/);
  });

  test('an unknown project is reported to the user, not as busy', async () => {
    const jira = fakeJira({ 'GET /rest/api/3/search/jql': () => ({ status: 400 }) });
    await expect(listResolvedIncidents(jira.requester, 'NOPE')).rejects.toBeInstanceOf(ServiceError);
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
