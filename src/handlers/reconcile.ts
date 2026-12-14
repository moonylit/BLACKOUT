import { reconcileJobs } from '../services/reconcile';
import { kvsStore } from '../services/kvsStore';
import { enqueueRuns } from '../services/runtime';

// Scheduled hourly: queues a run for every runbook that could have missed an event or an
// interrupted operation (M6). Runs that are already published cost one page read and no write.
export async function handler(): Promise<void> {
  const jobs = await reconcileJobs(kvsStore);
  await enqueueRuns(jobs);
  console.info('reconcile: queued', JSON.stringify({ runs: jobs.length }));
}
