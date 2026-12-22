import { Filter, FilterConditions, kvs, Sort, WhereConditions } from '@forge/kvs';
import { z } from 'zod';
import { IncidentLinkSchema, incidentLinkKey, type IncidentLink } from '../domain/incidents';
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
import { AlertSettingSchema, type AlertSetting } from '../domain/alerts';
import { RemediationSchema, type Remediation } from '../domain/remediation';
import { revisionKey, type Store } from './store';
import {
  minimalCase,
  minimalRemediation,
  minimalRevision,
  minimalRun,
  minimalRunbook,
} from './privacyProjection';

// Custom Entity Store implementation (ARCHITECTURE §5). Values are parsed on read; records
// that fail parsing are treated as absent and never returned to callers. Every runbook write is
// a whole-record replacement conditioned on the `updatedAt` that was read.

const RUNBOOK = 'runbook';
const TEST_CASE = 'test_case';
const TEST_REVISION = 'test_revision';
const TEST_RUN = 'test_run';
const INCIDENT_LINK = 'incident_link';
const REMEDIATION = 'remediation';
/** Links read for one incident's panel. */
const MAX_LINKS = 100;
/** Largest page a query returns. */
const QUERY_PAGE = 100;
/** Forge's automatic index on each entity's key. */
const BY_KEY = 'by-key';
/** Plain KVS key holding where the next reconciliation sweep continues. */
const RECONCILE_POSITION = 'reconcile-position';
/** Break alert settings hold no account or content, so they are plain keys, not an entity. */
const alertKey = (pageId: string): string => `alerts:${pageId}`;
const ReconcilePositionSchema = z.object({ after: z.string().min(1).optional() });
/** Pages read for one page's tests: covers MAX_OPEN_TESTS_PER_PAGE plus retired tests. */
const MAX_TEST_QUERY_PAGES = 20;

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

/** Condition for a compare-and-set on records that carry an `updatedAt`. */
const unchangedSince = <T extends { updatedAt: string }>(updatedAt: string) =>
  new Filter<T>().and('updatedAt', FilterConditions.equalTo(updatedAt));

export const kvsStore: Store = {
  async getRunbook(pageId) {
    return parsed<Runbook>(RunbookSchema, await kvs.entity<Runbook>(RUNBOOK).get(pageId));
  },
  createRunbook(runbook) {
    return unlessLostRace(() =>
      kvs.entity<Runbook>(RUNBOOK).set(runbook.pageId, minimalRunbook(runbook), createOnly),
    );
  },
  replaceRunbook(next, expectedUpdatedAt) {
    return unlessLostRace(() =>
      kvs
        .transact()
        .set(next.pageId, minimalRunbook(next), {
          entityName: RUNBOOK,
          conditions: unchangedSince(expectedUpdatedAt),
        })
        .execute(),
    );
  },
  async listRunbooks(cursor) {
    let query = kvs.entity<Runbook>(RUNBOOK).query().index('status').limit(QUERY_PAGE);
    if (cursor !== undefined) query = query.cursor(cursor);
    const page = await query.getMany();
    return {
      runbooks: page.results.flatMap((r) => parsed<Runbook>(RunbookSchema, r.value) ?? []),
      ...(page.nextCursor ? { cursor: page.nextCursor } : {}),
    };
  },

  async listRunbooksAfter(after, cursor) {
    let query = kvs.entity<Runbook>(RUNBOOK).query().index(BY_KEY).limit(QUERY_PAGE);
    if (after !== undefined) query = query.where(WhereConditions.greaterThan(after));
    if (cursor !== undefined) query = query.cursor(cursor);
    const page = await query.getMany();
    return {
      runbooks: page.results.flatMap((r) => parsed<Runbook>(RunbookSchema, r.value) ?? []),
      ...(page.nextCursor ? { cursor: page.nextCursor } : {}),
    };
  },

  async getAlertSetting(pageId) {
    const stored = AlertSettingSchema.safeParse(await kvs.get(alertKey(pageId)));
    return stored.success ? stored.data : undefined;
  },
  async putAlertSetting(setting: AlertSetting) {
    await kvs.set(alertKey(setting.pageId), AlertSettingSchema.parse(setting));
  },
  async deleteAlertSetting(pageId) {
    await kvs.delete(alertKey(pageId));
  },
  async getReconcilePosition() {
    const stored = ReconcilePositionSchema.safeParse(await kvs.get(RECONCILE_POSITION));
    return stored.success ? stored.data.after : undefined;
  },
  async setReconcilePosition(after) {
    await kvs.set(RECONCILE_POSITION, after === undefined ? {} : { after });
  },

  async getTestCase(testId) {
    return parsed<TestCase>(TestCaseSchema, await kvs.entity<TestCase>(TEST_CASE).get(testId));
  },
  async createTestCase(input, links = []) {
    const testCase = await minimalCase(input);
    if (links.length === 0) {
      return unlessLostRace(() => kvs.entity<TestCase>(TEST_CASE).set(testCase.testId, testCase, createOnly));
    }
    // Test IDs are random, so the transaction (which has no create-only policy) cannot overwrite one.
    let tx = kvs.transact().set(testCase.testId, testCase, { entityName: TEST_CASE });
    for (const link of links) tx = tx.set(incidentLinkKey(link), link, { entityName: INCIDENT_LINK });
    return unlessLostRace(() => tx.execute());
  },
  async replaceTestCase(input, expectedUpdatedAt) {
    const testCase = await minimalCase(input);
    return unlessLostRace(() =>
      kvs
        .transact()
        .set(testCase.testId, testCase, {
          entityName: TEST_CASE,
          conditions: unchangedSince(expectedUpdatedAt),
        })
        .execute(),
    );
  },
  async listTestCases(pageId) {
    const found: TestCase[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_TEST_QUERY_PAGES; page += 1) {
      let query = kvs
        .entity<TestCase>(TEST_CASE)
        .query()
        .index('by-page', { partition: [pageId] })
        .limit(QUERY_PAGE);
      if (cursor !== undefined) query = query.cursor(cursor);
      const result = await query.getMany();
      found.push(...result.results.flatMap((r) => parsed<TestCase>(TestCaseSchema, r.value) ?? []));
      cursor = result.nextCursor;
      if (!cursor) break;
    }
    return found;
  },

  async listIncidentLinks(issueId) {
    const result = await kvs
      .entity<IncidentLink>(INCIDENT_LINK)
      .query()
      .index('by-issue', { partition: [issueId] })
      .limit(MAX_LINKS)
      .getMany();
    return result.results.flatMap((r) => parsed<IncidentLink>(IncidentLinkSchema, r.value) ?? []);
  },

  async getRevision(testId, revision) {
    return parsed<StoredRevision>(
      StoredRevisionSchema,
      await kvs.entity<StoredRevision>(TEST_REVISION).get(revisionKey(testId, revision)),
    );
  },
  async commitTestChange({ head, expectedHeadUpdatedAt, revision, runbook, expectedRunbookUpdatedAt }) {
    let tx = kvs.transact();
    if (revision) {
      tx = tx.set(revisionKey(revision.testId, revision.revision), await minimalRevision(revision), {
        entityName: TEST_REVISION,
      });
    }
    const projected = await minimalCase(head);
    return unlessLostRace(() =>
      tx
        .set(head.testId, projected, {
          entityName: TEST_CASE,
          conditions: unchangedSince(expectedHeadUpdatedAt),
        })
        .set(runbook.pageId, minimalRunbook(runbook), {
          entityName: RUNBOOK,
          conditions: unchangedSince(expectedRunbookUpdatedAt),
        })
        .execute(),
    );
  },

  async getRun(runKey) {
    return parsed<TestRun>(TestRunSchema, await kvs.entity<TestRun>(TEST_RUN).get(runKey));
  },
  async listRecentRuns(pageId, limit) {
    const result = await kvs
      .entity<TestRun>(TEST_RUN)
      .query()
      .index('by-page-order', { partition: [pageId] })
      .sort(Sort.DESC)
      .limit(Math.min(limit, QUERY_PAGE))
      .getMany();
    return result.results.flatMap((r) => parsed<TestRun>(TestRunSchema, r.value) ?? []);
  },
  createRun(run) {
    return unlessLostRace(() => kvs.entity<TestRun>(TEST_RUN).set(run.runKey, minimalRun(run), createOnly));
  },

  async getRemediation(dedupeKey) {
    return parsed<Remediation>(RemediationSchema, await kvs.entity<Remediation>(REMEDIATION).get(dedupeKey));
  },
  async createRemediation(input) {
    const remediation = await minimalRemediation(input);
    return unlessLostRace(() =>
      kvs.entity<Remediation>(REMEDIATION).set(remediation.dedupeKey, remediation, createOnly),
    );
  },
  async replaceRemediation(input, expectedUpdatedAt) {
    const remediation = await minimalRemediation(input);
    return unlessLostRace(() =>
      kvs
        .transact()
        .set(remediation.dedupeKey, remediation, {
          entityName: REMEDIATION,
          conditions: unchangedSince(expectedUpdatedAt),
        })
        .execute(),
    );
  },
  async listRemediations(pageId) {
    const result = await kvs
      .entity<Remediation>(REMEDIATION)
      .query()
      .index('by-page', { partition: [pageId] })
      .limit(QUERY_PAGE)
      .getMany();
    return result.results.flatMap((r) => parsed<Remediation>(RemediationSchema, r.value) ?? []);
  },
};
