import { describe, expect, test } from 'vitest';
import { MemoryStore, fakeAccess } from '../../test/fakes/memoryStore';
import type { Runbook } from '../domain/records';
import type { PageAccess, SpacePage, SpacePageLister } from './confluence';
import { coverageGaps, runbookReason } from './coverage';

const runbook = (pageId: string, spaceId: string, total = 1): Runbook => ({
  pageId,
  spaceId,
  title: `Runbook ${pageId}`,
  suiteRevision: 'r',
  suiteSeq: 0,
  latestRunOrder: '0',
  health: { pass: total, fail: 0, review: 0, total },
  status: 'ACTIVE',
  createdAt: 'x',
  updatedAt: 'x',
  epoch: 0,
});

const page = (pageId: string, title: string, parentId?: string): SpacePage => ({
  pageId,
  title,
  ...(parentId ? { parentId } : {}),
});

/** Spaces as one user sees them; records which spaces were listed. */
function lister(spaces: Record<string, readonly SpacePage[]>, truncated = false) {
  const listed: string[] = [];
  const fake: SpacePageLister = {
    list: (spaceId) => {
      listed.push(spaceId);
      return Promise.resolve({ pages: spaces[spaceId] ?? [], truncated });
    },
  };
  return { fake, listed };
}

describe('runbookReason', () => {
  const byId = new Map(
    [
      page('1', 'Runbooks'),
      page('2', 'Payments', '1'),
      page('3', 'Queue', '2'),
      page('4', 'Team lunch'),
      page('5', 'Loop', '6'),
      page('6', 'Loop back', '5'),
    ].map((p) => [p.pageId, p]),
  );

  test('a title that names a recovery document counts', () => {
    for (const title of ['Payments runbook', 'DB failover', 'Run book: queue', 'Rollback plan', 'Playbook'])
      expect(runbookReason(page('9', title), byId)).toBe('TITLE');
  });

  test('a page anywhere under a Runbooks page counts', () => {
    expect(runbookReason(byId.get('2') as SpacePage, byId)).toBe('UNDER_RUNBOOKS');
    expect(runbookReason(byId.get('3') as SpacePage, byId)).toBe('UNDER_RUNBOOKS');
  });

  test('other pages do not, and a parent loop ends', () => {
    expect(runbookReason(byId.get('4') as SpacePage, byId)).toBeUndefined();
    expect(runbookReason(byId.get('5') as SpacePage, byId)).toBeUndefined();
    expect(runbookReason(page('7', 'Notes', 'missing'), byId)).toBeUndefined();
  });
});

describe('coverageGaps', () => {
  test('lists runbook pages without tests in the spaces of visible runbooks', async () => {
    const store = new MemoryStore();
    await store.createRunbook(runbook('10', 'S1'));
    await store.createRunbook(runbook('11', 'S1'));
    await store.createRunbook(runbook('20', 'S2', 0));
    const { fake, listed } = lister({
      S1: [page('10', 'Payments runbook'), page('12', 'Queue runbook'), page('13', 'Holiday rota')],
      S2: [page('20', 'Search runbook'), page('21', 'Runbooks'), page('22', 'Cache warmup', '21')],
    });
    const gaps = await coverageGaps(store, fakeAccess('u'), fake);
    // The space with most runbooks is read first; pages BLACKOUT already watches are left out.
    expect(listed).toEqual(['S1', 'S2']);
    expect(gaps.pages).toEqual([
      { pageId: '22', title: 'Cache warmup', reason: 'UNDER_RUNBOOKS' },
      { pageId: '12', title: 'Queue runbook', reason: 'TITLE' },
      { pageId: '21', title: 'Runbooks', reason: 'TITLE' },
    ]);
    expect(gaps).toMatchObject({ spaces: 2, truncated: false });
  });

  test('looks only in spaces of runbooks the user can view', async () => {
    const store = new MemoryStore();
    await store.createRunbook(runbook('10', 'S1'));
    await store.createRunbook(runbook('30', 'SECRET'));
    const access: PageAccess = { ...fakeAccess('u'), canView: (id) => Promise.resolve(id !== '30') };
    const { fake, listed } = lister({ S1: [], SECRET: [page('31', 'Secret runbook')] });
    const gaps = await coverageGaps(store, access, fake);
    expect(listed).toEqual(['S1']);
    expect(gaps.pages).toEqual([]);
  });

  test('says when a space had more pages than were read', async () => {
    const store = new MemoryStore();
    await store.createRunbook(runbook('10', 'S1'));
    const { fake } = lister({ S1: [page('12', 'Queue runbook')] }, true);
    expect((await coverageGaps(store, fakeAccess('u'), fake)).truncated).toBe(true);
  });

  test('with no runbooks yet there is nowhere to look', async () => {
    const { fake, listed } = lister({});
    expect(await coverageGaps(new MemoryStore(), fakeAccess('u'), fake)).toEqual({
      spaces: 0,
      pages: [],
      truncated: false,
    });
    expect(listed).toEqual([]);
  });
});
