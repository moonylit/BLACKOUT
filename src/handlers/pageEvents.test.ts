import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { FakeKvs } from '../../test/fakes/fakeKvs';

// Page events reach every runbook that can recover, not only active ones (M6).

const enqueued: unknown[] = [];
vi.mock('../services/runtime', () => ({
  enqueueRun: (job: unknown) => {
    enqueued.push(job);
    return Promise.resolve();
  },
}));

const { handler } = await import('./pageEvents');

const event = (pageId: string, version: number) => ({
  eventType: 'avi:confluence:updated:page',
  content: { id: pageId, type: 'page', status: 'current', version: { number: version } },
});

const runbook = (pageId: string, status: string) => ({
  pageId,
  spaceId: '100',
  title: 'Payments',
  suiteRevision: 'x',
  suiteSeq: 1,
  latestRunOrder: '0',
  health: { pass: 0, fail: 0, review: 0, total: 1 },
  status,
  createdAt: 'c',
  updatedAt: 'c',
});

let kvs: FakeKvs;
let uninstall: () => void;
beforeEach(() => {
  enqueued.length = 0;
  kvs = new FakeKvs();
  uninstall = kvs.install();
});
afterEach(() => {
  uninstall();
});

describe('page events', () => {
  test('queue a run for inaccessible and orphaned runbooks so they can recover', async () => {
    kvs.put('runbook', '11', runbook('11', 'INACCESSIBLE'));
    kvs.put('runbook', '12', runbook('12', 'ORPHANED'));
    await handler(event('11', 4));
    await handler(event('12', 2));
    expect(enqueued).toEqual([
      { pageId: '11', pageVersion: 4, live: false, trigger: 'EVENT' },
      { pageId: '12', pageVersion: 2, live: false, trigger: 'EVENT' },
    ]);
  });

  test('ignore pages without a runbook and unsupported live docs', async () => {
    kvs.put('runbook', '13', runbook('13', 'UNSUPPORTED_LIVE_DOC'));
    await handler(event('13', 2));
    await handler(event('14', 2));
    expect(enqueued).toEqual([]);
  });
});
