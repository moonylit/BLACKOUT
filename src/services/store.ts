import type { Runbook, StoredRevision, TestCase, TestRun } from '../domain/records';

// Repository contract for BLACKOUT's records. Conditional methods return false when their
// condition fails instead of throwing, so callers decide what a lost race means.

export interface Store {
  getRunbook(pageId: string): Promise<Runbook | undefined>;
  /** Create-if-absent; false when a runbook already exists. */
  createRunbook(runbook: Runbook): Promise<boolean>;
  /** Replaces the suite identity only if `suiteSeq` is still `expectedSeq`. */
  updateSuite(
    pageId: string,
    expectedSeq: number,
    suiteRevision: string,
    updatedAt: string,
  ): Promise<boolean>;
  /** Moves the runbook to a newer run only if its `latestRunOrder` is lower (stale-write guard). */
  advanceRunbook(
    pageId: string,
    runOrder: string,
    patch: Pick<Runbook, 'health' | 'title' | 'updatedAt'>,
  ): Promise<boolean>;
  setRunbookStatus(pageId: string, status: Runbook['status'], updatedAt: string): Promise<void>;
  listRunbooks(limit: number): Promise<Runbook[]>;

  getTestCase(testId: string): Promise<TestCase | undefined>;
  createTestCase(testCase: TestCase): Promise<boolean>;
  /** Replaces a test case only if its stored `updatedAt` is still `expectedUpdatedAt`. */
  replaceTestCase(testCase: TestCase, expectedUpdatedAt: string): Promise<boolean>;
  listTestCases(pageId: string): Promise<TestCase[]>;

  getRevision(testId: string, revision: number): Promise<StoredRevision | undefined>;
  /**
   * Approval, atomically: writes the immutable revision and the new test head, only if the
   * head's `updatedAt` is still `expectedUpdatedAt` (no concurrent approval or edit).
   */
  approveRevision(revision: StoredRevision, head: TestCase, expectedUpdatedAt: string): Promise<boolean>;

  getRun(runKey: string): Promise<TestRun | undefined>;
  /** Create-if-absent; false when the run key exists (duplicate run). */
  createRun(run: TestRun): Promise<boolean>;
  /** The run with the highest run order below `beforeOrder` (or the highest overall). */
  latestRun(pageId: string, beforeOrder?: string): Promise<TestRun | undefined>;
}

export const revisionKey = (testId: string, revision: number): string => `${testId}:r${String(revision)}`;
