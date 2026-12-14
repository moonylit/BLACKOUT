import { describe, expect, test } from 'vitest';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../../src/demo/paymentsRunbook';
import { TestRevisionSchema, type TestResult } from '../../src/domain/schemas';
import { normalise } from '../../src/engine/adf';
import { evaluateTest } from '../../src/engine/evaluate';
import { toTestResult } from '../../src/engine/regression';
import { EVALUATOR_VERSION } from '../../src/engine/version';
import { EXPECTED, EXPECTED_EVALUATOR_VERSION } from './paymentsRunbook.expected';

const suite = PAYMENTS_TESTS.map((t) =>
  TestRevisionSchema.parse({
    testId: t.testId,
    revision: 1,
    procedure: t.procedure,
    assertions: t.assertions,
    sources: [],
    origin: 'MANUAL',
    authoredBy: 'golden',
    publishedToPageAudience: true,
  }),
);

const VERSIONS = ['v1', 'v2', 'v3', 'v4'] as const;

function runAll(): Record<(typeof VERSIONS)[number], string[][]> {
  const out = {} as Record<(typeof VERSIONS)[number], string[][]>;
  let previous: readonly TestResult[] = [];
  VERSIONS.forEach((name, index) => {
    const page = normalise(PAYMENTS_VERSIONS[name]);
    const results = suite.map((revision) => {
      const prior = previous.find((r) => r.testId === revision.testId);
      return toTestResult(evaluateTest(page, revision), prior, index + 1);
    });
    out[name] = results.map((r) => [
      r.testId,
      r.outcome,
      r.transition,
      r.assertions.map((a) => `${a.id}:${a.reason}`).join(' '),
    ]);
    previous = results;
  });
  return out;
}

describe('golden: payments runbook v1–v4', () => {
  test('goldens belong to the current evaluator version', () => {
    // Changing evaluation behaviour changes these results: review them and bump EVALUATOR_VERSION together.
    expect(EVALUATOR_VERSION).toBe(EXPECTED_EVALUATOR_VERSION);
  });

  const actual = runAll();
  test.each(VERSIONS)('%s matches the reviewed results', (name) => {
    expect(actual[name]).toEqual(EXPECTED[name]);
  });
});
