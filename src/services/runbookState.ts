import type { Health, Runbook, SuiteMember, TestRun } from '../domain/records';
import { TransientError } from './errors';
import type { Store } from './store';
import { suiteRevisionOf } from './suite';

// The mutable state of a runbook and the only ways it changes (H3). Every write replaces the
// whole runbook conditionally on the `updatedAt` that was read, so concurrent writers never
// overwrite each other's fields; the loser re-reads and re-applies its change. The changes
// themselves are monotonic: the suite sequence only grows, the published run only moves to a
// higher run order within the epoch, and a status only yields to a newer observation.

const RUNBOOK_WRITE_ATTEMPTS = 6;
/** HTTP-like status for a lost race that is worth retrying. */
export const CONFLICT_STATUS = 409;

export const EMPTY_HEALTH: Health = { pass: 0, fail: 0, review: 0, total: 0 };

/** Next `updatedAt`: the clock, or one millisecond after the previous value if the clock is behind. */
export function nextStamp(previous: string, now: string): string {
  if (now > previous) return now;
  const prior = Date.parse(previous);
  return Number.isNaN(prior) ? now : new Date(prior + 1).toISOString();
}

const sameMember = (m: SuiteMember, r: { testId: string; revision: number }): boolean =>
  m.testId === r.testId && m.revision === r.revision;

/**
 * Health of the current suite from a run. Only results for current members at the same revision
 * count; members the run did not evaluate are pending (counted in `total` only). Retired tests
 * never count (H5).
 */
export function healthOf(suite: readonly SuiteMember[], run: TestRun | undefined): Health {
  const health = { ...EMPTY_HEALTH, total: suite.length };
  for (const member of suite) {
    const result = run?.results.find((r) => sameMember(member, r));
    if (result?.outcome === 'PASS') health.pass += 1;
    if (result?.outcome === 'FAIL') health.fail += 1;
    if (result?.outcome === 'REVIEW_REQUIRED') health.review += 1;
  }
  return health;
}

const sortMembers = (suite: readonly SuiteMember[]): SuiteMember[] =>
  [...suite].sort((a, b) => (a.testId < b.testId ? -1 : a.testId > b.testId ? 1 : 0));

/** The runbook with a new suite: a new identity, the next sequence and health for that suite. */
export function withSuite(
  runbook: Runbook,
  suite: readonly SuiteMember[],
  latest: TestRun | undefined,
): Runbook {
  const members = sortMembers(suite);
  return {
    ...runbook,
    suite: members,
    suiteRevision: suiteRevisionOf(members),
    suiteSeq: runbook.suiteSeq + 1,
    health: healthOf(members, latest?.epoch === runbook.epoch ? latest : undefined),
  };
}

/** Whether a status observed at `observedAt` is newer than the stored one. */
const isNewer = (runbook: Runbook, observedAt: string): boolean =>
  runbook.statusAt === undefined || observedAt > runbook.statusAt;

/** Records an availability observation; null when it is older than the stored one. */
export function withStatus(runbook: Runbook, status: Runbook['status'], observedAt: string): Runbook | null {
  // Every newer observation is recorded, even one that keeps the status: otherwise an older
  // observation written later would look newer than it is.
  if (!isNewer(runbook, observedAt)) return null;
  return { ...runbook, status, statusAt: observedAt };
}

/**
 * Publishes a run (H4): moves the runbook to it if it is the newest run of the epoch, and marks
 * the page active if reading it succeeded more recently than any other observation. Publishing
 * the already published run again repairs its health. Null when nothing changes.
 */
export function withRun(
  runbook: Runbook,
  run: TestRun,
  suite: readonly SuiteMember[],
  observedAt: string,
  title: string,
): Runbook | null {
  let next = runbook.suite === undefined ? { ...runbook, suite: sortMembers(suite) } : runbook;
  let changed = next !== runbook;
  const sameEpoch = (run.epoch ?? -1) === runbook.epoch;
  const advance = sameEpoch && run.runOrder > runbook.latestRunOrder;
  const isLatest = sameEpoch && run.runKey === runbook.latestRunKey;
  if (advance || isLatest) {
    const health = healthOf(next.suite ?? [], run);
    if (advance || JSON.stringify(health) !== JSON.stringify(runbook.health) || runbook.title !== title) {
      next = {
        ...next,
        latestRunOrder: advance ? run.runOrder : runbook.latestRunOrder,
        latestRunKey: run.runKey,
        health,
        title,
      };
      changed = true;
    }
  }
  // A successful read is an observation too; record it whenever it is the newest (both directions).
  if (isNewer(next, observedAt)) {
    next = { ...next, status: 'ACTIVE', statusAt: observedAt };
    changed = true;
  }
  return changed ? next : null;
}

/** Starts a new epoch after the page's version history was rewritten (H8). */
export function withNewEpoch(runbook: Runbook, suite: readonly SuiteMember[]): Runbook {
  const next: Runbook = {
    ...runbook,
    suite: sortMembers(suite),
    epoch: runbook.epoch + 1,
    health: healthOf(suite, undefined),
  };
  delete next.latestRunKey;
  return next;
}

/**
 * Applies `change` to the current runbook with a conditional write, re-reading and re-applying
 * it when another writer got there first. `change` returns null when there is nothing to write.
 * Throws a retryable error if the runbook keeps changing.
 */
export async function updateRunbook(
  store: Store,
  pageId: string,
  now: () => string,
  change: (current: Runbook) => Promise<Runbook | null> | Runbook | null,
): Promise<Runbook | undefined> {
  for (let attempt = 0; attempt < RUNBOOK_WRITE_ATTEMPTS; attempt += 1) {
    const current = await store.getRunbook(pageId);
    if (!current) return undefined;
    const next = await change(current);
    if (!next) return current;
    const stamped: Runbook = { ...next, updatedAt: nextStamp(current.updatedAt, now()) };
    if (await store.replaceRunbook(stamped, current.updatedAt)) return stamped;
  }
  throw new TransientError(CONFLICT_STATUS);
}
