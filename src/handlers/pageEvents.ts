import { rejectionPaths, toPageJob } from '../domain/pageEvent';
import { kvsStore } from '../services/kvsStore';
import { enqueueRun } from '../services/runtime';

// Trigger: reduce the event to identifiers and queue a run for pages with a runbook. Orphaned and
// inaccessible runbooks are queued too, so a restored page recovers on its next edit (M6).
export async function handler(event: unknown): Promise<void> {
  const job = toPageJob(event);
  if (!job) {
    console.info('page-events: ignored', JSON.stringify(rejectionPaths(event)));
    return;
  }
  const runbook = await kvsStore.getRunbook(job.pageId);
  if (!runbook || runbook.status === 'UNSUPPORTED_LIVE_DOC') return;
  await enqueueRun({ ...job, trigger: 'EVENT' });
}
