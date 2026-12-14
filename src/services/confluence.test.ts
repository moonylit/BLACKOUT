import { beforeEach, describe, expect, test, vi } from 'vitest';

// Page reads validate what Confluence returned against what was asked for (H7).

const responses: { body: unknown; status?: number }[] = [];

vi.mock('@forge/api', () => ({
  default: {
    asApp: () => ({
      requestConfluence: () => {
        const next = responses.shift() ?? { body: {}, status: 500 };
        return Promise.resolve(new Response(JSON.stringify(next.body), { status: next.status ?? 200 }));
      },
    }),
  },
  route: (strings: TemplateStringsArray, ...values: unknown[]) => String.raw(strings, ...values),
}));

const { appPages } = await import('./confluence');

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
