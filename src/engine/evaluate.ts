import {
  MAX_REFS_PER_ASSERTION,
  MAX_SNIPPET_CHARS,
  type Assertion,
  type AssertionResult,
  type BlockRef,
  type ConfigKeyAssertion,
  type OrderAssertion,
  type Outcome,
  type ReasonCode,
  type TestRevision,
  type ThresholdAssertion,
  type Unit,
} from '../domain/schemas';
import type { Block, NormalisedDoc } from './adf';
import {
  findAction,
  findCommand,
  findConfig,
  findThreshold,
  happensBefore,
  inScope,
  sameConfigValue,
  type ConfigHit,
  type Hit,
  type ThresholdHit,
} from './matchers';

// Turns matcher evidence into PASS / FAIL / REVIEW_REQUIRED (ARCHITECTURE §6.3). Pure and deterministic.

export interface TestEvaluation {
  readonly testId: string;
  readonly revision: number;
  readonly outcome: Outcome;
  readonly method: 'DETERMINISTIC';
  readonly assertions: readonly AssertionResult[];
  readonly explanation: string;
}

interface Verdict {
  readonly outcome: Outcome;
  readonly reason: ReasonCode;
  readonly detail?: string;
  readonly matched?: readonly Hit[];
  readonly negated?: readonly Hit[];
  /** Every match found, whatever its polarity. */
  readonly count?: number;
}

interface Evidence {
  readonly result: AssertionResult;
  /** First affirmative hit, used by order assertions. */
  readonly first?: Hit;
}

const INCLUDED_DETAIL = 'the page includes content that was not evaluated';
const SECTION_SEPARATOR = ' › ';
const SNIPPET_LEAD = 80;

// ---------- evidence ----------

function clip(text: string, max: number, from = 0): string {
  if (text.length <= max) return text;
  const start = Math.max(0, Math.min(from, text.length - max));
  let out = text.slice(start, start + max);
  if (start > 0) out = `…${out.slice(1)}`;
  if (start + max < text.length) out = `${out.slice(0, -1)}…`;
  return out;
}

function refs(hits: readonly Hit[]): BlockRef[] {
  const seen = new Set<string>();
  const out: BlockRef[] = [];
  for (const h of hits) {
    if (seen.has(h.block.blockId) || out.length >= MAX_REFS_PER_ASSERTION) continue;
    seen.add(h.block.blockId);
    out.push({
      blockId: h.block.blockId,
      section: clip(h.block.sectionPath.join(SECTION_SEPARATOR), MAX_SNIPPET_CHARS),
      snippet: clip(h.block.text, MAX_SNIPPET_CHARS, h.start - SNIPPET_LEAD),
    });
  }
  return out;
}

const by = <H extends Hit>(hits: readonly H[], polarity: Hit['polarity']): H[] =>
  hits.filter((h) => h.polarity === polarity);

// ---------- generic polarity outcome ----------

/** The evidence table of §6.3 for a plain match: affirmative, prohibited, hedged, non-instructional. */
function polarityVerdict(hits: readonly Hit[]): Verdict {
  const affirmative = by(hits, 'AFFIRMATIVE');
  const prohibited = by(hits, 'PROHIBITED');
  const hedged = by(hits, 'HEDGED');
  const other = by(hits, 'NON_INSTRUCTIONAL');
  if (affirmative.length > 0 && prohibited.length > 0) {
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONTRADICTION', matched: affirmative, negated: prohibited };
  }
  if (affirmative.length > 0) return { outcome: 'PASS', reason: 'MATCHED', matched: affirmative };
  if (prohibited.length > 0 && hedged.length > 0) {
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONTRADICTION', matched: hedged, negated: prohibited };
  }
  if (prohibited.length > 0) return { outcome: 'FAIL', reason: 'PROHIBITED_ONLY', negated: prohibited };
  if (hedged.length > 0) return { outcome: 'REVIEW_REQUIRED', reason: 'HEDGED_ONLY', matched: hedged };
  if (other.length > 0)
    return { outcome: 'REVIEW_REQUIRED', reason: 'NON_INSTRUCTIONAL_ONLY', matched: other };
  return { outcome: 'FAIL', reason: 'NOT_FOUND' };
}

// ---------- values: thresholds and config keys ----------

const UNIT_FORMAT: Readonly<Record<Unit, (n: string) => string>> = {
  INR: (n) => `₹${n}`,
  USD: (n) => `$${n}`,
  EUR: (n) => `€${n}`,
  second: (n) => `${n} s`,
  percent: (n) => `${n}%`,
  count: (n) => n,
};

const nearlyEqual = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

function distinct<T>(values: readonly T[], same: (a: T, b: T) => boolean): T[] {
  const out: T[] = [];
  for (const v of values) if (!out.some((o) => same(o, v))) out.push(v);
  return out;
}

function thresholdVerdict(assertion: ThresholdAssertion, hits: readonly ThresholdHit[]): Verdict {
  const affirmative = by(hits, 'AFFIRMATIVE');
  if (affirmative.length === 0) return polarityVerdict(hits);
  const valued = affirmative.filter((h) => h.readings.length > 0);
  const readings = valued.flatMap((h) => h.readings);
  const negated = by(hits, 'PROHIBITED');
  if (readings.length === 0) {
    return { outcome: 'REVIEW_REQUIRED', reason: 'THRESHOLD_VALUE_MISSING', matched: affirmative, negated };
  }
  const values = distinct(
    readings.map((r) => r.value),
    nearlyEqual,
  );
  const format = UNIT_FORMAT[assertion.unit];
  if (values.length > 1) {
    const detail = `found ${values.map((v) => format(String(v))).join(', ')}`;
    return { outcome: 'REVIEW_REQUIRED', reason: 'THRESHOLD_CONFLICT', detail, matched: valued, negated };
  }
  const [value = Number.NaN] = values;
  if (!nearlyEqual(value, assertion.value)) {
    const detail = `found ${format(String(value))}, expected ${format(String(assertion.value))}`;
    return { outcome: 'FAIL', reason: 'THRESHOLD_MISMATCH', detail, matched: valued, negated };
  }
  const stated = readings.map((r) => r.comparator).find((c) => c !== null && c !== assertion.comparator);
  if (stated) {
    const detail = `found ${stated} ${format(String(value))}, expected ${assertion.comparator}`;
    return { outcome: 'REVIEW_REQUIRED', reason: 'COMPARATOR_MISMATCH', detail, matched: valued, negated };
  }
  if (negated.length > 0)
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONTRADICTION', matched: valued, negated };
  return { outcome: 'PASS', reason: 'MATCHED', matched: valued };
}

function configVerdict(assertion: ConfigKeyAssertion, hits: readonly ConfigHit[]): Verdict {
  const expected = assertion.value;
  const affirmative = by(hits, 'AFFIRMATIVE');
  if (expected === undefined || affirmative.length === 0) return polarityVerdict(hits);
  const valued = affirmative.filter((h) => h.value !== null);
  const negated = by(hits, 'PROHIBITED');
  const values = distinct(
    valued.flatMap((h) => (h.value === null ? [] : [h.value])),
    sameConfigValue,
  );
  if (values.length === 0) {
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONFIG_VALUE_MISSING', matched: affirmative, negated };
  }
  if (values.length > 1) {
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONFIG_VALUE_CONFLICT', matched: valued, negated };
  }
  const [value = ''] = values;
  if (!sameConfigValue(value, expected)) {
    return { outcome: 'FAIL', reason: 'CONFIG_VALUE_MISMATCH', matched: valued, negated };
  }
  if (negated.length > 0)
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONTRADICTION', matched: valued, negated };
  return { outcome: 'PASS', reason: 'MATCHED', matched: valued };
}

// ---------- absent and order ----------

function absentVerdict(hits: readonly Hit[]): Verdict {
  const affirmative = by(hits, 'AFFIRMATIVE');
  if (affirmative.length > 0) return { outcome: 'FAIL', reason: 'FORBIDDEN_PRESENT', matched: affirmative };
  const hedged = by(hits, 'HEDGED');
  if (hedged.length > 0) return { outcome: 'REVIEW_REQUIRED', reason: 'FORBIDDEN_HEDGED', matched: hedged };
  return { outcome: 'PASS', reason: 'ABSENT_OK', negated: by(hits, 'PROHIBITED') };
}

function orderVerdict(assertion: OrderAssertion, earlier: ReadonlyMap<string, Evidence>): Verdict {
  const steps = [assertion.before, assertion.after].map((id) => ({ id, evidence: earlier.get(id) }));
  const failed = steps.find(
    (s) => s.evidence?.result.outcome !== 'PASS' && s.evidence?.result.outcome !== 'REVIEW_REQUIRED',
  );
  if (failed)
    return { outcome: 'FAIL', reason: 'ORDER_STEP_MISSING', detail: `step "${failed.id}" did not pass` };
  const uncertain = steps.find((s) => s.evidence?.result.outcome === 'REVIEW_REQUIRED');
  if (uncertain) {
    return {
      outcome: 'REVIEW_REQUIRED',
      reason: 'ORDER_STEP_UNCERTAIN',
      detail: `step "${uncertain.id}" needs review`,
    };
  }
  const [a, b] = steps.map((s) => s.evidence?.first);
  if (!a || !b) return { outcome: 'FAIL', reason: 'ORDER_STEP_MISSING' };
  return happensBefore(a, b)
    ? { outcome: 'PASS', reason: 'ORDER_OK', matched: [a, b] }
    : {
        outcome: 'FAIL',
        reason: 'ORDER_VIOLATED',
        detail: `"${assertion.after}" comes before "${assertion.before}"`,
        matched: [b, a],
      };
}

// ---------- assertions and tests ----------

function verdictFor(assertion: Exclude<Assertion, OrderAssertion>, blocks: readonly Block[]): Verdict {
  const counted = (verdict: Verdict, hits: readonly Hit[]): Verdict => ({ ...verdict, count: hits.length });
  switch (assertion.kind) {
    case 'command': {
      const hits = findCommand(blocks, assertion);
      return counted(polarityVerdict(hits), hits);
    }
    case 'action': {
      const hits = findAction(blocks, assertion);
      return counted(polarityVerdict(hits), hits);
    }
    case 'configKey': {
      const hits = findConfig(blocks, assertion.key);
      return counted(configVerdict(assertion, hits), hits);
    }
    case 'threshold': {
      const hits = findThreshold(blocks, assertion);
      return counted(thresholdVerdict(assertion, hits), hits);
    }
    case 'absent': {
      const { match } = assertion;
      const hits = match.kind === 'command' ? findCommand(blocks, match) : findAction(blocks, match);
      return counted(absentVerdict(hits), hits);
    }
  }
}

function toEvidence(id: string, verdict: Verdict): Evidence {
  const matched = verdict.matched ?? [];
  const negated = verdict.negated ?? [];
  const first = verdict.outcome === 'PASS' ? matched.find((h) => h.polarity === 'AFFIRMATIVE') : undefined;
  return {
    result: {
      id,
      outcome: verdict.outcome,
      reason: verdict.reason,
      ...(verdict.detail ? { detail: verdict.detail } : {}),
      matched: refs(matched),
      negated: refs(negated),
      matchCount: verdict.count ?? matched.length + negated.length,
    },
    ...(first ? { first } : {}),
  };
}

function evaluateAssertion(assertion: Exclude<Assertion, OrderAssertion>, doc: NormalisedDoc): Evidence {
  // An emptied runbook has lost every step; unreadable ADF is rejected before evaluation.
  if (doc.blocks.length === 0) return toEvidence(assertion.id, { outcome: 'FAIL', reason: 'NO_CONTENT' });
  const blocks = inScope(doc.blocks, assertion.scope);
  if (!blocks) return toEvidence(assertion.id, { outcome: 'REVIEW_REQUIRED', reason: 'SCOPE_NOT_FOUND' });
  const verdict = verdictFor(assertion, blocks);
  // Content from include macros is not evaluated, so "not found" may be wrong: never fail on it.
  if (verdict.reason === 'NOT_FOUND' && doc.warnings.includes('UNEVALUATED_INCLUDED_CONTENT')) {
    return toEvidence(assertion.id, { ...verdict, outcome: 'REVIEW_REQUIRED', detail: INCLUDED_DETAIL });
  }
  return toEvidence(assertion.id, verdict);
}

const REASON_TEXT: Readonly<Record<ReasonCode, string>> = {
  MATCHED: 'found as an instruction',
  NOT_FOUND: 'not found on the page',
  NO_CONTENT: 'the page has no readable content',
  SCOPE_NOT_FOUND: 'the section or condition it is limited to was not found',
  PROHIBITED_ONLY: 'appears only as something not to do',
  CONTRADICTION: 'the page both instructs and prohibits it',
  HEDGED_ONLY: 'appears only as an optional step',
  NON_INSTRUCTIONAL_ONLY: 'appears only in quotes, examples, logs or history',
  THRESHOLD_MISMATCH: 'the threshold value differs',
  THRESHOLD_CONFLICT: 'the page states different values for this threshold',
  THRESHOLD_VALUE_MISSING: 'mentioned without a value in the expected unit',
  COMPARATOR_MISMATCH: 'the value matches but the comparison differs',
  CONFIG_VALUE_MISMATCH: 'the setting has a different value',
  CONFIG_VALUE_CONFLICT: 'the page gives the setting different values',
  CONFIG_VALUE_MISSING: 'the setting is mentioned without a value',
  ORDER_OK: 'the steps are in the expected order',
  ORDER_VIOLATED: 'the steps are in the wrong order',
  ORDER_STEP_MISSING: 'a step it depends on did not pass',
  ORDER_STEP_UNCERTAIN: 'a step it depends on needs review',
  ABSENT_OK: 'not instructed',
  FORBIDDEN_PRESENT: 'the page instructs something it must not',
  FORBIDDEN_HEDGED: 'the page suggests something it must not',
};

function explain(results: readonly AssertionResult[]): string {
  const n = results.length;
  const failed = results.filter((r) => r.outcome === 'FAIL');
  const review = results.filter((r) => r.outcome === 'REVIEW_REQUIRED');
  const needs = (count: number): string => (count === 1 ? 'needs' : 'need');
  let summary: string;
  if (failed.length > 0) {
    summary = `${String(failed.length)} of ${String(n)} checks failed`;
    if (review.length > 0) summary += ` and ${String(review.length)} ${needs(review.length)} review`;
  } else if (review.length > 0) {
    summary = `${String(review.length)} of ${String(n)} checks ${needs(review.length)} review`;
  } else {
    return n === 1 ? 'The check passed.' : `All ${String(n)} checks passed.`;
  }
  const lines = [...failed, ...review].map(
    (r) => `${r.id}: ${REASON_TEXT[r.reason]}${r.detail ? ` (${r.detail})` : ''}.`,
  );
  return [`${summary}.`, ...lines].join(' ');
}

function combine(results: readonly AssertionResult[]): Outcome {
  if (results.some((r) => r.outcome === 'FAIL')) return 'FAIL';
  if (results.some((r) => r.outcome === 'REVIEW_REQUIRED')) return 'REVIEW_REQUIRED';
  return 'PASS';
}

export function evaluateTest(doc: NormalisedDoc, test: TestRevision): TestEvaluation {
  const evidence = new Map<string, Evidence>();
  for (const assertion of test.assertions) {
    if (assertion.kind !== 'order') evidence.set(assertion.id, evaluateAssertion(assertion, doc));
  }
  for (const assertion of test.assertions) {
    if (assertion.kind === 'order')
      evidence.set(assertion.id, toEvidence(assertion.id, orderVerdict(assertion, evidence)));
  }
  const assertions = test.assertions.flatMap((a) => {
    const e = evidence.get(a.id);
    return e ? [e.result] : [];
  });
  return {
    testId: test.testId,
    revision: test.revision,
    outcome: combine(assertions),
    method: 'DETERMINISTIC',
    assertions,
    explanation: explain(assertions),
  };
}

export function evaluateSuite(doc: NormalisedDoc, tests: readonly TestRevision[]): TestEvaluation[] {
  return tests.map((t) => evaluateTest(doc, t));
}
