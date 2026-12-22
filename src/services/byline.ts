import { EVALUATOR_VERSION } from '../engine/version';
import { canSeeSources } from './authoring';
import type { PageAccess, PageReader } from './confluence';
import { runMatchesPage } from './contentIdentity';
import { summarise } from './runs';
import type { Store } from './store';
import { suiteMembers } from './suite';

// The byline item's title, icon and tooltip (D-033): counts of approved tests passing on the
// version the user is viewing. Counts are shown only to users who can view the page and only
// for a run that evaluated the page's current content (version and content identity); anything else falls back to a neutral title or the static byline.

export interface BylineProperties {
  readonly title?: string;
  readonly icon?: string;
  readonly tooltip?: string;
}

const icon = (name: 'pass' | 'fail' | 'review' | 'pending'): string => `resource:ui;byline/${name}.svg`;

/**
 * A page without approved tests keeps the quiet label of the manifest: most pages are not
 * runbooks, so the byline names the app and nothing more. Opening it still offers to add tests.
 */
export const QUIET_BYLINE: BylineProperties = {
  title: 'BLACKOUT',
  icon: 'resource:ui;icon.svg',
  tooltip: 'Runbook regression tests',
};

/**
 * Drafts on the page that this user could approve: only editors see them, and only drafts whose
 * source incidents they can read (D-019). A count only; no draft text leaves storage.
 */
export async function draftsToApprove(store: Store, access: PageAccess, pageId: string): Promise<number> {
  if (!(await access.canEdit(pageId))) return 0;
  const drafts = (await store.listTestCases(pageId)).filter(
    (t) => t.status !== 'RETIRED' && t.draft !== undefined,
  );
  let count = 0;
  for (const test of drafts) {
    if (test.draft && (await canSeeSources(access, test.draft))) count += 1;
  }
  return count;
}

const draftsText = (n: number): string => `${String(n)} draft${n === 1 ? '' : 's'} to approve`;

export async function bylineProperties(
  store: Store,
  pages: PageReader,
  access: PageAccess,
  pageId: string,
): Promise<BylineProperties> {
  const viewed = await access.viewedVersion(pageId);
  if (viewed === undefined) return {};
  const runbook = await store.getRunbook(pageId);
  const suite = runbook ? await suiteMembers(store, runbook) : [];
  if (!runbook) return QUIET_BYLINE;
  // The draft count is extra: when its permission checks fail, the results are still shown.
  const drafts = await draftsToApprove(store, access, pageId).catch(() => 0);
  if (suite.length === 0) {
    // Drafts saved from Jira or Rovo wait here; the byline is where an editor finds them.
    return drafts > 0
      ? {
          title: draftsText(drafts),
          icon: icon('pending'),
          tooltip: 'Open BLACKOUT to review and approve them. Only approved tests run.',
        }
      : QUIET_BYLINE;
  }
  const withDrafts = (props: BylineProperties): BylineProperties =>
    drafts > 0 && props.tooltip ? { ...props, tooltip: `${props.tooltip}. ${draftsText(drafts)}` } : props;
  if (runbook.status !== 'ACTIVE') {
    return withDrafts({
      title: 'Tests unavailable',
      icon: icon('pending'),
      tooltip: 'BLACKOUT cannot read this page now, so its results are not current',
    });
  }
  const run = runbook.latestRunKey ? await store.getRun(runbook.latestRunKey) : undefined;
  const current =
    run !== undefined &&
    run.epoch === runbook.epoch &&
    run.pageVersion === viewed &&
    run.suiteSeq === runbook.suiteSeq &&
    run.evaluatorVersion === EVALUATOR_VERSION &&
    (await runMatchesPage(pages, run));
  if (!run || !current) {
    return withDrafts({
      title: 'Tests pending',
      icon: icon('pending'),
      tooltip: `Results pending for version ${String(viewed)}`,
    });
  }
  const s = summarise(
    run.results.filter((r) => suite.some((m) => m.testId === r.testId && m.revision === r.revision)),
  );
  const title = `Tests ${String(s.pass)}/${String(s.total)}`;
  if (s.fail > 0) {
    const regressions = s.regressions > 0 ? `, ${String(s.regressions)} newly` : '';
    return withDrafts({
      title,
      icon: icon('fail'),
      tooltip: `${String(s.fail)} approved test${s.fail === 1 ? '' : 's'} failing${regressions} on version ${String(viewed)}`,
    });
  }
  if (s.review > 0) {
    return withDrafts({
      title,
      icon: icon('review'),
      tooltip: `${String(s.review)} need review on version ${String(viewed)}`,
    });
  }
  return withDrafts({
    title,
    icon: icon('pass'),
    tooltip: `All approved tests pass on version ${String(viewed)}`,
  });
}
