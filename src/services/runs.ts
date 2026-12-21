import type { Runbook, RunTrigger, StoredRevision, SuiteMember, TestRun } from '../domain/records';
import type { TestResult } from '../domain/schemas';
import { normalise, type NormalisedDoc } from '../engine/adf';
import { evaluateTest } from '../engine/evaluate';
import {
  attribute,
  planAttribution,
  resolveContinuity,
  toTestResult,
  type VersionProbe,
} from '../engine/regression';
import { runKey, runOrder } from '../engine/runIdentity';
import { EVALUATOR_VERSION } from '../engine/version';
import type { PageRead, PageReader, PageVersion } from './confluence';
import { hashOf } from './contentIdentity';
import { isTransientStatus, TransientError } from './errors';
import { openAlertTickets } from './alerts';
import { resolveRemediations, type RemediationJira } from './remediation';
import { CONFLICT_STATUS, updateRunbook, withNewEpoch, withRun, withStatus } from './runbookState';
import { boundRun } from './runSize';
import type { Store } from './store';
import { loadSuite, suiteMembers, suiteRevisionOf } from './suite';

// One run of a page's approved suite against the page's current version (ARCHITECTURE Â§7.1â€“7.2).
// Duplicate runs are prevented by the run key (create-if-absent). Publishing a run is a separate,
// idempotent step that every path repeats, so a run stored before a crash is published by the
// retry. The suite and the previous run are read directly, never through an index.

export interface RunDeps {
  readonly store: Store;
  readonly pages: PageReader;
  readonly now: () => string;
  /** Jira as the app, for break alerts (D-037); without it no ticket is opened automatically. */
  readonly alertJira?: RemediationJira;
}

export interface RunOptions {
  /** The version a page event announced; a lower current version is not visible yet. */
  readonly pageVersion?: number;
}

export type RunOutcome =
  | { readonly kind: 'RAN'; readonly run: TestRun }
  | { readonly kind: 'EXISTING'; readonly run: TestRun }
  | { readonly kind: 'SUPERSEDED' }
  | {
      readonly kind: 'SKIPPED';
      readonly reason: 'NO_RUNBOOK' | 'NO_TESTS' | 'UNREADABLE_BODY' | 'UNSUPPORTED';
    }
  | {
      readonly kind: 'UNAVAILABLE';
      readonly status: 'ORPHANED' | 'INACCESSIBLE';
      /** What Confluence answered, for diagnostics: an HTTP status and, if any, the page status. */
      readonly observed: string;
    };

/** Attribution reads at most this many page versions; longer ranges stay UNVERIFIED (D-018). */
export const MAX_ATTRIBUTION_VERSIONS = 10;
/** Confluence answered inconsistently; worth retrying. */
const INCONSISTENT_STATUS = 502;

export function summarise(results: readonly TestResult[]): TestRun['summary'] {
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

interface ReadVersion {
  readonly doc: NormalisedDoc;
  readonly authorId?: string;
}

/** Reads and normalises page versions once per run, for attribution probes. */
function versionCache(pages: PageReader, pageId: string, current: PageVersion, currentDoc: NormalisedDoc) {
  const cache = new Map<number, Promise<ReadVersion | null>>();
  cache.set(
    current.version,
    Promise.resolve({ doc: currentDoc, ...(current.authorId ? { authorId: current.authorId } : {}) }),
  );
  return (version: number): Promise<ReadVersion | null> => {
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

/** The previous run this run is compared with, and what its page version looked like then. */
interface Baseline {
  readonly run: TestRun;
  /** Content identity of the previous run's version; undefined when it cannot be compared. */
  readonly anchorHash?: string;
}

/**
 * Evaluates `revision` on every version from the anchor to the current one. The anchor counts as
 * unreadable unless its content still matches the previous run's, so renumbered or rewritten
 * history never yields a named editor.
 */
async function probe(
  revision: StoredRevision,
  anchorVersion: number,
  currentVersion: number,
  baseline: Baseline,
  read: ReturnType<typeof versionCache>,
): Promise<VersionProbe[]> {
  const versions: number[] = [];
  for (let v = anchorVersion; v <= currentVersion; v += 1) versions.push(v);
  return Promise.all(
    versions.map(async (version) => {
      const found = await read(version);
      const anchorChanged =
        version === anchorVersion && (!found || hashOf(found.doc) !== baseline.anchorHash);
      if (!found || anchorChanged) return { version, outcome: null };
      return {
        version,
        outcome: evaluateTest(found.doc, revision).outcome,
        ...(found.authorId ? { authorId: found.authorId } : {}),
      };
    }),
  );
}

async function evaluateOne(
  revision: StoredRevision,
  page: PageVersion,
  doc: NormalisedDoc,
  baseline: Baseline | undefined,
  read: ReturnType<typeof versionCache>,
): Promise<TestResult> {
  const evaluation = evaluateTest(doc, revision);
  const previous = baseline?.run.results.find((r) => r.testId === revision.testId);
  const plan = planAttribution(evaluation, previous, baseline?.run.pageVersion, page.version);
  if (plan.kind === 'none' || !baseline) return toTestResult(evaluation, previous, page.version);
  if (plan.kind === 'carry') return toTestResult(evaluation, previous, page.version, plan.attribution);
  if (plan.currentVersion - plan.anchorVersion > MAX_ATTRIBUTION_VERSIONS) {
    const unverified = {
      status: 'UNVERIFIED',
      afterVersion: plan.anchorVersion,
      byVersion: plan.currentVersion,
    } as const;
    return toTestResult(evaluation, previous, page.version, unverified);
  }
  const probes = await probe(revision, plan.anchorVersion, plan.currentVersion, baseline, read);
  if (plan.kind === 'probe') {
    return toTestResult(
      evaluation,
      previous,
      page.version,
      attribute(plan.anchorVersion, plan.currentVersion, probes),
    );
  }
  const continuity = resolveContinuity(plan.anchorVersion, plan.currentVersion, probes, plan.carried);
  return toTestResult(evaluation, previous, page.version, continuity.attribution, continuity.recoveredAt);
}

async function evaluateSuite(
  deps: RunDeps,
  page: PageVersion,
  doc: NormalisedDoc,
  suite: readonly StoredRevision[],
  baseline: Baseline | undefined,
): Promise<TestResult[]> {
  const read = versionCache(deps.pages, page.pageId, page, doc);
  const results: TestResult[] = [];
  for (const revision of suite) results.push(await evaluateOne(revision, page, doc, baseline, read));
  return results;
}

/** Records that the page could not be read, unless a newer observation says otherwise. */
async function unavailable(
  deps: RunDeps,
  pageId: string,
  read: Extract<PageRead, { ok: false }>,
  observedAt: string,
): Promise<RunOutcome> {
  if (isTransientStatus(read.status)) throw new TransientError(read.status, read.retryAfterSeconds);
  const status = read.status === 404 ? 'ORPHANED' : 'INACCESSIBLE';
  // Only an observation newer than the stored one changes the status, in either direction.
  await updateRunbook(deps.store, pageId, deps.now, (current) => withStatus(current, status, observedAt));
  return {
    kind: 'UNAVAILABLE',
    status,
    observed: `HTTP ${String(read.status)}${read.pageStatus ? ` (${read.pageStatus})` : ''}`,
  };
}

/**
 * Whether the page's version history was rewritten since `latest` was published: Confluence
 * can delete a historical version and renumber the later ones. A lower current version whose
 * published version still exists is only a stale read, and is retried.
 */
async function historyRewritten(
  deps: RunDeps,
  page: PageVersion,
  doc: NormalisedDoc,
  latest: TestRun,
): Promise<boolean> {
  if (latest.epoch === undefined || page.version > latest.pageVersion) return false;
  const comparable = latest.evaluatorVersion === EVALUATOR_VERSION;
  if (page.version === latest.pageVersion && (!comparable || latest.contentHash === hashOf(doc)))
    return false;
  const confirm = await deps.pages.read(page.pageId, latest.pageVersion);
  if (!confirm.ok) {
    if (confirm.status === 404 && page.version < latest.pageVersion) return true;
    throw new TransientError(isTransientStatus(confirm.status) ? confirm.status : INCONSISTENT_STATUS);
  }
  if (page.version < latest.pageVersion || confirm.page.adf === null)
    throw new TransientError(INCONSISTENT_STATUS);
  // Same number, different content: the version was replaced, unless this read is the odd one out.
  if (hashOf(normalise(confirm.page.adf)) === hashOf(doc)) return true;
  throw new TransientError(INCONSISTENT_STATUS);
}

/**
 * Publishes `run` and records the successful read; idempotent. Then marks regressions the run
 * shows fixed as resolved: best effort, since every later run (and reconciliation) repeats it.
 */
async function publish(deps: RunDeps, run: TestRun, observedAt: string, title: string): Promise<void> {
  await updateRunbook(deps.store, run.pageId, deps.now, async (current) =>
    withRun(current, run, await suiteMembers(deps.store, current), observedAt, title),
  );
  await resolveRemediations(deps, run).catch((error: unknown) => {
    console.warn('runs: remediations not resolved', error instanceof Error ? error.name : 'unknown');
  });
  if (deps.alertJira) {
    await openAlertTickets(deps, deps.alertJira, run).catch((error: unknown) => {
      console.warn('runs: alert tickets not opened', error instanceof Error ? error.name : 'unknown');
    });
  }
}

interface Prepared {
  readonly runbook: Runbook;
  readonly members: SuiteMember[];
  readonly baseline?: Baseline;
}

/** Starts a new epoch; fails with a retryable conflict if another writer changed it first. */
async function startNewEpoch(deps: RunDeps, runbook: Runbook): Promise<Runbook> {
  const seenEpoch = runbook.epoch;
  const next = await updateRunbook(deps.store, runbook.pageId, deps.now, async (current) =>
    current.epoch === seenEpoch ? withNewEpoch(current, await suiteMembers(deps.store, current)) : null,
  );
  if (!next) throw new TransientError(CONFLICT_STATUS);
  return next;
}

/** The runbook to run against, after starting a new epoch if the page's history was rewritten. */
async function prepare(
  deps: RunDeps,
  runbook: Runbook,
  page: PageVersion,
  doc: NormalisedDoc,
): Promise<Prepared> {
  const latest = runbook.latestRunKey ? await deps.store.getRun(runbook.latestRunKey) : undefined;
  if (latest && (await historyRewritten(deps, page, doc, latest))) {
    const next = await startNewEpoch(deps, runbook);
    return { runbook: next, members: await suiteMembers(deps.store, next) };
  }
  const members = await suiteMembers(deps.store, runbook);
  const usable = latest?.epoch === runbook.epoch && latest.evaluatorVersion === EVALUATOR_VERSION;
  const baseline =
    latest?.epoch === runbook.epoch
      ? { run: latest, ...(usable ? { anchorHash: latest.contentHash } : {}) }
      : undefined;
  return { runbook, members, ...(baseline ? { baseline } : {}) };
}

/** Runs the approved suite against the page's current version, as the app. */
export async function runPage(
  deps: RunDeps,
  pageId: string,
  trigger: RunTrigger,
  options: RunOptions = {},
): Promise<RunOutcome> {
  const stored = await deps.store.getRunbook(pageId);
  if (!stored) return { kind: 'SKIPPED', reason: 'NO_RUNBOOK' };
  if (stored.status === 'UNSUPPORTED_LIVE_DOC') return { kind: 'SKIPPED', reason: 'UNSUPPORTED' };

  const observedAt = deps.now();
  const read = await deps.pages.read(pageId);
  if (!read.ok) return unavailable(deps, pageId, read, observedAt);
  const page = read.page;
  if (options.pageVersion !== undefined && page.version < options.pageVersion) {
    throw new TransientError(CONFLICT_STATUS); // the announced version is not readable yet
  }
  if (page.adf === null) return { kind: 'SKIPPED', reason: 'UNREADABLE_BODY' };
  const doc = normalise(page.adf);

  const { runbook, members, baseline } = await prepare(deps, stored, page, doc);
  if (members.length === 0 && runbook.latestRunKey === undefined && runbook.suiteSeq === 0) {
    return { kind: 'SKIPPED', reason: 'NO_TESTS' };
  }
  const suite = await loadSuite(deps.store, members);
  const identity = {
    pageId,
    epoch: runbook.epoch,
    pageVersion: page.version,
    suiteRevision: suiteRevisionOf(members),
    suiteSeq: runbook.suiteSeq,
    evaluatorVersion: EVALUATOR_VERSION,
  };
  const key = runKey(identity);
  const order = runOrder(identity);
  const existing = await deps.store.getRun(key);
  if (existing) {
    if (existing.contentHash !== hashOf(doc)) {
      // The stored run evaluated other content under this version number: the history was rewritten
      // after it was stored. It is never published; the page is evaluated afresh in a new epoch.
      await startNewEpoch(deps, runbook);
      return runPage(deps, pageId, trigger, options);
    }
    await publish(deps, existing, observedAt, page.title);
    return { kind: 'EXISTING', run: existing };
  }
  if (order <= runbook.latestRunOrder) {
    await updateRunbook(deps.store, pageId, deps.now, (current) => withStatus(current, 'ACTIVE', observedAt));
    return { kind: 'SUPERSEDED' };
  }

  const startedAt = deps.now();
  const results = await evaluateSuite(deps, page, doc, suite, baseline);
  const run = boundRun({
    runKey: key,
    ...identity,
    ...(page.authorId ? { pageVersionAuthor: page.authorId } : {}),
    runOrder: order,
    trigger,
    startedAt,
    finishedAt: deps.now(),
    contentHash: hashOf(doc),
    warnings: [...doc.warnings],
    results,
    summary: summarise(results),
  });
  if (!(await deps.store.createRun(run))) {
    const winner = await deps.store.getRun(key);
    if (winner?.contentHash !== hashOf(doc)) throw new TransientError(CONFLICT_STATUS);
    await publish(deps, winner, observedAt, page.title);
    return { kind: 'EXISTING', run: winner };
  }
  await publish(deps, run, observedAt, page.title);
  return { kind: 'RAN', run };
}
