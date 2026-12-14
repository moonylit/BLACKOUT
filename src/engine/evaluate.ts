import {
  MAX_DETAIL_CHARS,
  MAX_EXPLANATION_CHARS,
  MAX_REFS_PER_ASSERTION,
  MAX_SNIPPET_CHARS,
  type Assertion,
  type AssertionResult,
  type BlockRef,
  type ConfigKeyAssertion,
  type OrderAssertion,
  type Outcome,
  type ReasonCode,
  type Scope,
  type TestRevision,
  type ThresholdAssertion,
  type Unit,
} from '../domain/schemas';
import type { Block, NormalisedDoc } from './adf';
import {
  bindEvidence,
  conditionMentioned,
  governingConditions,
  parseCondition,
  type Condition,
} from './condition';
import {
  findAction,
  findCommand,
  findConfig,
  findThreshold,
  happensBefore,
  inScope,
  sameConfigValue,
  sectionMatches,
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
  /** Affirmative hits of a passing step, in page order, used by order assertions. */
  readonly steps: readonly Hit[];
}

const INCLUDED_DETAIL = 'the page includes content that was not evaluated';
const TRUNCATED_DETAIL = 'part of the page was too large or too deeply nested to evaluate';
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

const live = <H extends Hit>(hits: readonly H[]): H[] =>
  hits.filter((h) => h.polarity === 'AFFIRMATIVE' || h.polarity === 'HEDGED');

/** Evidence with different wording never passes: it needs review when nothing exact was found. */
function worded(hits: readonly Hit[], verdict: (exact: readonly Hit[]) => Verdict): Verdict {
  const result = verdict(hits.filter((h) => !h.approximate));
  if (result.reason !== 'NOT_FOUND') return result;
  const differing = live(hits.filter((h) => h.approximate));
  return differing.length > 0
    ? { outcome: 'REVIEW_REQUIRED', reason: 'WORDING_DIFFERS', matched: differing }
    : result;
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

/** Conflicting values listed in a detail; the rest are counted. */
const MAX_LISTED_VALUES = 5;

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
    const shown = values.slice(0, MAX_LISTED_VALUES).map((v) => format(String(v)));
    const more = values.length - shown.length;
    const detail = `found ${shown.join(', ')}${more > 0 ? ` and ${String(more)} more` : ''}`;
    return { outcome: 'REVIEW_REQUIRED', reason: 'THRESHOLD_CONFLICT', detail, matched: valued, negated };
  }
  const [value = Number.NaN] = values;
  if (!nearlyEqual(value, assertion.value)) {
    const detail = `found ${format(String(value))}, expected ${format(String(assertion.value))}`;
    return { outcome: 'FAIL', reason: 'THRESHOLD_MISMATCH', detail, matched: valued, negated };
  }
  const stated = readings.map((r) => r.comparator).find((c) => c !== null && c !== assertion.comparator);
  if (stated) {
    const detail =
      stated === 'UNRESOLVED'
        ? 'the comparison could not be read reliably'
        : `found ${stated} ${format(String(value))}, expected ${assertion.comparator}`;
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
  const exact = hits.filter((h) => !h.approximate);
  const affirmative = by(exact, 'AFFIRMATIVE');
  if (affirmative.length > 0) return { outcome: 'FAIL', reason: 'FORBIDDEN_PRESENT', matched: affirmative };
  const hedged = by(exact, 'HEDGED');
  if (hedged.length > 0) return { outcome: 'REVIEW_REQUIRED', reason: 'FORBIDDEN_HEDGED', matched: hedged };
  const differing = live(hits.filter((h) => h.approximate));
  if (differing.length > 0)
    return { outcome: 'REVIEW_REQUIRED', reason: 'WORDING_DIFFERS', matched: differing };
  return { outcome: 'PASS', reason: 'ABSENT_OK', negated: by(exact, 'PROHIBITED') };
}

const sameSpan = (a: Hit, b: Hit): boolean => a.block === b.block && a.start < b.end && b.start < a.end;

/** The steps' evidence inside the order assertion's own scope; null when the scope is missing. */
function stepsInScope(steps: readonly (readonly Hit[])[], doc: NormalisedDoc, scope: Scope | undefined) {
  const blocks = inScope(doc.blocks, scope);
  if (!blocks) return null;
  const inside = new Set(blocks);
  return steps.map((hits) => hits.filter((h) => inside.has(h.block)));
}

function orderVerdict(
  assertion: OrderAssertion,
  earlier: ReadonlyMap<string, Evidence>,
  doc: NormalisedDoc,
): Verdict {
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
  if (assertion.scope?.condition) {
    const detail = 'an order limited to a condition cannot be checked';
    return { outcome: 'REVIEW_REQUIRED', reason: 'ORDER_STEP_UNCERTAIN', detail };
  }
  const scoped = stepsInScope(
    steps.map((s) => s.evidence?.steps ?? []),
    doc,
    assertion.scope,
  );
  if (!scoped) return { outcome: 'REVIEW_REQUIRED', reason: 'SCOPE_NOT_FOUND' };
  const [a, b] = scoped.map((hits) => hits[0]);
  const outside = steps.find((_, i) => scoped[i]?.length === 0);
  if (outside) {
    const detail = `step "${outside.id}" is not in the section the order is limited to`;
    return { outcome: 'REVIEW_REQUIRED', reason: 'ORDER_STEP_UNCERTAIN', detail };
  }
  if (!a || !b) return { outcome: 'FAIL', reason: 'ORDER_STEP_MISSING' };
  // One piece of text cannot be both steps.
  if (sameSpan(a, b)) {
    const detail = 'both steps match the same text';
    return { outcome: 'REVIEW_REQUIRED', reason: 'ORDER_STEP_UNCERTAIN', detail, matched: [a] };
  }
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

// ---------- condition scopes ----------

interface Bound<H extends Hit> {
  readonly kept: H[];
  readonly uncertain: H[];
  readonly mismatched: H[];
}

/**
 * Sorts evidence by whether its governing condition is the scope's condition. For an absent
 * assertion an unconditional instruction also applies under the condition.
 */
function bind<H extends Hit>(hits: readonly H[], wanted: Condition, absent: boolean): Bound<H> {
  const out: Bound<H> = { kept: [], uncertain: [], mismatched: [] };
  for (const h of hits) {
    const governing = governingConditions(h.block, h.start, h.end);
    const binding = governing.length === 0 ? 'NONE' : bindEvidence(wanted, governing);
    if (binding === 'MATCH' || (binding === 'NONE' && absent)) out.kept.push(h);
    else if (binding === 'UNCERTAIN') out.uncertain.push(h);
    else out.mismatched.push(h);
  }
  return out;
}

function conditioned<H extends Hit>(
  hits: readonly H[],
  wanted: Condition | null,
  absent: boolean,
  verdict: (hits: readonly H[]) => Verdict,
): Verdict {
  if (!wanted) return verdict(hits);
  const { kept, uncertain, mismatched } = bind(hits, wanted, absent);
  const result = verdict(kept);
  const unsure = live(uncertain);
  if (absent) {
    if (result.outcome !== 'PASS' || unsure.length === 0) return result;
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONDITION_UNCERTAIN', matched: unsure };
  }
  if (result.outcome === 'PASS' || (result.outcome === 'FAIL' && result.reason !== 'NOT_FOUND'))
    return result;
  if (unsure.length > 0)
    return { outcome: 'REVIEW_REQUIRED', reason: 'CONDITION_UNCERTAIN', matched: unsure };
  const elsewhere = live(mismatched);
  if (result.reason === 'NOT_FOUND' && elsewhere.length > 0) {
    const detail = 'found only outside the condition it is limited to';
    return { outcome: 'FAIL', reason: 'CONDITION_MISMATCH', detail, matched: elsewhere };
  }
  return result;
}

function verdictFor(
  assertion: Exclude<Assertion, OrderAssertion>,
  blocks: readonly Block[],
  wanted: Condition | null,
): Verdict {
  const counted = (verdict: Verdict, hits: readonly Hit[]): Verdict => ({ ...verdict, count: hits.length });
  switch (assertion.kind) {
    case 'command': {
      const hits = findCommand(blocks, assertion);
      return counted(
        conditioned(hits, wanted, false, (h) => worded(h, polarityVerdict)),
        hits,
      );
    }
    case 'action': {
      const hits = findAction(blocks, assertion);
      return counted(
        conditioned(hits, wanted, false, (h) => worded(h, polarityVerdict)),
        hits,
      );
    }
    case 'configKey': {
      const hits = findConfig(blocks, assertion.key);
      return counted(
        conditioned(hits, wanted, false, (h) => configVerdict(assertion, h)),
        hits,
      );
    }
    case 'threshold': {
      const hits = findThreshold(blocks, assertion);
      return counted(
        conditioned(hits, wanted, false, (h) => thresholdVerdict(assertion, h)),
        hits,
      );
    }
    case 'absent': {
      const { match } = assertion;
      const hits = match.kind === 'command' ? findCommand(blocks, match) : findAction(blocks, match);
      return counted(conditioned(hits, wanted, true, absentVerdict), hits);
    }
  }
}

function toEvidence(id: string, verdict: Verdict): Evidence {
  const matched = verdict.matched ?? [];
  const negated = verdict.negated ?? [];
  const steps =
    verdict.outcome === 'PASS'
      ? matched
          .filter((h) => h.polarity === 'AFFIRMATIVE')
          .sort((a, b) => a.block.order - b.block.order || a.start - b.start)
      : [];
  return {
    result: {
      id,
      outcome: verdict.outcome,
      reason: verdict.reason,
      ...(verdict.detail ? { detail: clip(verdict.detail, MAX_DETAIL_CHARS) } : {}),
      matched: refs(matched),
      negated: refs(negated),
      matchCount: verdict.count ?? matched.length + negated.length,
    },
    steps,
  };
}

/** Why content that could hold the evidence was not evaluated, or null when all of it was. */
function unevaluatedDetail(doc: NormalisedDoc, scope: Scope | undefined): string | null {
  const headings = scope?.headings;
  const relevant = doc.unevaluated.filter(
    (u) => !headings || u.anywhere === true || sectionMatches(u.sectionPath, headings),
  );
  if (relevant.length === 0) return null;
  return relevant.some((u) => u.reason === 'UNEVALUATED_INCLUDED_CONTENT')
    ? INCLUDED_DETAIL
    : TRUNCATED_DETAIL;
}

function evaluateAssertion(assertion: Exclude<Assertion, OrderAssertion>, doc: NormalisedDoc): Evidence {
  const unread = unevaluatedDetail(doc, assertion.scope);
  // An emptied runbook has lost every step; unreadable ADF is rejected before evaluation.
  if (doc.blocks.length === 0) {
    const verdict: Verdict = unread
      ? { outcome: 'REVIEW_REQUIRED', reason: 'NO_CONTENT', detail: unread }
      : { outcome: 'FAIL', reason: 'NO_CONTENT' };
    return toEvidence(assertion.id, verdict);
  }
  const blocks = inScope(doc.blocks, assertion.scope);
  if (!blocks) return toEvidence(assertion.id, { outcome: 'REVIEW_REQUIRED', reason: 'SCOPE_NOT_FOUND' });
  const condition = assertion.scope?.condition;
  const wanted = condition ? parseCondition(condition) : null;
  if (wanted && !conditionMentioned(wanted, blocks)) {
    return toEvidence(assertion.id, { outcome: 'REVIEW_REQUIRED', reason: 'SCOPE_NOT_FOUND' });
  }
  const verdict = verdictFor(assertion, blocks, wanted);
  // Unevaluated content (includes, truncated parts) may hold the step or the forbidden instruction:
  // neither "not found" nor "absent" can be confirmed while relevant content is unread.
  const unconfirmed = verdict.reason === 'NOT_FOUND' || verdict.reason === 'ABSENT_OK';
  if (unread && unconfirmed) {
    return toEvidence(assertion.id, { ...verdict, outcome: 'REVIEW_REQUIRED', detail: unread });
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
  WORDING_DIFFERS: 'found only with different wording, such as an extra word, object or argument',
  CONDITION_MISMATCH: 'found, but not under the condition it is limited to',
  CONDITION_UNCERTAIN: 'found, but its condition could not be confirmed',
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
      evidence.set(assertion.id, toEvidence(assertion.id, orderVerdict(assertion, evidence, doc)));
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
    explanation: clip(explain(assertions), MAX_EXPLANATION_CHARS),
  };
}

export function evaluateSuite(doc: NormalisedDoc, tests: readonly TestRevision[]): TestEvaluation[] {
  return tests.map((t) => evaluateTest(doc, t));
}
