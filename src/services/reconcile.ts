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

/** One RECONCILE job per runbook that has tests or a published run, up to the sweep limit. */
export async function reconcileJobs(store: Store): Promise<RunJob[]> {
  const jobs: RunJob[] = [];
  let cursor: string | undefined;
  let pages = 0;
  do {
    const page = await store.listRunbooks(cursor);
    pages += 1;
    for (const runbook of page.runbooks.filter(needsRuns)) {
      if (jobs.length >= MAX_RECONCILED_RUNBOOKS) return jobs;
      jobs.push({ pageId: runbook.pageId, trigger: 'RECONCILE' });
    }
    cursor = page.cursor;
  } while (cursor && pages < MAX_PAGES);
  return jobs;
}
