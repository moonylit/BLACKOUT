import { Queue } from '@forge/events';
import { randomBytes } from 'node:crypto';
import type { RunJob } from '../domain/pageEvent';
import type { AuthoringDeps } from './authoring';
import { appPages } from './confluence';
import { kvsStore } from './kvsStore';
import type { RunDeps } from './runs';

// Production wiring of the services. Handlers import from here; tests build their own deps.

const queue = new Queue({ key: 'page-runs' });

export const now = (): string => new Date().toISOString();

const TEST_ID_BYTES = 5;
const newTestId = (): string => `t${Date.now().toString(36)}${randomBytes(TEST_ID_BYTES).toString('hex')}`;

export const runDeps: RunDeps = { store: kvsStore, pages: appPages, now };
export const authoringDeps: AuthoringDeps = { store: kvsStore, pages: appPages, now, newTestId };

/** Queues one run per page at a time (ARCHITECTURE §7.1, verified in F5). */
export async function enqueueRun(job: RunJob): Promise<void> {
  await queue.push({ body: job, concurrency: { key: `page-${job.pageId}`, limit: 1 } });
}
