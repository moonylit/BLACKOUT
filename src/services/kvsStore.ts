import { Filter, FilterConditions, kvs, Sort, WhereConditions } from '@forge/kvs';
import {
  RunbookSchema,
  StoredRevisionSchema,
  TestCaseSchema,
  TestRunSchema,
  type Runbook,
  type StoredRevision,
  type TestCase,
  type TestRun,
} from '../domain/records';
import { revisionKey, type Store } from './store';

// Custom Entity Store implementation (ARCHITECTURE §5). Values are parsed on read; records
// that fail parsing are treated as absent and never returned to callers.

const RUNBOOK = 'runbook';
const TEST_CASE = 'test_case';
const TEST_REVISION = 'test_revision';
const TEST_RUN = 'test_run';
const MAX_TESTS_PER_PAGE = 100;

/** Error codes of a failed transaction condition or create-if-absent (verified in F5). */
const LOST_RACE: ReadonlySet<string> = new Set(['CONDITIONAL_CHECK_FAILED', 'KEY_CONFLICT']);

async function unlessLostRace(write: () => Promise<unknown>): Promise<boolean> {
  try {
    await write();
    return true;
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && LOST_RACE.has(code)) return false;
    throw error;
  }
}

function parsed<T>(
  schema: { safeParse: (v: unknown) => { success: boolean; data?: T } },
  value: unknown,
): T | undefined {
  if (value === undefined || value === null) return undefined;
  const result = schema.safeParse(value);
  if (!result.success) console.warn('store: dropped a record that failed validation');
  return result.success ? result.data : undefined;
}

const createOnly = { keyPolicy: 'FAIL_IF_EXISTS' } as const;

export const kvsStore: Store = {
  async getRunbook(pageId) {
    return parsed<Runbook>(RunbookSchema, await kvs.entity<Runbook>(RUNBOOK).get(pageId));
  },
  createRunbook(runbook) {
    return unlessLostRace(() => kvs.entity<Runbook>(RUNBOOK).set(runbook.pageId, runbook, createOnly));
  },
  async updateSuite(pageId, expectedSeq, suiteRevision, updatedAt) {
    const current = await this.getRunbook(pageId);
    if (current?.suiteSeq !== expectedSeq) return false;
    const next: Runbook = { ...current, suiteRevision, suiteSeq: expectedSeq + 1, updatedAt };
    return unlessLostRace(() =>
      kvs
        .transact()
        .set(pageId, next, {
          entityName: RUNBOOK,
          conditions: new Filter<Runbook>().and('suiteSeq', FilterConditions.equalTo(expectedSeq)),
        })
        .execute(),
    );
  },
  async advanceRunbook(pageId, runOrder, patch) {
    const current = await this.getRunbook(pageId);
    if (!current || current.latestRunOrder >= runOrder) return false;
    const next: Runbook = { ...current, ...patch, latestRunOrder: runOrder, status: 'ACTIVE' };
    return unlessLostRace(() =>
      kvs
        .transact()
        .set(pageId, next, {
          entityName: RUNBOOK,
          conditions: new Filter<Runbook>().and('latestRunOrder', FilterConditions.lessThan(runOrder)),
        })
        .execute(),
    );
  },
  async setRunbookStatus(pageId, status, updatedAt) {
    const current = await this.getRunbook(pageId);
    if (current) await kvs.entity<Runbook>(RUNBOOK).set(pageId, { ...current, status, updatedAt });
  },
  async listRunbooks(limit) {
    const page = await kvs.entity<Runbook>(RUNBOOK).query().index('status').limit(limit).getMany();
    return page.results.flatMap((r) => parsed<Runbook>(RunbookSchema, r.value) ?? []);
  },

  async getTestCase(testId) {
    return parsed<TestCase>(TestCaseSchema, await kvs.entity<TestCase>(TEST_CASE).get(testId));
  },
  createTestCase(testCase) {
    return unlessLostRace(() => kvs.entity<TestCase>(TEST_CASE).set(testCase.testId, testCase, createOnly));
  },
  replaceTestCase(testCase, expectedUpdatedAt) {
    return unlessLostRace(() =>
      kvs
        .transact()
        .set(testCase.testId, testCase, {
          entityName: TEST_CASE,
          conditions: new Filter<TestCase>().and('updatedAt', FilterConditions.equalTo(expectedUpdatedAt)),
        })
        .execute(),
    );
  },
  async listTestCases(pageId) {
    const page = await kvs
      .entity<TestCase>(TEST_CASE)
      .query()
      .index('by-page', { partition: [pageId] })
      .limit(MAX_TESTS_PER_PAGE)
      .getMany();
    return page.results.flatMap((r) => parsed<TestCase>(TestCaseSchema, r.value) ?? []);
  },

  async getRevision(testId, revision) {
    return parsed<StoredRevision>(
      StoredRevisionSchema,
      await kvs.entity<StoredRevision>(TEST_REVISION).get(revisionKey(testId, revision)),
    );
  },
  approveRevision(revision, head, expectedUpdatedAt) {
    return unlessLostRace(() =>
      kvs
        .transact()
        .set(revisionKey(revision.testId, revision.revision), revision, { entityName: TEST_REVISION })
        .set(head.testId, head, {
          entityName: TEST_CASE,
          conditions: new Filter<TestCase>().and('updatedAt', FilterConditions.equalTo(expectedUpdatedAt)),
        })
        .execute(),
    );
  },

  async getRun(runKey) {
    return parsed<TestRun>(TestRunSchema, await kvs.entity<TestRun>(TEST_RUN).get(runKey));
  },
  createRun(run) {
    return unlessLostRace(() => kvs.entity<TestRun>(TEST_RUN).set(run.runKey, run, createOnly));
  },
  async latestRun(pageId, beforeOrder) {
    let query = kvs
      .entity<TestRun>(TEST_RUN)
      .query()
      .index('by-page-order', { partition: [pageId] })
      .sort(Sort.DESC)
      .limit(1);
    if (beforeOrder !== undefined) query = query.where(WhereConditions.lessThan(beforeOrder));
    const found = await query.getOne();
    return found ? parsed<TestRun>(TestRunSchema, found.value) : undefined;
  },
};
