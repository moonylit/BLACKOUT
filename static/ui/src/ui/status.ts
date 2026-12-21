import type { ResultView, RunSummaryView } from '../../../../src/domain/records';
import type { ReasonCode } from '../../../../src/domain/schemas';

// The visual vocabulary: green passes, red fails or regressed, blue is remediation in progress,
// yellow is a gap (never passed). Every status also has a glyph and words, never colour alone.

export type Status = 'pass' | 'fail' | 'gap' | 'review' | 'remediation' | 'pending' | 'none';

export const STATUS_LABEL: Readonly<Record<Status, string>> = {
  pass: 'Passing',
  fail: 'Failing',
  gap: 'Gap',
  review: 'Needs review',
  remediation: 'Remediation open',
  pending: 'Pending',
  none: 'Not set up',
};

/** A result's status: a failure that passed before is a regression, one that never passed a gap. */
export function resultStatus(result: Pick<ResultView, 'outcome' | 'lastPassingVersion'>): Status {
  if (result.outcome === 'PASS') return 'pass';
  if (result.outcome === 'REVIEW_REQUIRED') return 'review';
  return result.lastPassingVersion === undefined ? 'gap' : 'fail';
}

/** A version's status in a runbook's history. */
export function versionStatus(v: Pick<RunSummaryView, 'summary' | 'gaps'>): Status {
  if (v.summary.total === 0) return 'none';
  if (v.summary.fail > v.gaps) return 'fail';
  if (v.summary.fail > 0) return 'gap';
  if (v.summary.review > 0) return 'review';
  return 'pass';
}

const MATCH: Readonly<Record<ReasonCode, string>> = {
  MATCHED: 'Matched',
  ABSENT_OK: 'Not present',
  ORDER_OK: 'In order',
  NOT_FOUND: 'Not found',
  NO_CONTENT: 'Not found',
  SCOPE_NOT_FOUND: 'Section missing',
  ORDER_STEP_MISSING: 'Step missing',
  ORDER_STEP_UNCERTAIN: 'Uncertain',
  ORDER_VIOLATED: 'Wrong order',
  WORDING_DIFFERS: 'Wording differs',
  THRESHOLD_MISMATCH: 'Value differs',
  THRESHOLD_VALUE_MISSING: 'Value missing',
  COMPARATOR_MISMATCH: 'Value differs',
  CONFIG_VALUE_MISMATCH: 'Value differs',
  CONFIG_VALUE_MISSING: 'Value missing',
  THRESHOLD_CONFLICT: 'Conflicting',
  CONFIG_VALUE_CONFLICT: 'Conflicting',
  CONTRADICTION: 'Conflicting',
  PROHIBITED_ONLY: 'Only forbidden',
  FORBIDDEN_PRESENT: 'Forbidden step present',
  FORBIDDEN_HEDGED: 'Forbidden step optional',
  HEDGED_ONLY: 'Only optional',
  NON_INSTRUCTIONAL_ONLY: 'Not instructed',
  CONDITION_MISMATCH: 'Condition differs',
  CONDITION_UNCERTAIN: 'Uncertain',
};

/** The short label of a check's reason code, for the Match column. */
export const matchLabel = (reason: ReasonCode): string => MATCH[reason];

export const versionLabel = (version: number): string => `v${String(version)}`;

const TIME = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
export const timeLabel = (iso: string): string => TIME.format(new Date(iso));

const DATE = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });
export const dateLabel = (iso: string): string => DATE.format(new Date(iso));
