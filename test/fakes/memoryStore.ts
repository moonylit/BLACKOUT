import type { Runbook, StoredRevision, TestCase, TestRun } from '../../src/domain/records';
import type { PageAccess, PageRead, PageReader } from '../../src/services/confluence';
import { revisionKey, type Store } from '../../src/services/store';

// In-memory Store with the same conditional semantics as the Custom Entity Store version.

const clone = <T>(value: T): T => structuredClone(value);

export class MemoryStore implements Store {
  readonly runbooks = new Map<string, Runbook>();
  readonly testCases = new Map<string, TestCase>();
  readonly revisions = new Map<string, StoredRevision>();
  readonly runs = new Map<string, TestRun>();

  getRunbook(pageId: string) {
    const value = this.runbooks.get(pageId);
    return Promise.resolve(value && clone(value));
  }
  createRunbook(runbook: Runbook) {
    if (this.runbooks.has(runbook.pageId)) return Promise.resolve(false);
    this.runbooks.set(runbook.pageId, clone(runbook));
    return Promise.resolve(true);
  }
  updateSuite(pageId: string, expectedSeq: number, suiteRevision: string, updatedAt: string) {
    const current = this.runbooks.get(pageId);
    if (current?.suiteSeq !== expectedSeq) return Promise.resolve(false);
    this.runbooks.set(pageId, { ...current, suiteRevision, suiteSeq: expectedSeq + 1, updatedAt });
    return Promise.resolve(true);
  }
  advanceRunbook(pageId: string, runOrder: string, patch: Pick<Runbook, 'health' | 'title' | 'updatedAt'>) {
    const current = this.runbooks.get(pageId);
    if (!current || current.latestRunOrder >= runOrder) return Promise.resolve(false);
    this.runbooks.set(pageId, { ...current, ...patch, latestRunOrder: runOrder, status: 'ACTIVE' });
    return Promise.resolve(true);
  }
  setRunbookStatus(pageId: string, status: Runbook['status'], updatedAt: string) {
    const current = this.runbooks.get(pageId);
    if (current) this.runbooks.set(pageId, { ...current, status, updatedAt });
    return Promise.resolve();
  }
  listRunbooks(limit: number) {
    return Promise.resolve([...this.runbooks.values()].slice(0, limit).map(clone));
  }

  getTestCase(testId: string) {
    const value = this.testCases.get(testId);
    return Promise.resolve(value && clone(value));
  }
  createTestCase(testCase: TestCase) {
    if (this.testCases.has(testCase.testId)) return Promise.resolve(false);
    this.testCases.set(testCase.testId, clone(testCase));
    return Promise.resolve(true);
  }
  replaceTestCase(testCase: TestCase, expectedUpdatedAt: string) {
    if (this.testCases.get(testCase.testId)?.updatedAt !== expectedUpdatedAt) return Promise.resolve(false);
    this.testCases.set(testCase.testId, clone(testCase));
    return Promise.resolve(true);
  }
  listTestCases(pageId: string) {
    return Promise.resolve([...this.testCases.values()].filter((t) => t.pageId === pageId).map(clone));
  }

  getRevision(testId: string, revision: number) {
    const value = this.revisions.get(revisionKey(testId, revision));
    return Promise.resolve(value && clone(value));
  }
  approveRevision(revision: StoredRevision, head: TestCase, expectedUpdatedAt: string) {
    if (this.testCases.get(head.testId)?.updatedAt !== expectedUpdatedAt) return Promise.resolve(false);
    this.revisions.set(revisionKey(revision.testId, revision.revision), clone(revision));
    this.testCases.set(head.testId, clone(head));
    return Promise.resolve(true);
  }

  getRun(runKey: string) {
    const value = this.runs.get(runKey);
    return Promise.resolve(value && clone(value));
  }
  createRun(run: TestRun) {
    if (this.runs.has(run.runKey)) return Promise.resolve(false);
    this.runs.set(run.runKey, clone(run));
    return Promise.resolve(true);
  }
  latestRun(pageId: string, beforeOrder?: string) {
    const candidates = [...this.runs.values()]
      .filter((r) => r.pageId === pageId && (beforeOrder === undefined || r.runOrder < beforeOrder))
      .sort((a, b) => (a.runOrder < b.runOrder ? 1 : -1));
    return Promise.resolve(candidates[0] && clone(candidates[0]));
  }
}

export interface FakeVersion {
  readonly adf: unknown;
  readonly authorId?: string;
}

/** Page versions 1..n of one page; `unreadable` versions answer with the given HTTP status. */
export class FakePages implements PageReader {
  readonly versions: FakeVersion[] = [];
  readonly unreadable = new Map<number, number>();
  currentStatus: number | null = null;
  reads = 0;

  constructor(
    readonly pageId: string,
    readonly spaceId = '100',
    readonly title = 'Payments recovery',
  ) {}

  publish(adf: unknown, authorId?: string): number {
    this.versions.push({ adf, ...(authorId ? { authorId } : {}) });
    return this.versions.length;
  }

  read(pageId: string, version?: number): Promise<PageRead> {
    this.reads += 1;
    if (pageId !== this.pageId) return Promise.resolve({ ok: false, status: 404 });
    if (version === undefined && this.currentStatus !== null) {
      return Promise.resolve({ ok: false, status: this.currentStatus });
    }
    const number = version ?? this.versions.length;
    const blocked = this.unreadable.get(number);
    if (blocked !== undefined) return Promise.resolve({ ok: false, status: blocked });
    const found = this.versions[number - 1];
    if (!found) return Promise.resolve({ ok: false, status: 404 });
    return Promise.resolve({
      ok: true,
      page: {
        pageId,
        spaceId: this.spaceId,
        title: this.title,
        version: number,
        adf: found.adf,
        ...(found.authorId ? { authorId: found.authorId } : {}),
      },
    });
  }
}

export function fakeAccess(accountId: string, rights: { view?: boolean; edit?: boolean } = {}): PageAccess {
  const { view = true, edit = true } = rights;
  return {
    accountId,
    canView: () => Promise.resolve(view),
    canEdit: () => Promise.resolve(edit),
  };
}

/** Monotonic clock so `updatedAt` values differ between writes, like real timestamps. */
export function fakeClock(start = Date.UTC(2026, 11, 14)): () => string {
  let t = start;
  return () => new Date((t += 1000)).toISOString();
}

export function fakeIds(): () => string {
  let n = 0;
  return () => `t${String((n += 1)).padStart(6, '0')}`;
}
