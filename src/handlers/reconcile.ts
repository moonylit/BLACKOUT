import { Queue } from '@forge/events';
import { reconcileJobs } from '../services/reconcile';
import { kvsStore } from '../services/kvsStore';
import { enqueueRuns } from '../services/runtime';

// Scheduled hourly: queues a run for every runbook that could have missed an event or an
// interrupted operation. Runs that are already published cost one page read and no write.
export async function handler(): Promise<void> {
  // Serialize duplicate triggers per installation without blocking the page queue.
  await new Queue({ key: 'privacy' })
    .push({ body: { sweep: true }, concurrency: { key: 'privacy', limit: 1 } })
    .catch(() => {
      console.error('Privacy sweep not queued; will retry next hour');
    });
  const jobs = await reconcileJobs(kvsStore);
  await enqueueRuns(jobs);
  console.info('reconcile: queued', JSON.stringify({ runs: jobs.length }));
}
