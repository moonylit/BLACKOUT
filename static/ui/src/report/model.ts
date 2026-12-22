import { describeAssertion } from '../../../../src/domain/assertionText';
import type { PageState, ResultView, RunSummaryView, TestView } from '../../../../src/domain/records';
import type { Assertion, ReasonCode } from '../../../../src/domain/schemas';
import type { CoverageSegment } from '../ui/CoverageStrip';
import { matchLabel, resultStatus, type Status } from '../ui/status';

// What the report shows, derived only from the page view: one line per check of each approved
// test in the latest run. Evidence (section, snippet) exists only when the server returned it,
// which it does only for a current run of the version the user is viewing.

export interface CheckLine {
  readonly key: string;
  readonly testId: string;
  readonly testTitle: string;
  readonly procedure?: string;
  readonly revision: number;
  readonly checkId: string;
  readonly requirement: string;
  readonly status: Status;
  readonly reason: ReasonCode;
  readonly match: string;
  readonly section?: string;
  readonly snippet?: string;
  readonly sources: readonly string[];
}

export const capitalised = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** An assertion as plain words, without its "id: " prefix. */
export function requirementText(assertion: Assertion): string {
  const text = describeAssertion(assertion);
  const prefix = `${assertion.id}: `;
  const plain = text.startsWith(prefix) ? text.slice(prefix.length) : text;
  return capitalised(plain);
}

/**
 * The version a test was first seen failing in, only as far as it is recorded: exact when every
 * version in between was evaluated, otherwise the range it lies in.
 */
export function firstFailing(result: Pick<ResultView, 'attribution'>): string | undefined {
  const a = result.attribution;
  if (!a) return undefined;
  return a.status === 'VERIFIED'
    ? `v${String(a.version)}`
    : `After v${String(a.afterVersion)}, by v${String(a.byVersion)}`;
}

const MISSING: ReadonlySet<ReasonCode> = new Set(['NOT_FOUND', 'NO_CONTENT', 'SCOPE_NOT_FOUND']);

/** The evaluator's verdict on a failed check: the requirement is missing, or how it differs. */
export const findingLabel = (reason: ReasonCode): string =>
  MISSING.has(reason) ? 'Missing requirement' : matchLabel(reason);

function checkStatus(result: ResultView, outcome: ResultView['outcome']): Status {
  return resultStatus({ outcome, lastPassingVersion: result.lastPassingVersion });
}

export function checkLines(state: PageState): CheckLine[] {
  const run = state.latestRun;
  if (!run) return [];
  const tests = new Map(state.tests.map((t) => [t.testId, t]));
  return run.results.flatMap((result) => {
    const test: TestView | undefined = tests.get(result.testId);
    return result.assertions.map((a) => {
      const definition = test?.assertions?.find((d) => d.id === a.id);
      const evidence = a.matched[0];
      return {
        key: `${result.testId}:${a.id}`,
        testId: result.testId,
        testTitle: test?.title ?? 'Retired test',
        ...(test?.procedure ? { procedure: test.procedure } : {}),
        revision: result.revision,
        checkId: a.id,
        requirement: definition ? requirementText(definition) : a.id,
        status: checkStatus(result, a.outcome),
        reason: a.reason,
        match: matchLabel(a.reason),
        ...(evidence?.section ? { section: evidence.section } : {}),
        ...(evidence?.snippet ? { snippet: evidence.snippet } : {}),
        sources: test?.sources ?? [],
      };
    });
  });
}

/** One coverage segment per approved test, in the page's order. */
export function coverageSegments(state: PageState): CoverageSegment[] {
  const results = new Map((state.latestRun?.results ?? []).map((r) => [r.testId, r]));
  return state.tests
    .filter((t) => t.status === 'APPROVED')
    .map((t) => {
      const r = results.get(t.testId);
      return { key: t.testId, label: t.title, status: r ? resultStatus(r) : 'pending' };
    });
}

/** Failing results, regressions first, then gaps (never passed), then reviews. */
export function failingResults(state: PageState): ResultView[] {
  const order: Record<string, number> = { fail: 0, gap: 1, review: 2 };
  return (state.latestRun?.results ?? [])
    .filter((r) => r.outcome !== 'PASS')
    .sort((a, b) => (order[resultStatus(a)] ?? 3) - (order[resultStatus(b)] ?? 3));
}

/** The byline shows this many failing results at once; the rest wait behind a disclosure. */
export const BYLINE_FAILING_SHOWN = 2;

/** Splits failing results so every one keeps its remediation controls, the first few in view. */
export const splitFailing = (
  failing: readonly ResultView[],
): { readonly shown: readonly ResultView[]; readonly more: readonly ResultView[] } => ({
  shown: failing.slice(0, BYLINE_FAILING_SHOWN),
  more: failing.slice(BYLINE_FAILING_SHOWN),
});

/** Results that passed again on this version after a regression. */
export const recoveredResults = (state: PageState): ResultView[] =>
  (state.latestRun?.results ?? []).filter((r) => r.outcome === 'PASS' && r.transition === 'FIXED');

/** The headline sentence of a run, in plain words. */
export function headline(state: PageState): string {
  const run = state.latestRun;
  if (!state.runbook || state.tests.every((t) => t.status !== 'APPROVED')) {
    return 'This page has no approved tests yet.';
  }
  const problem = setupProblem(state);
  if (problem) return `${problem.title}.`;
  if (!run) return 'Results pending: this page has not been evaluated yet.';
  if (!run.current)
    return `Results pending for the version you are viewing. Showing v${String(run.pageVersion)}.`;
  const s = run.summary;
  const failing = failingResults(state);
  const regressions = failing.filter((r) => resultStatus(r) === 'fail').length;
  const gaps = failing.filter((r) => resultStatus(r) === 'gap').length;
  if (s.fail === 0 && s.review === 0) {
    return s.total === 1 ? 'The approved test passes.' : `All ${String(s.total)} approved tests pass.`;
  }
  const parts = [
    regressions > 0 ? `${String(regressions)} approved test${regressions === 1 ? '' : 's'} regressed` : '',
    gaps > 0 ? `${String(gaps)} never passed` : '',
    s.review > 0 ? `${String(s.review)} need review` : '',
  ].filter((p) => p !== '');
  return `${parts.join(', ')} on v${String(run.pageVersion)}.`;
}

/** The badge at the top of a failing card: which version broke the test and when BLACKOUT saw it. */
export interface BreakSummary {
  /** For example "Broke in v5", or "Broke between v3 and v5" when the exact version is unknown. */
  readonly label: string;
  /** When the run that first found the failing version finished, if the history still holds it. */
  readonly detectedAt?: string;
}

/**
 * Only for a regression (a failure after a pass). The editor is never shown: results are
 * attributed by version (D-033), and the version links to Confluence's own history.
 */
export function breakSummary(
  result: Pick<ResultView, 'outcome' | 'lastPassingVersion' | 'attribution'>,
  versions: readonly Pick<RunSummaryView, 'pageVersion' | 'finishedAt'>[],
): BreakSummary | undefined {
  if (result.outcome !== 'FAIL' || result.lastPassingVersion === undefined) return undefined;
  const a = result.attribution;
  const broke =
    a?.status === 'VERIFIED'
      ? { label: `Broke in v${String(a.version)}`, version: a.version }
      : a?.status === 'UNVERIFIED'
        ? {
            label: `Broke between v${String(a.afterVersion)} and v${String(a.byVersion)}`,
            version: a.byVersion,
          }
        : { label: `Broke after v${String(result.lastPassingVersion)}`, version: undefined };
  const seen =
    broke.version === undefined ? undefined : versions.find((v) => v.pageVersion === broke.version);
  return { label: broke.label, ...(seen ? { detectedAt: seen.finishedAt } : {}) };
}

/** Runbooks by where they stand, for the Overview's summary bar. */
export interface OverviewCounts {
  readonly passing: number;
  readonly failing: number;
  readonly attention: number;
  readonly noResults: number;
}

export function overviewCounts(statuses: readonly Status[]): OverviewCounts {
  const count = (...wanted: Status[]) => statuses.filter((s) => wanted.includes(s)).length;
  return {
    passing: count('pass'),
    failing: count('fail', 'remediation'),
    attention: count('gap', 'review'),
    noResults: count('pending', 'none'),
  };
}

const hasApproved = (state: PageState): boolean => state.tests.some((t) => t.status === 'APPROVED');

/**
 * Why the app cannot check this page, with what fixes it; undefined when it can. A page the user
 * is viewing that the app reads as missing (ORPHANED) is almost always a space permission, so it
 * gets the same steps as INACCESSIBLE.
 */
export function setupProblem(state: PageState): { title: string; steps: readonly string[] } | undefined {
  const status = state.runbook?.status;
  if (!hasApproved(state) || status === undefined || status === 'ACTIVE') return undefined;
  if (status === 'UNSUPPORTED_LIVE_DOC') {
    return {
      title: 'BLACKOUT checks classic pages, and this is a live doc',
      steps: ['Copy the runbook into a classic Confluence page.', 'Add the tests on that page.'],
    };
  }
  return {
    title: 'BLACKOUT cannot read this page, so its tests do not run',
    steps: [
      'Open Space settings, then Users, then Add people and agents.',
      'Search for BLACKOUT and give it the Viewer role.',
      'Come back here and choose Run now.',
    ],
  };
}

/**
 * True when the approved tests have no result yet for the version being viewed and the app can
 * read the page: the byline dialog then checks it at once instead of asking for Run now.
 */
export const awaitingResult = (state: PageState): boolean =>
  hasApproved(state) && setupProblem(state) === undefined && state.latestRun?.current !== true;

/** Drafts and pending edits the user can approve here: the page view lists them only to those allowed. */
export const draftsToApprove = (state: PageState): TestView[] =>
  state.canEdit ? state.tests.filter((t) => t.draft !== undefined) : [];
