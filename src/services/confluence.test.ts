import { beforeEach, describe, expect, test, vi } from 'vitest';

// Page reads validate what Confluence returned against what was asked for.

const responses: { body: unknown; status?: number }[] = [];

/** Responses for checks made as the user: a status, a thrown network error, or a JSON body. */
const userResponses: ({ status: number; body?: unknown; retryAfter?: string } | 'network')[] = [];
let userCalls = 0;

/** Answers the next queued user response, Confluence or Jira alike. */
const userRequest = () => {
  userCalls += 1;
  const next = userResponses.shift() ?? { status: 500 };
  if (next === 'network') return Promise.reject(new Error('socket hang up'));
  const headers: Record<string, string> = next.retryAfter ? { 'Retry-After': next.retryAfter } : {};
  return Promise.resolve(
    new Response(next.body === undefined ? null : JSON.stringify(next.body), {
      status: next.status,
      headers,
    }),
  );
};

vi.mock('@forge/api', () => ({
  default: {
    asUser: () => ({ requestConfluence: userRequest, requestJira: userRequest }),
    asApp: () => ({
      requestConfluence: () => {
        const next = responses.shift() ?? { body: {}, status: 500 };
        return Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status ?? 200 }));
      },
    }),
  },
  route: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
}));

const { appPages, mapLimit, spacePages, userAccess } = await import('./confluence');
const { TransientError } = await import('./errors');

const page = (id: string, version: number) => ({
  id,
  status: 'current',
  title: 'Payments',
  spaceId: '100',
  version: { number: version, authorId: 'alice' },
  body: { atlas_doc_format: { value: JSON.stringify({ type: 'doc', content: [] }) } },
});

beforeEach(() => {
  responses.length = 0;
  userResponses.length = 0;
  userCalls = 0;
});

describe('appPages.read', () => {
  test('returns the page when it is the one asked for', async () => {
    responses.push({ body: page('42', 3) });
    const read = await appPages.read('42', 3);
    expect(read.ok && read.page.version).toBe(3);
  });

  test('rejects a different page or a different version than requested', async () => {
    responses.push({ body: page('43', 3) });
    expect((await appPages.read('42', 3)).ok).toBe(false);
    responses.push({ body: page('42', 2) });
    expect((await appPages.read('42', 3)).ok).toBe(false);
    responses.push({ body: page('43', 3) });
    expect((await appPages.read('42')).ok).toBe(false);
  });
});

const viewed = (id: string, version = 4) => ({ id, version: { number: version } });

describe('userAccess', () => {
  const waits: number[] = [];
  const wait = (ms: number): Promise<void> => {
    waits.push(ms);
    return Promise.resolve();
  };
  beforeEach(() => {
    waits.length = 0;
  });

  test('401, 403 and 404 are a denial, not an error', async () => {
    for (const status of [401, 403, 404]) {
      userResponses.push({ status });
      expect(await userAccess('u', wait).canView(`p${String(status)}`)).toBe(false);
    }
    expect(waits).toEqual([]);
  });

  test('transient failures are retried, then reported as transient rather than denied', async () => {
    userResponses.push({ status: 503 }, 'network', { status: 200, body: viewed('1') });
    expect(await userAccess('u', wait).canView('1')).toBe(true);
    expect(waits).toEqual([250, 500]);

    userResponses.push({ status: 429 }, { status: 502 }, { status: 500 });
    await expect(userAccess('u', wait).canView('2')).rejects.toBeInstanceOf(TransientError);
  });

  test('a long Retry-After is reported instead of waited for', async () => {
    userResponses.push({ status: 429, retryAfter: '30' });
    const error = await userAccess('u', wait)
      .canEdit('1')
      .catch((e: unknown) => e);
    expect(error).toMatchObject({ status: 429, retryAfterSeconds: 30 });
    expect(userCalls).toBe(1);
    expect(waits).toEqual([]);
  });

  test('a malformed permission answer is an error, never a grant or a denial', async () => {
    userResponses.push({ status: 200, body: { hasPermission: 'yes' } });
    await expect(userAccess('u', wait).canEdit('1')).rejects.toMatchObject({ status: 502 });
    userResponses.push({ status: 200, body: { hasPermission: false } });
    expect(await userAccess('u', wait).canEdit('1')).toBe(false);
  });

  test('answers are cached for the request, failures are not', async () => {
    const access = userAccess('u', wait);
    userResponses.push({ status: 500 }, { status: 500 }, { status: 500 });
    await expect(access.canView('1')).rejects.toBeInstanceOf(TransientError);
    userResponses.push({ status: 200, body: viewed('1') });
    expect(await access.canView('1')).toBe(true);
    expect(await access.canView('1')).toBe(true);
    expect(userCalls).toBe(4);
  });

  test('the viewed version comes from the same check, and must be about the page asked for', async () => {
    userResponses.push({ status: 200, body: viewed('7', 9) });
    expect(await userAccess('u', wait).viewedVersion('7')).toBe(9);
    userResponses.push({ status: 200, body: viewed('8', 9) });
    await expect(userAccess('u', wait).viewedVersion('7')).rejects.toMatchObject({ status: 502 });
  });

  test('the site link comes from the same read, https only, and only for a page the user can view', async () => {
    const base = (url: string) => ({ ...viewed('7'), _links: { base: url } });
    userResponses.push({ status: 200, body: base('https://example.atlassian.net/wiki') });
    expect(await userAccess('u', wait).siteUrl?.('7')).toBe('https://example.atlassian.net');
    userResponses.push({ status: 200, body: base('http://example.atlassian.net/wiki') });
    expect(await userAccess('u', wait).siteUrl?.('7')).toBeUndefined();
    userResponses.push({ status: 404 });
    expect(await userAccess('u', wait).siteUrl?.('7')).toBeUndefined();
  });

  test('incident sources need browse access to every issue, checked once per issue', async () => {
    const access = userAccess('u', wait);
    expect(await access.canBrowseIssues([])).toBe(true);
    userResponses.push({ status: 200, body: { id: '10007' } }, { status: 404 });
    expect(await access.canBrowseIssues(['10007', '10008', '10007'])).toBe(false);
    expect(userCalls).toBe(2);
    expect(await access.canBrowseIssues(['10007'])).toBe(true);
    expect(userCalls).toBe(2);
  });

  test('an issue answer about another issue, or Jira failing, never grants access', async () => {
    userResponses.push({ status: 200, body: { id: '999' } });
    await expect(userAccess('u', wait).canBrowseIssues(['10007'])).rejects.toMatchObject({ status: 502 });
    userResponses.push({ status: 503 }, { status: 503 }, { status: 503 });
    await expect(userAccess('u', wait).canBrowseIssues(['10007'])).rejects.toBeInstanceOf(TransientError);
  });
});

describe('mapLimit', () => {
  test('keeps order and never exceeds the limit', async () => {
    let active = 0;
    let peak = 0;
    const out = await mapLimit([1, 2, 3, 4, 5, 6, 7], 3, async (n) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 5));
      active -= 1;
      return n * 2;
    });
    expect(out).toEqual([2, 4, 6, 8, 10, 12, 14]);
    expect(peak).toBe(3);
  });
});

describe('spacePages', () => {
  const requested: string[] = [];
  const answers: { status: number; body?: unknown }[] = [];

  const lister = spacePages(() => ({
    requestConfluence: (path: unknown) => {
      requested.push(String(path));
      const next = answers.shift() ?? { status: 500 };
      return Promise.resolve(new Response(JSON.stringify(next.body ?? {}), { status: next.status }));
    },
  }));
  const batch = (ids: readonly string[], next?: string) => ({
    results: ids.map((id) => ({ id, title: `Page ${id}`, parentId: id === '1' ? null : '1' })),
    ...(next ? { _links: { next } } : {}),
  });

  beforeEach(() => {
    requested.length = 0;
    answers.length = 0;
  });

  test('follows the next cursor and keeps titles and parents', async () => {
    answers.push(
      { status: 200, body: batch(['1', '2'], '/wiki/api/v2/spaces/9/pages?cursor=abc&limit=250') },
      { status: 200, body: batch(['3']) },
    );
    const list = await lister.list('9', 10);
    expect(list).toEqual({
      pages: [
        { pageId: '1', title: 'Page 1' },
        { pageId: '2', title: 'Page 2', parentId: '1' },
        { pageId: '3', title: 'Page 3', parentId: '1' },
      ],
      truncated: false,
    });
    expect(requested[1]).toContain('cursor=abc');
  });

  test('stops at the limit and says so', async () => {
    answers.push({ status: 200, body: batch(['1', '2', '3'], '/wiki/api/v2/spaces/9/pages?cursor=x') });
    const list = await lister.list('9', 2);
    expect(list.pages).toHaveLength(2);
    expect(list.truncated).toBe(true);
    expect(requested).toHaveLength(1);
  });

  test('a space the user cannot see lists nothing; Confluence trouble is retried later', async () => {
    answers.push({ status: 403 });
    expect(await lister.list('9', 10)).toEqual({ pages: [], truncated: false });
    answers.push({ status: 503 });
    await expect(lister.list('9', 10)).rejects.toBeInstanceOf(TransientError);
  });
});
