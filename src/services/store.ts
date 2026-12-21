import type { AlertSetting } from '../domain/alerts';
import type { IncidentLink } from '../domain/incidents';
import type { Runbook, StoredRevision, TestCase, TestRun } from '../domain/records';
import type { Remediation } from '../domain/remediation';

// Repository contract for BLACKOUT's records. Conditional methods return false when their
// condition fails instead of throwing, so callers decide what a lost race means.
// Direct reads (`get*`) are strongly consistent; `list*` reads use indexes and may lag, so
// correctness never depends on them: the suite and the published run are read directly.

/** A change to one test, committed atomically with the runbook's new suite state. */
export interface TestChange {
  readonly head: TestCase;
  readonly expectedHeadUpdatedAt: string;
  /** The new immutable revision, for an approval. */
  readonly revision?: StoredRevision;
  readonly runbook: Runbook;
  readonly expectedRunbookUpdatedAt: string;
}

export interface RunbookPage {
  readonly runbooks: readonly Runbook[];
  /** Pass back for the next page, within the same invocation only (cursors are not stored). */
  readonly cursor?: string;
}

export interface Store {
  getRunbook(pageId: string): Promise<Runbook | undefined>;
  /** Create-if-absent; false when a runbook already exists. */
  createRunbook(runbook: Runbook): Promise<boolean>;
  /** Replaces the whole runbook only if its `updatedAt` is still `expectedUpdatedAt`. */
  replaceRunbook(next: Runbook, expectedUpdatedAt: string): Promise<boolean>;
  /** One page of runbooks, from an index. */
  listRunbooks(cursor?: string): Promise<RunbookPage>;
  /** One page of runbooks in page-ID order, starting after `after` (the key index). */
  listRunbooksAfter(after: string | undefined, cursor?: string): Promise<RunbookPage>;
  /** Where the next reconciliation sweep continues: the last page ID it examined, if any. */
  getReconcilePosition(): Promise<string | undefined>;
  setReconcilePosition(after: string | undefined): Promise<void>;

  getTestCase(testId: string): Promise<TestCase | undefined>;
  /**
   * Create-if-absent; false when the test ID exists. Incident links, if any, are written in the
   * same transaction, so an incident-derived draft never exists without its trace.
   */
  createTestCase(testCase: TestCase, links?: readonly IncidentLink[]): Promise<boolean>;
  /** Replaces a test case only if its stored `updatedAt` is still `expectedUpdatedAt`. */
  replaceTestCase(testCase: TestCase, expectedUpdatedAt: string): Promise<boolean>;
  /** Every test case of a page, from an index (may lag behind recent writes). */
  listTestCases(pageId: string): Promise<TestCase[]>;

  /** Tests derived from an incident, from an index (may lag behind recent writes). */
  listIncidentLinks(issueId: string): Promise<IncidentLink[]>;

  getRevision(testId: string, revision: number): Promise<StoredRevision | undefined>;
  /**
   * Approval or retirement, atomically: the new revision (if any), the new test head and the
   * runbook's new suite, only if neither the head nor the runbook changed since they were read.
   */
  commitTestChange(change: TestChange): Promise<boolean>;

  getRun(runKey: string): Promise<TestRun | undefined>;
  /** A page's most recent runs, newest first, at most `limit` (one query page). */
  listRecentRuns(pageId: string, limit: number): Promise<TestRun[]>;
  /** Create-if-absent; false when the run key exists (duplicate run). */
  createRun(run: TestRun): Promise<boolean>;

  getRemediation(dedupeKey: string): Promise<Remediation | undefined>;
  /** Create-if-absent; false when the regression episode already has a record (the claim). */
  createRemediation(remediation: Remediation): Promise<boolean>;
  /** Replaces a remediation only if its stored `updatedAt` is still `expectedUpdatedAt`. */
  replaceRemediation(remediation: Remediation, expectedUpdatedAt: string): Promise<boolean>;
  /** A page's remediations, from an index (may lag behind recent writes). */
  listRemediations(pageId: string): Promise<Remediation[]>;

  /** A runbook's break alerts (D-037), if they are on. */
  getAlertSetting(pageId: string): Promise<AlertSetting | undefined>;
  putAlertSetting(setting: AlertSetting): Promise<void>;
  deleteAlertSetting(pageId: string): Promise<void>;
}

export const revisionKey = (testId: string, revision: number): string => `${testId}:r${String(revision)}`;
