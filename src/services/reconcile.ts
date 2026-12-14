import type { RunJob } from '../domain/pageEvent';
import type { Runbook } from '../domain/records';
import type { Store } from './store';

// Reconciliation (M6, ARCHITECTURE §7.1): missed page events, approvals whose run was never
// queued, runs stored without publication and pages whose access was restored all converge on
// the next sweep, because a run repairs whatever is incomplete and is a no-op otherwise.

/** Runs queued per sweep: below the 500 events a minute an installation may push. */
export const MAX_RECONCILED_RUNBOOKS = 400;
/** Index pages read per sweep, so a sweep always ends. */
const MAX_PAGES = 50;

const needsRuns = (r: Runbook): boolean =>
  r.status !== 'UNSUPPORTED_LIVE_DOC' && ((r.suite?.length ?? 1) > 0 || r.latestRunKey !== undefined);

/**
 * One RECONCILE job per runbook that has tests or a published run, up to the sweep limit. Sweeps
 * walk the runbooks in page-ID order and continue where the previous sweep stopped, wrapping
 * around, so every runbook is reached within ceil(n / limit) sweeps however many there are.
 */
export async function reconcileJobs(store: Store): Promise<RunJob[]> {
  const start = await store.getReconcilePosition();
  const jobs: RunJob[] = [];
  let examined: string | undefined;
  let pages = 0;
  // First the runbooks after the stored position, then from the beginning up to it.
  for (const after of start === undefined ? [undefined] : [start, undefined]) {
    let cursor: string | undefined;
    let wrapped = false;
    do {
      if (pages >= MAX_PAGES) {
        await store.setReconcilePosition(examined ?? start);
        return jobs;
      }
      const page = await store.listRunbooksAfter(after, cursor);
      pages += 1;
      for (const runbook of page.runbooks) {
        if (after === undefined && start !== undefined && runbook.pageId > start) {
          wrapped = true; // back where this sweep began
          break;
        }
        if (needsRuns(runbook)) {
          if (jobs.length >= MAX_RECONCILED_RUNBOOKS) {
            await store.setReconcilePosition(examined ?? start);
            return jobs;
          }
          jobs.push({ pageId: runbook.pageId, trigger: 'RECONCILE' });
        }
        examined = runbook.pageId;
      }
      cursor = page.cursor;
    } while (cursor && !wrapped);
  }
  // A complete sweep: the next one starts from the beginning.
  await store.setReconcilePosition(undefined);
  return jobs;
}
