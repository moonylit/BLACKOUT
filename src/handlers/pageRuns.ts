import type { AsyncEvent } from '@forge/events';
import { PageJobSchema } from '../domain/pageEvent';

// Consumer: validates the job. Evaluation is added with the run service.
export function handler(event: AsyncEvent): void {
  const job = PageJobSchema.safeParse(event.body);
  if (!job.success) {
    console.warn('page-runs: dropped invalid job');
    return;
  }
  const { pageId, pageVersion, live } = job.data;
  console.info('page-runs: received', JSON.stringify({ pageId, pageVersion, live }));
}
