import { incidentLinkKey, type IncidentLink } from '../../src/domain/incidents';
import type { Runbook, StoredRevision, TestCase, TestRun } from '../../src/domain/records';
import type { AlertSetting } from '../../src/domain/alerts';
import type { Remediation } from '../../src/domain/remediation';
import type { PageAccess, PageRead, PageReader } from '../../src/services/confluence';
import { revisionKey, type Store, type TestChange } from '../../src/services/store';

// In-memory Store with the same conditional semantics as the Custom Entity Store version.

const clone = <T>(value: T): T => structuredClone(value);

export class MemoryStore implements Store {
  readonly runbooks = new Map<string, Runbook>();
  readonly testCases = new Map<string, TestCase>();
  readonly revisions = new Map<string, StoredRevision>();
  readonly runs = new Map<string, TestRun>();
  readonly links = new Map<string, IncidentLink>();

  getRunbook(pageId: string) {
    const value = this.runbooks.get(pageId);
    return Promise.resolve(value && clone(value));
  }
  createRunbook(runbook: Runbook) {
    if (this.runbooks.has(runbook.pageId)) return Promise.resolve(false);
    this.runbooks.set(runbook.pageId, clone(runbook));
    return Promise.resolve(true);
  }
  replaceRunbook(next: Runbook, expectedUpdatedAt: string) {
    if (this.runbooks.get(next.pageId)?.updatedAt !== expectedUpdatedAt) return Promise.resolve(false);
    this.runbooks.set(next.pageId, clone(next));
    return Promise.resolve(true);
  }
  /** Pages of two, so callers must follow cursors. */
  listRunbooks(cursor?: string) {
    const all = [...this.runbooks.values()];
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = start + 2;
    return Promise.resolve({
      runbooks: all.slice(start, end).map(clone),
      ...(end < all.length ? { cursor: String(end) } : {}),
    });
  }

  /** Pages of 2 in key order, like the `by-key` index. */
  listRunbooksAfter(after: string | undefined, cursor?: string) {
    const all = [...this.runbooks.values()]
      .filter((r) => after === undefined || r.pageId > after)
      .sort((a, b) => (a.pageId < b.pageId ? -1 : a.pageId > b.pageId ? 1 : 0));
    const start = cursor === undefined ? 0 : Number(cursor);
    const end = start + 2;
    return Promise.resolve({
      runbooks: all.slice(start, end).map(clone),
      ...(end < all.length ? { cursor: String(end) } : {}),
    });
  }

  readonly alerts = new Map<string, AlertSetting>();
  getAlertSetting(pageId: string) {
    const value = this.alerts.get(pageId);
    return Promise.resolve(value && clone(value));
  }
  putAlertSetting(setting: AlertSetting) {
    this.alerts.set(setting.pageId, clone(setting));
    return Promise.resolve();
  }
  deleteAlertSetting(pageId: string) {
    this.alerts.delete(pageId);
    return Promise.resolve();
  }

  reconcilePosition: string | undefined;
  getReconcilePosition() {
    return Promise.resolve(this.reconcilePosition);
  }
  setReconcilePosition(after: string | undefined) {
    this.reconcilePosition = after;
    return Promise.resolve();
  }

  getTestCase(testId: string) {
    const value = this.testCases.get(testId);
    return Promise.resolve(value && clone(value));
  }
  createTestCase(testCase: TestCase, links: readonly IncidentLink[] = []) {
    if (this.testCases.has(testCase.testId)) return Promise.resolve(false);
    this.testCases.set(testCase.testId, clone(testCase));
    for (const link of links) this.links.set(incidentLinkKey(link), clone(link));
    return Promise.resolve(true);
  }
  listIncidentLinks(issueId: string) {
    return Promise.resolve([...this.links.values()].filter((l) => l.issueId === issueId).map(clone));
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
  commitTestChange(change: TestChange) {
    const { head, revision, runbook } = change;
    if (this.testCases.get(head.testId)?.updatedAt !== change.expectedHeadUpdatedAt)
      return Promise.resolve(false);
    if (this.runbooks.get(runbook.pageId)?.updatedAt !== change.expectedRunbookUpdatedAt) {
      return Promise.resolve(false);
    }
    if (revision) this.revisions.set(revisionKey(revision.testId, revision.revision), clone(revision));
    this.testCases.set(head.testId, clone(head));
    this.runbooks.set(runbook.pageId, clone(runbook));
    return Promise.resolve(true);
  }

  getRun(runKey: string) {
    const value = this.runs.get(runKey);
    return Promise.resolve(value && clone(value));
  }
  listRecentRuns(pageId: string, limit: number) {
    const runs = [...this.runs.values()]
      .filter((r) => r.pageId === pageId)
      .sort((a, b) => b.runOrder.localeCompare(a.runOrder))
      .slice(0, limit);
    return Promise.resolve(runs.map(clone));
  }
  createRun(run: TestRun) {
    if (this.runs.has(run.runKey)) return Promise.resolve(false);
    this.runs.set(run.runKey, clone(run));
    return Promise.resolve(true);
  }

  readonly remediations = new Map<string, Remediation>();
  getRemediation(dedupeKey: string) {
    const value = this.remediations.get(dedupeKey);
    return Promise.resolve(value && clone(value));
  }
  createRemediation(remediation: Remediation) {
    if (this.remediations.has(remediation.dedupeKey)) return Promise.resolve(false);
    this.remediations.set(remediation.dedupeKey, clone(remediation));
    return Promise.resolve(true);
  }
  replaceRemediation(remediation: Remediation, expectedUpdatedAt: string) {
    if (this.remediations.get(remediation.dedupeKey)?.updatedAt !== expectedUpdatedAt)
      return Promise.resolve(false);
    this.remediations.set(remediation.dedupeKey, clone(remediation));
    return Promise.resolve(true);
  }
  listRemediations(pageId: string) {
    return Promise.resolve([...this.remediations.values()].filter((r) => r.pageId === pageId).map(clone));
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

  /**
   * Deletes a historical version, as Confluence does: its changes roll into the next version
   * and later versions are renumbered down by one.
   */
  deleteVersion(version: number): void {
    if (version >= this.versions.length) throw new Error('the current version cannot be deleted');
    this.versions.splice(version - 1, 1);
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

export function fakeAccess(
  accountId: string,
  rights: {
    view?: boolean;
    edit?: boolean;
    incidents?: readonly string[];
    version?: number;
    /** Comment IDs the user can read; every comment of a browsable issue when omitted. */
    comments?: readonly string[];
  } = {},
): PageAccess {
  const { view = true, edit = true, incidents = [], version = 1, comments } = rights;
  return {
    accountId,
    canView: () => Promise.resolve(view),
    viewedVersion: () => Promise.resolve(view ? version : undefined),
    canEdit: () => Promise.resolve(edit),
    canBrowseIssues: (issueIds) => Promise.resolve(issueIds.every((id) => incidents.includes(id))),
    canReadComments: (refs) =>
      Promise.resolve(refs.every((r) => comments === undefined || comments.includes(r.commentId))),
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
