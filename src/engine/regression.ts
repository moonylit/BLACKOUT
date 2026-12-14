import {
  TestResultSchema,
  type Attribution,
  type Outcome,
  type TestResult,
  type Transition,
} from '../domain/schemas';
import type { TestEvaluation } from './evaluate';

// Version-aware comparison with the previous run (ARCHITECTURE §6.5) and attribution (D-018).

export type PreviousResult = Pick<
  TestResult,
  'testId' | 'revision' | 'outcome' | 'lastPassingVersion' | 'attribution'
>;

export interface Classification {
  readonly transition: Transition;
  readonly lastPassingVersion?: number;
}

const TRANSITIONS: Readonly<Record<Outcome, Readonly<Record<Outcome, Transition>>>> = {
  PASS: { PASS: 'STILL_PASSING', FAIL: 'REGRESSED', REVIEW_REQUIRED: 'REGRESSED' },
  FAIL: { PASS: 'FIXED', FAIL: 'STILL_FAILING', REVIEW_REQUIRED: 'NEEDS_REVIEW' },
  REVIEW_REQUIRED: { PASS: 'FIXED', FAIL: 'STILL_FAILING', REVIEW_REQUIRED: 'NEEDS_REVIEW' },
};

/**
 * Transition from the same test's result in the latest earlier run. A new test revision is NEW
 * but keeps `lastPassingVersion`, so editing a failing test does not start a new regression episode.
 */
export function classify(
  current: Pick<TestResult, 'testId' | 'revision' | 'outcome'>,
  previous: PreviousResult | undefined,
  pageVersion: number,
  recoveredAt?: number,
): Classification {
  const prior = previous?.testId === current.testId ? previous : undefined;
  if (recoveredAt !== undefined && prior?.revision === current.revision && current.outcome !== 'PASS') {
    // A version between the runs passed: this failure is a new episode, not the old one.
    return { transition: 'REGRESSED', lastPassingVersion: recoveredAt };
  }
  const lastPassingVersion = current.outcome === 'PASS' ? pageVersion : prior?.lastPassingVersion;
  const transition =
    !prior || prior.revision !== current.revision ? 'NEW' : TRANSITIONS[prior.outcome][current.outcome];
  return { transition, ...(lastPassingVersion === undefined ? {} : { lastPassingVersion }) };
}

/** Page versions to evaluate when attributing a regression: after the last pass, up to the current one. */
export function attributionRange(lastPassingVersion: number, currentVersion: number): number[] {
  const versions: number[] = [];
  for (let v = lastPassingVersion + 1; v <= currentVersion; v += 1) versions.push(v);
  return versions;
}

/** Result of evaluating one page version; `outcome: null` means the version could not be read. */
export interface VersionProbe {
  readonly version: number;
  readonly authorId?: string;
  readonly outcome: Outcome | null;
}

/**
 * Names a version and editor only when every version in the range was evaluated (VERIFIED).
 * Otherwise returns the range only, so no editor is blamed on incomplete evidence.
 * The anchor (the version that last passed) is re-evaluated with the same test revision and
 * evaluator: if it no longer passes, the change came from the test or the evaluator, not from
 * an edit, and nothing is attributed (undefined).
 */
export function attribute(
  anchorVersion: number,
  currentVersion: number,
  probes: readonly VersionProbe[],
): Attribution | undefined {
  const unverified: Attribution = {
    status: 'UNVERIFIED',
    afterVersion: anchorVersion,
    byVersion: currentVersion,
  };
  const byVersion = new Map(probes.map((p) => [p.version, p]));
  const anchor = byVersion.get(anchorVersion);
  if (anchor?.outcome == null) return unverified;
  if (anchor.outcome !== 'PASS') return undefined;
  const ordered = attributionRange(anchorVersion, currentVersion).map((v) => byVersion.get(v));
  if (ordered.some((p) => p?.outcome == null)) return unverified;
  let culprit: VersionProbe | undefined;
  for (const probe of ordered) {
    if (probe?.outcome === 'PASS') culprit = undefined;
    else culprit ??= probe;
  }
  if (!culprit?.authorId) return unverified;
  return { status: 'VERIFIED', version: culprit.version, authorId: culprit.authorId };
}

export type AttributionPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'carry'; readonly attribution: Attribution }
  | { readonly kind: 'probe'; readonly anchorVersion: number; readonly currentVersion: number }
  | {
      readonly kind: 'continuity';
      readonly anchorVersion: number;
      readonly currentVersion: number;
      readonly carried?: Attribution;
    };

const CONTINUING: ReadonlySet<Transition> = new Set(['STILL_FAILING', 'NEEDS_REVIEW']);

/**
 * Decides how a result may be attributed to a page edit (D-018). Only a REGRESSED result of the
 * same test revision, after a page version change, is probed. A new test revision is NEW and is
 * never attributed; a run at the same page version (suite or evaluator change) is not an edit.
 * A result that still fails keeps its episode's attribution only at the same page version; across
 * page versions the versions in between are checked first (`continuity`), because a missed
 * recovery followed by a new failure is a new episode with a new editor (H7).
 */
export function planAttribution(
  current: Pick<TestResult, 'testId' | 'revision' | 'outcome'>,
  previous: PreviousResult | undefined,
  previousPageVersion: number | undefined,
  currentVersion: number,
): AttributionPlan {
  if (!previous || previous.testId !== current.testId || previous.revision !== current.revision) {
    return { kind: 'none' };
  }
  if (previousPageVersion === undefined) return { kind: 'none' };
  const { transition } = classify(current, previous, currentVersion);
  if (CONTINUING.has(transition)) {
    if (previousPageVersion === currentVersion) {
      return previous.attribution ? { kind: 'carry', attribution: previous.attribution } : { kind: 'none' };
    }
    if (previousPageVersion > currentVersion) return { kind: 'none' };
    return {
      kind: 'continuity',
      anchorVersion: previousPageVersion,
      currentVersion,
      ...(previous.attribution ? { carried: previous.attribution } : {}),
    };
  }
  if (transition !== 'REGRESSED') return { kind: 'none' };
  if (previousPageVersion >= currentVersion) return { kind: 'none' };
  return { kind: 'probe', anchorVersion: previousPageVersion, currentVersion };
}

export interface Continuity {
  /** The last version between the runs that passed: the failure is a new episode after it. */
  readonly recoveredAt?: number;
  readonly attribution?: Attribution;
}

/**
 * Checks a still-failing result against every version since the previous run. `probes` cover
 * the anchor (the previous run's version, `outcome: null` if its content no longer matches) up
 * to the current version. A pass in between restarts the episode and attributes it afresh; an
 * unreadable version makes the attribution UNVERIFIED rather than carrying the old editor.
 */
export function resolveContinuity(
  anchorVersion: number,
  currentVersion: number,
  probes: readonly VersionProbe[],
  carried?: Attribution,
): Continuity {
  const unverified: Attribution = {
    status: 'UNVERIFIED',
    afterVersion: anchorVersion,
    byVersion: currentVersion,
  };
  const byVersion = new Map(probes.map((p) => [p.version, p]));
  if (byVersion.get(anchorVersion)?.outcome == null) return { attribution: unverified };
  const between = attributionRange(anchorVersion, currentVersion - 1).map((v) => byVersion.get(v));
  const lastPass = [...between].reverse().find((p) => p?.outcome === 'PASS');
  if (lastPass) {
    const attribution = attribute(lastPass.version, currentVersion, probes);
    return { recoveredAt: lastPass.version, ...(attribution ? { attribution } : {}) };
  }
  if (between.some((p) => p?.outcome == null)) return { attribution: unverified };
  return carried ? { attribution: carried } : {};
}

const ATTRIBUTED: ReadonlySet<Transition> = new Set(['REGRESSED', 'STILL_FAILING']);

/** Builds the stored result; attribution is kept only for REGRESSED and STILL_FAILING. */
export function toTestResult(
  evaluation: TestEvaluation,
  previous: PreviousResult | undefined,
  pageVersion: number,
  attribution?: Attribution,
  recoveredAt?: number,
): TestResult {
  const { transition, lastPassingVersion } = classify(evaluation, previous, pageVersion, recoveredAt);
  return TestResultSchema.parse({
    testId: evaluation.testId,
    revision: evaluation.revision,
    outcome: evaluation.outcome,
    transition,
    method: evaluation.method,
    assertions: evaluation.assertions,
    explanation: evaluation.explanation,
    ...(lastPassingVersion === undefined ? {} : { lastPassingVersion }),
    ...(attribution && ATTRIBUTED.has(transition) ? { attribution } : {}),
  });
}
