import { Queue } from '@forge/events';
import { randomBytes } from 'node:crypto';
import type { RunJob } from '../domain/pageEvent';
import type { AuthoringDeps } from './authoring';
import api from '@forge/api';
import { appPages } from './confluence';
import { remediationJira } from './jira';
import { kvsStore } from './kvsStore';
import type { RunDeps } from './runs';

// Production wiring of the services. Handlers import from here; tests build their own deps.

const queue = new Queue({ key: 'page-runs' });

export const now = (): string => new Date().toISOString();

const TEST_ID_BYTES = 5;
const newTestId = (): string => `t${Date.now().toString(36)}${randomBytes(TEST_ID_BYTES).toString('hex')}`;

/** Break alerts open tickets as the app (D-038): runs happen with nobody signed in. */
export const runDeps: RunDeps = {
  store: kvsStore,
  pages: appPages,
  now,
  alertJira: remediationJira(api.asApp()),
};
export const authoringDeps: AuthoringDeps = { store: kvsStore, pages: appPages, now, newTestId };

/** Most events in one push (Forge async events limit). */
const MAX_EVENTS_PER_PUSH = 50;

const event = (job: RunJob) => ({ body: job, concurrency: { key: `page-${job.pageId}`, limit: 1 } });

/** Queues one run per page at a time (ARCHITECTURE §7.1, verified in F5). */
export async function enqueueRun(job: RunJob): Promise<void> {
  await queue.push(event(job));
}

/** Queues many runs, in pushes of at most 50 events. */
export async function enqueueRuns(jobs: readonly RunJob[]): Promise<void> {
  for (let i = 0; i < jobs.length; i += MAX_EVENTS_PER_PUSH) {
    await queue.push(jobs.slice(i, i + MAX_EVENTS_PER_PUSH).map(event));
  }
}
