import { createHash } from 'node:crypto';
import type { StoredRevision } from '../domain/records';
import type { Store } from './store';

// The approved suite of a page and its identity (ARCHITECTURE §5: suiteRevision, suiteSeq).

const SUITE_HASH_CHARS = 32;

/** Identity of a suite: hash of the sorted (testId, revision) pairs of approved tests. */
export function suiteRevisionOf(tests: readonly Pick<StoredRevision, 'testId' | 'revision'>[]): string {
  const lines = tests.map((t) => `${t.testId}:${String(t.revision)}`).sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, SUITE_HASH_CHARS);
}

/** Approved test revisions of a page, ordered by test ID. */
export async function loadSuite(store: Store, pageId: string): Promise<StoredRevision[]> {
  const heads = (await store.listTestCases(pageId)).filter((t) => t.status === 'APPROVED' && t.revision > 0);
  const revisions = await Promise.all(heads.map((t) => store.getRevision(t.testId, t.revision)));
  return revisions
    .filter((r): r is StoredRevision => r !== undefined)
    .sort((a, b) => (a.testId < b.testId ? -1 : a.testId > b.testId ? 1 : 0));
}
