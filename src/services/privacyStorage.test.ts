import { kvs } from '@forge/kvs';
import { expect, test } from 'vitest';
import { FakeKvs } from '../../test/fakes/fakeKvs';
import { PAYMENTS_TESTS } from '../demo/paymentsRunbook';
import type { TestCase } from '../domain/records';
import { kvsStore } from './kvsStore';
import { markerKey } from './privacyProjection';

const actor = 'synthetic-actor';
const at = '2026-12-14T09:30:00.000Z';

function draft(): TestCase {
  const test = PAYMENTS_TESTS[0];
  if (!test) throw Error('Missing fixture');
  return {
    testId: 'tfixture',
    pageId: '1234',
    title: test.title,
    severity: 'HIGH',
    status: 'DRAFT',
    revision: 0,
    createdAt: at,
    updatedAt: at,
    createdBy: actor,
    draft: {
      authoredBy: actor,
      createdAt: at,
      origin: 'EXTRACTED',
      procedure: test.procedure,
      assertions: [...test.assertions],
      sources: [
        {
          issueId: '18',
          issueKey: 'PAY-18',
          field: 'comment',
          commentId: '19',
          excerpt: 'private synthetic comment',
          excerptHash: 'private digest',
        },
      ],
    },
  };
}

test('minimizes drafts before the atomic link write and isolates suppression by installation', async () => {
  for (const closed of [true, false]) {
    const db = new FakeKvs();
    const restore = db.install();
    try {
      if (closed) await kvs.set(markerKey(actor), { closed: true });
      const head = draft();
      const link = { issueId: '18', testId: head.testId, pageId: head.pageId, createdAt: at };
      expect(await kvsStore.createTestCase(head, [link])).toBe(true);
      const stored = await kvsStore.getTestCase(head.testId);
      expect(stored?.createdBy).toBe(closed ? undefined : actor);
      expect(stored?.draft?.authoredBy).toBeUndefined();
      expect(stored?.draft?.procedure).toBe(head.draft?.procedure);
      expect(stored?.draft?.sources).toEqual([
        { issueId: '18', issueKey: 'PAY-18', field: 'comment', commentId: '19' },
      ]);
      expect(JSON.stringify(db.value('test_case', head.testId))).not.toContain('private');
      expect(await kvsStore.listIncidentLinks('18')).toEqual([link]);
    } finally {
      restore();
    }
  }
});

test('a failed suppression read cannot fall back to writing an unsanitized record', async () => {
  const db = new FakeKvs();
  const restore = db.install();
  try {
    db.fail('get');
    await expect(kvsStore.createTestCase(draft())).rejects.toThrow();
    expect(db.count('test_case')).toBe(0);
  } finally {
    restore();
  }
});
