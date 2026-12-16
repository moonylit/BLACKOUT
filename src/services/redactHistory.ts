import { createHash } from 'node:crypto';
import { kvs } from '@forge/kvs';
import { z } from 'zod';
import { StoredRevisionSchema, TestIdSchema } from '../domain/records';
import { kvsStore } from './kvsStore';
import { minimalRevision } from './privacyProjection';
import { nextStamp } from './runbookState';
import { revisionKey } from './store';

const request = z.strictObject({
  installation: z.uuid(),
  pageId: z.string().regex(/^\d{1,20}$/),
  testId: TestIdSchema,
  revision: z.int().nonnegative(),
  expires: z.int().positive(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  start: z.int().nonnegative(),
  end: z.int().positive(),
});

// Called only inside the serialized privacy consumer. No resolver, user-provided
// installation context, plaintext search term, or arbitrary replacement string.
export async function redactHistory(input: unknown, installation: string, now: number) {
  const op = request.parse(input);
  if (installation !== op.installation || now >= op.expires) return 'skip';
  if (op.start >= op.end || op.expires - now > 86400000) return 'blocked';
  const { pageId, testId, revision } = op;
  const head = await kvsStore.getTestCase(testId);
  if (!head || head.pageId !== pageId || head.testId !== testId) return 'blocked';
  const book = await kvsStore.getRunbook(pageId);
  if (!book?.suite || book.pageId !== pageId) return 'blocked';
  const active = book.suite.find((m) => m.testId === testId);
  const state = { changed: false };
  function replace(value: string): string {
    if (
      createHash('sha256')
        .update(installation + ':' + value)
        .digest('hex') !== op.digest
    )
      return value;
    const chars = Array.from(value);
    if (op.end > chars.length) throw Error('Invalid range');
    const result = chars.slice(0, op.start).join('') + 'REDACTED' + chars.slice(op.end).join('');
    if (result !== value) state.changed = true;
    return result;
  }
  if (!revision) {
    if (head.status !== 'RETIRED' || active) return 'blocked';
    const title = replace(head.title);
    if (!state.changed) return 'no match';
    if (title.length > 120) return 'blocked';
    const updatedAt = nextStamp(head.updatedAt, new Date(now).toISOString());
    return (await kvsStore.replaceTestCase({ ...head, title, updatedAt }, head.updatedAt))
      ? 'changed'
      : 'blocked';
  }
  if (
    revision > head.revision ||
    (revision === head.revision && head.status !== 'RETIRED') ||
    active?.revision === revision
  )
    return 'blocked';
  const row = await kvsStore.getRevision(testId, revision);
  if (!row || row.pageId !== pageId || row.testId !== testId || row.revision !== revision) return 'blocked';
  // Only operational strings. Preserve assertion identity, order links, enums and provenance.
  const fields = new Set([
    'phrase',
    'aliases',
    'headings',
    'condition',
    'command',
    'subject',
    'key',
    'value',
  ]);
  function visit(value: unknown, key: string): unknown {
    if (typeof value === 'string' && fields.has(key)) return replace(value);
    if (Array.isArray(value)) return value.map((v: unknown) => visit(v, key));
    if (value && typeof value === 'object')
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, visit(v, k)]));
    return value;
  }
  const clean = StoredRevisionSchema.parse({
    ...row,
    procedure: replace(row.procedure),
    assertions: visit(row.assertions, 'assertions'),
  });
  if (!state.changed) return 'no match';
  await kvs.entity('test_revision').set(revisionKey(testId, revision), await minimalRevision(clean));
  return 'changed';
}
