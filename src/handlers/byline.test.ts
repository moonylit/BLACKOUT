import { describe, expect, test, vi } from 'vitest';

// The byline function trusts only a well-formed page from the invocation and a signed-in user;
// anything else keeps the static byline without reading storage.

const getRunbook = vi.fn();
vi.mock('../services/runtime', () => ({ authoringDeps: { store: { getRunbook } } }));

const { handler } = await import('./byline');

const user = { principal: { accountId: 'alice' } };
const page = (id: unknown, type = 'page') => ({ extension: { content: { id, type } } });

describe('byline handler', () => {
  test.each([
    ['no payload', undefined, user],
    ['no user', page('2002'), {}],
    ['a blog post', page('2002', 'blogpost'), user],
    ['a malformed page ID', page('2002/../x'), user],
  ])('keeps the static byline for %s', async (_name, payload, context) => {
    expect(await handler(payload, context)).toEqual({});
    expect(getRunbook).not.toHaveBeenCalled();
  });
});
