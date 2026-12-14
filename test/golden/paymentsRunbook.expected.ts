// Golden results for the payments runbook, reviewed by hand. If the engine's output changes,
// review the difference, update this file and bump EVALUATOR_VERSION together.

export const EXPECTED_EVALUATOR_VERSION = '2.0.0';

type Row = readonly [testId: string, outcome: string, transition: string, reasons: string];

export const EXPECTED: Readonly<Record<'v1' | 'v2' | 'v3' | 'v4', readonly Row[]>> = {
  v1: [
    ['tc-drain', 'PASS', 'NEW', 'drain:MATCHED'],
    ['tc-restart', 'PASS', 'NEW', 'restart:MATCHED'],
    ['tc-order', 'PASS', 'NEW', 'drain:MATCHED restart:MATCHED order:ORDER_OK'],
    ['tc-refund', 'PASS', 'NEW', 'refund:MATCHED'],
    ['tc-retry', 'PASS', 'NEW', 'retry:MATCHED'],
    ['tc-no-primary', 'PASS', 'NEW', 'no-primary:ABSENT_OK'],
    ['tc-failover', 'PASS', 'NEW', 'promote:MATCHED'],
  ],
  // The drain step was deleted.
  v2: [
    ['tc-drain', 'FAIL', 'REGRESSED', 'drain:NOT_FOUND'],
    ['tc-restart', 'PASS', 'STILL_PASSING', 'restart:MATCHED'],
    ['tc-order', 'FAIL', 'REGRESSED', 'drain:NOT_FOUND restart:MATCHED order:ORDER_STEP_MISSING'],
    ['tc-refund', 'PASS', 'STILL_PASSING', 'refund:MATCHED'],
    ['tc-retry', 'PASS', 'STILL_PASSING', 'retry:MATCHED'],
    ['tc-no-primary', 'PASS', 'STILL_PASSING', 'no-primary:ABSENT_OK'],
    ['tc-failover', 'PASS', 'STILL_PASSING', 'promote:MATCHED'],
  ],
  // Misleading edits: drain prohibited, threshold changed, forbidden step suggested.
  v3: [
    ['tc-drain', 'FAIL', 'STILL_FAILING', 'drain:PROHIBITED_ONLY'],
    ['tc-restart', 'PASS', 'STILL_PASSING', 'restart:MATCHED'],
    ['tc-order', 'FAIL', 'STILL_FAILING', 'drain:PROHIBITED_ONLY restart:MATCHED order:ORDER_STEP_MISSING'],
    ['tc-refund', 'FAIL', 'REGRESSED', 'refund:THRESHOLD_MISMATCH'],
    ['tc-retry', 'PASS', 'STILL_PASSING', 'retry:MATCHED'],
    ['tc-no-primary', 'REVIEW_REQUIRED', 'REGRESSED', 'no-primary:FORBIDDEN_HEDGED'],
    ['tc-failover', 'PASS', 'STILL_PASSING', 'promote:MATCHED'],
  ],
  // Fixed with different wording: an alias for draining and ₹10k notation.
  v4: [
    ['tc-drain', 'PASS', 'FIXED', 'drain:MATCHED'],
    ['tc-restart', 'PASS', 'STILL_PASSING', 'restart:MATCHED'],
    ['tc-order', 'PASS', 'FIXED', 'drain:MATCHED restart:MATCHED order:ORDER_OK'],
    ['tc-refund', 'PASS', 'FIXED', 'refund:MATCHED'],
    ['tc-retry', 'PASS', 'STILL_PASSING', 'retry:MATCHED'],
    ['tc-no-primary', 'PASS', 'FIXED', 'no-primary:ABSENT_OK'],
    ['tc-failover', 'PASS', 'STILL_PASSING', 'promote:MATCHED'],
  ],
};
