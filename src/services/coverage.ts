import type { CoverageGaps, UnprotectedRunbook } from '../domain/records';
import { mapLimit, type PageAccess, type SpacePage, type SpacePageLister } from './confluence';
import { visibleRunbookRecords } from './insight';
import type { Store } from './store';

// Runbooks without tests (D-037). BLACKOUT has no list of a site's runbooks, so it looks only in
// the spaces where the user can already see BLACKOUT runbooks, and counts a page as a runbook by
// its title or by sitting under a "Runbooks" page. Pages are listed as the user, so Confluence
// shows only what they may view; titles are returned, never stored.

export const MAX_SCANNED_SPACES = 5;
export const MAX_PAGES_PER_SPACE = 1000;
export const MAX_UNPROTECTED = 100;
const SPACE_CONCURRENCY = 3;
const LOOKUP_CONCURRENCY = 10;
/** Parents followed upwards, so a cycle or a deep tree stays bounded. */
const MAX_DEPTH = 20;

/** Words in a title that mark a recovery document. */
const RUNBOOK_TITLE = /\b(run ?books?|playbooks?|recovery|failover|rollback)\b/i;
/** A page that collects runbooks: everything under it counts as one. */
const COLLECTION_TITLE = /\b(run ?books|playbooks)\b/i;

/** Why a page counts as a runbook, or undefined when it does not. */
export function runbookReason(
  page: SpacePage,
  byId: ReadonlyMap<string, SpacePage>,
): UnprotectedRunbook['reason'] | undefined {
  if (RUNBOOK_TITLE.test(page.title)) return 'TITLE';
  const seen = new Set<string>([page.pageId]);
  let parentId = page.parentId;
  for (let depth = 0; parentId !== undefined && depth < MAX_DEPTH; depth += 1) {
    if (seen.has(parentId)) return undefined;
    seen.add(parentId);
    const parent = byId.get(parentId);
    if (!parent) return undefined;
    if (COLLECTION_TITLE.test(parent.title)) return 'UNDER_RUNBOOKS';
    parentId = parent.parentId;
  }
  return undefined;
}

/** The spaces of the runbooks the user can view, the space with most runbooks first. */
function spacesOf(spaceIds: readonly string[]): string[] {
  const counts = new Map<string, number>();
  for (const id of spaceIds) counts.set(id, (counts.get(id) ?? 0) + 1);
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([id]) => id);
}

/** Runbook pages without BLACKOUT tests in the spaces the user's visible runbooks are in. */
export async function coverageGaps(
  store: Store,
  access: PageAccess,
  lister: SpacePageLister,
): Promise<CoverageGaps> {
  const known = await visibleRunbookRecords(store, access);
  const spaces = spacesOf(known.map((k) => k.runbook.spaceId));
  const scanned = spaces.slice(0, MAX_SCANNED_SPACES);
  const lists = await mapLimit(scanned, SPACE_CONCURRENCY, (spaceId) =>
    lister.list(spaceId, MAX_PAGES_PER_SPACE),
  );
  const watched = new Set(known.map((k) => k.runbook.pageId));
  const matches: UnprotectedRunbook[] = [];
  for (const list of lists) {
    const byId = new Map(list.pages.map((p) => [p.pageId, p]));
    for (const page of list.pages) {
      if (watched.has(page.pageId)) continue;
      const reason = runbookReason(page, byId);
      if (reason) matches.push({ pageId: page.pageId, title: page.title, reason });
    }
  }
  // A page can have a runbook record the visible list did not reach (it is capped): read directly.
  const stored = await mapLimit(matches, LOOKUP_CONCURRENCY, (m) => store.getRunbook(m.pageId));
  const unprotected = matches
    .filter((_, i) => stored[i] === undefined)
    .sort((a, b) => a.title.localeCompare(b.title));
  return {
    spaces: scanned.length,
    pages: unprotected.slice(0, MAX_UNPROTECTED),
    truncated:
      spaces.length > scanned.length ||
      unprotected.length > MAX_UNPROTECTED ||
      lists.some((l) => l.truncated),
  };
}
