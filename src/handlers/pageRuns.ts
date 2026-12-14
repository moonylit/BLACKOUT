import { InvocationError, InvocationErrorCode, type AsyncEvent } from '@forge/events';
import { RunJobSchema } from '../domain/pageEvent';
import { TransientError } from '../services/errors';
import { runPage } from '../services/runs';
import { runDeps } from '../services/runtime';

// Consumer: one run per job, as the app. Transient Confluence errors, lost storage races and
// versions not yet visible are retried by the queue (M6); other errors are retried by the platform.

const DEFAULT_RETRY_SECONDS = 60;

export async function handler(event: AsyncEvent): Promise<InvocationError | undefined> {
  const job = RunJobSchema.safeParse(event.body);
  if (!job.success) {
    console.warn('page-runs: dropped invalid job');
    return undefined;
  }
  const { pageId, trigger, pageVersion } = job.data;
  try {
    const outcome = await runPage(runDeps, pageId, trigger, pageVersion === undefined ? {} : { pageVersion });
    const detail = outcome.kind === 'RAN' || outcome.kind === 'EXISTING' ? outcome.run.summary : outcome;
    console.info('page-runs: done', JSON.stringify({ pageId, trigger, kind: outcome.kind, detail }));
    return undefined;
  } catch (error) {
    if (error instanceof TransientError) {
      console.warn('page-runs: retrying', JSON.stringify({ pageId, status: error.status }));
      return new InvocationError({
        retryAfter: error.retryAfterSeconds ?? DEFAULT_RETRY_SECONDS,
        retryReason:
          error.status === 429
            ? InvocationErrorCode.FUNCTION_UPSTREAM_RATE_LIMITED
            : InvocationErrorCode.FUNCTION_RETRY_REQUEST,
      });
    }
    throw error;
  }
}
