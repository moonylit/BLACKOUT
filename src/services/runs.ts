import type { Health, RunTrigger, StoredRevision, TestRun } from '../domain/records';
import type { TestResult } from '../domain/schemas';
import { normalise, type NormalisedDoc } from '../engine/adf';
import { evaluateTest } from '../engine/evaluate';
import { attribute, planAttribution, toTestResult, type VersionProbe } from '../engine/regression';
import { runKey, runOrder } from '../engine/runIdentity';
import { EVALUATOR_VERSION } from '../engine/version';
import type { PageReader, PageVersion } from './confluence';
import { isTransientStatus, TransientError } from './errors';
import type { Store } from './store';
import { loadSuite, suiteRevisionOf } from './suite';

// One run of a page's approved suite against the page's current version (ARCHITECTURE §7.1–7.2).
// Duplicate runs are prevented by the run key (create-if-absent); the runbook only moves to a
// newer run order (conditional write), so an older run never overwrites a newer one.

export interface RunDeps {
  readonly store: Store;
  readonly pages: PageReader;
  readonly now: () => string;
}

export type RunOutcome =
  | { readonly kind: 'RAN'; readonly run: TestRun }
  | { readonly kind: 'EXISTING'; readonly run: TestRun }
  | { readonly kind: 'SKIPPED'; readonly reason: 'NO_RUNBOOK' | 'NO_TESTS' | 'UNREADABLE_BODY' }
  | { readonly kind: 'UNAVAILABLE'; readonly status: 'ORPHANED' | 'INACCESSIBLE' };

/** Attribution reads at most this many page versions; longer ranges stay UNVERIFIED (D-018). */
export const MAX_ATTRIBUTION_VERSIONS = 10;

function summarise(results: readonly TestResult[]): TestRun['summary'] {
  const count = (pred: (r: TestResult) => boolean): number => results.filter(pred).length;
  return {
    pass: count((r) => r.outcome === 'PASS'),
    fail: count((r) => r.outcome === 'FAIL'),
    review: count((r) => r.outcome === 'REVIEW_REQUIRED'),
    total: results.length,
    regressions: count((r) => r.transition === 'REGRESSED'),
    fixed: count((r) => r.transition === 'FIXED'),
  };
}

const health = ({ pass, fail, review, total }: TestRun['summary']): Health => ({ pass, fail, review, total });

/** Reads and normalises page versions once per run, for attribution probes. */
function versionCache(pages: PageReader, pageId: string, current: PageVersion, currentDoc: NormalisedDoc) {
  const cache = new Map<number, Promise<{ doc: NormalisedDoc; authorId?: string } | null>>();
  cache.set(
    current.version,
    Promise.resolve({ doc: currentDoc, ...(current.authorId ? { authorId: current.authorId } : {}) }),
  );
  return (version: number) => {
    let hit = cache.get(version);
    if (!hit) {
      hit = pages
        .read(pageId, version)
        .then((read) =>
          read.ok && read.page.adf !== null
            ? {
                doc: normalise(read.page.adf),
                ...(read.page.authorId ? { authorId: read.page.authorId } : {}),
              }
            : null,
        )
        .catch(() => null);
      cache.set(version, hit);
    }
    return hit;
  };
}

async function probe(
  revision: StoredRevision,
  anchorVersion: number,
  currentVersion: number,
  read: ReturnType<typeof versionCache>,
): Promise<VersionProbe[]> {
  const versions: number[] = [];
  for (let v = anchorVersion; v <= currentVersion; v += 1) versions.push(v);
  return Promise.all(
    versions.map(async (version) => {
      const found = await read(version);
      if (!found) return { version, outcome: null };
      return {
        version,
        outcome: evaluateTest(found.doc, revision).outcome,
        ...(found.authorId ? { authorId: found.authorId } : {}),
      };
    }),
  );
}

async function evaluateSuite(
  deps: RunDeps,
  page: PageVersion,
  doc: NormalisedDoc,
  suite: readonly StoredRevision[],
  previousRun: TestRun | undefined,
): Promise<TestResult[]> {
  const read = versionCache(deps.pages, page.pageId, page, doc);
  const results: TestResult[] = [];
  for (const revision of suite) {
    const evaluation = evaluateTest(doc, revision);
    const previous = previousRun?.results.find((r) => r.testId === revision.testId);
    const plan = planAttribution(evaluation, previous, previousRun?.pageVersion, page.version);
    let attribution: TestResult['attribution'];
    if (plan.kind === 'carry') attribution = plan.attribution;
    if (plan.kind === 'probe') {
      attribution =
        plan.currentVersion - plan.anchorVersion > MAX_ATTRIBUTION_VERSIONS
          ? { status: 'UNVERIFIED', afterVersion: plan.anchorVersion, byVersion: plan.currentVersion }
          : attribute(
              plan.anchorVersion,
              plan.currentVersion,
              await probe(revision, plan.anchorVersion, plan.currentVersion, read),
            );
    }
    results.push(toTestResult(evaluation, previous, page.version, attribution));
  }
  return results;
}

/** Runs the approved suite against the page's current version, as the app. */
export async function runPage(deps: RunDeps, pageId: string, trigger: RunTrigger): Promise<RunOutcome> {
  const runbook = await deps.store.getRunbook(pageId);
  if (!runbook) return { kind: 'SKIPPED', reason: 'NO_RUNBOOK' };

  const read = await deps.pages.read(pageId);
  if (!read.ok) {
    if (isTransientStatus(read.status)) throw new TransientError(read.status, read.retryAfterSeconds);
    const status = read.status === 404 ? 'ORPHANED' : 'INACCESSIBLE';
    await deps.store.setRunbookStatus(pageId, status, deps.now());
    return { kind: 'UNAVAILABLE', status };
  }
  const page = read.page;
  if (page.adf === null) return { kind: 'SKIPPED', reason: 'UNREADABLE_BODY' };

  const suite = await loadSuite(deps.store, pageId);
  if (suite.length === 0) return { kind: 'SKIPPED', reason: 'NO_TESTS' };
  const identity = {
    pageId,
    pageVersion: page.version,
    suiteRevision: suiteRevisionOf(suite),
    suiteSeq: runbook.suiteSeq,
    evaluatorVersion: EVALUATOR_VERSION,
  };
  const key = runKey(identity);
  const existing = await deps.store.getRun(key);
  if (existing) return { kind: 'EXISTING', run: existing };

  const startedAt = deps.now();
  const order = runOrder(identity);
  const doc = normalise(page.adf);
  const previousRun = await deps.store.latestRun(pageId, order);
  const results = await evaluateSuite(deps, page, doc, suite, previousRun);
  const summary = summarise(results);
  const run: TestRun = {
    runKey: key,
    ...identity,
    ...(page.authorId ? { pageVersionAuthor: page.authorId } : {}),
    runOrder: order,
    trigger,
    startedAt,
    finishedAt: deps.now(),
    contentHash: doc.contentHash.slice(0, 64),
    warnings: [...doc.warnings],
    results,
    summary,
  };
  if (!(await deps.store.createRun(run))) {
    const stored = await deps.store.getRun(key);
    if (stored) return { kind: 'EXISTING', run: stored };
  }
  await deps.store.advanceRunbook(pageId, order, {
    health: health(summary),
    title: page.title,
    updatedAt: run.finishedAt,
  });
  return { kind: 'RAN', run };
}
