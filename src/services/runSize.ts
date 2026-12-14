import type { TestRun } from '../domain/records';
import type { AssertionResult, BlockRef, TestResult } from '../domain/schemas';

// Keeps a stored run under the Custom Entity Store object limit (240 KiB) with room to spare
// (M5). Outcomes, reasons and transitions are always kept; evidence is trimmed step by step,
// and the run says so with an EVIDENCE_TRIMMED warning.

export const MAX_RUN_BYTES = 200_000;
export const EVIDENCE_TRIMMED = 'EVIDENCE_TRIMMED';
const MAX_WARNINGS = 10;
const SHORT_SNIPPET = 120;
const SHORT_EXPLANATION = 300;
const TINY_EXPLANATION = 80;

const bytes = (run: TestRun): number => Buffer.byteLength(JSON.stringify(run));

const shortRef = (ref: BlockRef): BlockRef => ({
  ...ref,
  section: ref.section.slice(0, SHORT_SNIPPET),
  snippet: ref.snippet.slice(0, SHORT_SNIPPET),
});

const eachAssertion =
  (f: (a: AssertionResult) => AssertionResult) =>
  (r: TestResult): TestResult => ({ ...r, assertions: r.assertions.map(f) });

const withoutEvidence = (a: AssertionResult): AssertionResult => {
  const rest = { ...a, matched: [], negated: [] };
  delete rest.detail;
  return rest;
};

/** Trimming steps, from least to most lossy. */
const STEPS: readonly ((r: TestResult) => TestResult)[] = [
  eachAssertion((a) => ({ ...a, matched: a.matched.map(shortRef), negated: a.negated.map(shortRef) })),
  eachAssertion((a) => ({ ...a, matched: a.matched.slice(0, 1), negated: a.negated.slice(0, 1) })),
  (r) => ({ ...eachAssertion(withoutEvidence)(r), explanation: r.explanation.slice(0, SHORT_EXPLANATION) }),
  (r) => ({ ...r, explanation: r.explanation.slice(0, TINY_EXPLANATION) }),
  (r) => ({ ...r, assertions: r.assertions.filter((a) => a.outcome !== 'PASS') }),
  (r) => ({ ...r, assertions: [] }),
];

function warned(warnings: readonly string[]): string[] {
  if (warnings.includes(EVIDENCE_TRIMMED)) return [...warnings];
  return [...warnings.slice(0, MAX_WARNINGS - 1), EVIDENCE_TRIMMED];
}

/** The run, with evidence trimmed only as far as needed to fit `MAX_RUN_BYTES`. */
export function boundRun(run: TestRun): TestRun {
  if (bytes(run) <= MAX_RUN_BYTES) return run;
  let current: TestRun = { ...run, warnings: warned(run.warnings) };
  for (const step of STEPS) {
    current = { ...current, results: current.results.map(step) };
    if (bytes(current) <= MAX_RUN_BYTES) return current;
  }
  return current;
}
