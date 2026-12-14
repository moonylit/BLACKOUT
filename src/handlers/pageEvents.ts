import { rejectionPaths, toPageJob } from '../domain/pageEvent';
import { kvsStore } from '../services/kvsStore';
import { enqueueRun } from '../services/runtime';

// Trigger: reduce the event to identifiers and queue a run, only for pages with an active runbook.
export async function handler(event: unknown): Promise<void> {
  const job = toPageJob(event);
  if (!job) {
    console.info('page-events: ignored', JSON.stringify(rejectionPaths(event)));
    return;
  }
  const runbook = await kvsStore.getRunbook(job.pageId);
  if (runbook?.status !== 'ACTIVE') return;
  await enqueueRun({ ...job, trigger: 'EVENT' });
}
