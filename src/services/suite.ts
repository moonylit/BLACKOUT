import { createHash } from 'node:crypto';
import type { Runbook, StoredRevision, SuiteMember } from '../domain/records';
import { TransientError } from './errors';
import type { Store } from './store';

// The approved suite of a page and its identity (ARCHITECTURE §5: suite, suiteRevision, suiteSeq).
// The runbook holds the suite; revisions are read directly, never through an index (H6).

const SUITE_HASH_CHARS = 32;
/** A snapshot that cannot be completed yet; retried later rather than run partially. */
const INCOMPLETE_STATUS = 409;

/** Identity of a suite: hash of the sorted (testId, revision) pairs of approved tests. */
export function suiteRevisionOf(tests: readonly Pick<StoredRevision, 'testId' | 'revision'>[]): string {
  const lines = tests.map((t) => `${t.testId}:${String(t.revision)}`).sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, SUITE_HASH_CHARS);
}

/**
 * The runbook's suite. Runbooks stored before the suite was kept on them rebuild it once from
 * the test index, checking each test directly; the result must match the stored suite revision,
 * so a lagging index is retried instead of silently dropping an approved test.
 */
export async function suiteMembers(store: Store, runbook: Runbook): Promise<SuiteMember[]> {
  if (runbook.suite) return [...runbook.suite];
  const heads = await store.listTestCases(runbook.pageId);
  const fresh = await Promise.all(heads.map((h) => store.getTestCase(h.testId)));
  const members = fresh
    .filter((t) => t?.pageId === runbook.pageId && t.status === 'APPROVED' && t.revision > 0)
    .map((t) => ({ testId: t?.testId ?? '', revision: t?.revision ?? 0 }));
  if (suiteRevisionOf(members) !== runbook.suiteRevision) throw new TransientError(INCOMPLETE_STATUS);
  return members;
}

/** Approved test revisions of the suite, ordered by test ID; never partial. */
export async function loadSuite(store: Store, members: readonly SuiteMember[]): Promise<StoredRevision[]> {
  const revisions = await Promise.all(members.map((m) => store.getRevision(m.testId, m.revision)));
  if (revisions.some((r) => r === undefined)) throw new TransientError(INCOMPLETE_STATUS);
  return (revisions as StoredRevision[]).sort((a, b) =>
    a.testId < b.testId ? -1 : a.testId > b.testId ? 1 : 0,
  );
}
