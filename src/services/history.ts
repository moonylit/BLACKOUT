import type { RemediationCounts, RunHistory, RunSummaryView, TestRun } from '../domain/records';
import type { PageAccess } from './confluence';
import { ServiceError } from './errors';
import type { Store } from './store';

// A runbook's recent history for the report's version timeline (D-033). Only run summaries:
// no snippets, explanations or editors, and only for users who can view the page now.

/** Page versions shown. */
export const MAX_HISTORY_VERSIONS = 10;
/** Runs read to find them; reruns of one version (Run now, test changes) share a version. */
const RUNS_READ = 40;

function summaryOf(run: TestRun): RunSummaryView {
  const ids = (pred: (r: TestRun['results'][number]) => boolean): string[] =>
    run.results.filter(pred).map((r) => r.testId);
  return {
    pageVersion: run.pageVersion,
    finishedAt: run.finishedAt,
    trigger: run.trigger,
    summary: run.summary,
    gaps: run.results.filter((r) => r.outcome === 'FAIL' && r.lastPassingVersion === undefined).length,
    regressed: ids((r) => r.transition === 'REGRESSED'),
    fixed: ids((r) => r.transition === 'FIXED'),
    failing: ids((r) => r.outcome === 'FAIL'),
  };
}

const COUNTED: Record<string, keyof RemediationCounts | undefined> = {
  OPEN: 'open',
  CLAIMED: 'pending',
  DONE: 'resolved',
  FAILED: undefined,
};

export async function runHistory(store: Store, access: PageAccess, pageId: string): Promise<RunHistory> {
  if ((await access.viewedVersion(pageId)) === undefined) {
    throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  }
  const runbook = await store.getRunbook(pageId);
  const empty = { pageId, versions: [], remediations: { open: 0, pending: 0, resolved: 0 } };
  if (!runbook) return empty;
  const [runs, remediations] = await Promise.all([
    store.listRecentRuns(pageId, RUNS_READ),
    store.listRemediations(pageId).catch(() => []),
  ]);
  // Newest first: the first run seen for a version is its latest evaluation. Runs from an earlier
  // document history (epoch) describe versions that no longer exist and are never shown.
  const latest = new Map<number, TestRun>();
  for (const run of runs) {
    if (run.epoch !== runbook.epoch || latest.has(run.pageVersion)) continue;
    latest.set(run.pageVersion, run);
  }
  const versions = [...latest.values()]
    .sort((a, b) => b.pageVersion - a.pageVersion)
    .slice(0, MAX_HISTORY_VERSIONS)
    .reverse()
    .map(summaryOf);
  const counts = { ...empty.remediations };
  for (const r of remediations) {
    const key = COUNTED[r.status];
    if (key) counts[key] += 1;
  }
  return { pageId, versions, remediations: counts };
}
