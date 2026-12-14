import { Queue } from '@forge/events';
import { rejectionPaths, toPageJob } from '../domain/pageEvent';

const queue = new Queue({ key: 'page-runs' });

// Trigger: reduce the event to identifiers and queue one run per page at a time.
export async function handler(event: unknown): Promise<void> {
  const job = toPageJob(event);
  if (!job) {
    console.info('page-events: ignored', JSON.stringify(rejectionPaths(event)));
    return;
  }
  await queue.push({ body: job, concurrency: { key: `page-${job.pageId}`, limit: 1 } });
}
