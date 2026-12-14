import { describe, expect, test } from 'vitest';
import { TestRevisionSchema } from '../../src/domain/schemas';
import { doc, h, p, type Node } from '../fixtures/adf';
import { evaluateBounded } from '../support/bounded';

// H9: every evaluation must terminate quickly, whatever the page contains. Each case runs in a
// worker that is killed at the deadline; start-up is allowed separately (support/bounded.ts).

const DEADLINE_MS = 5000;
/** Evaluation itself (excluding worker start-up) must stay well under the deadline. */
const BUDGET_MS = 2000;

const revision = (assertion: unknown) =>
  TestRevisionSchema.parse({
    testId: 'tc-bounded',
    revision: 1,
    procedure: 'Bounded check',
    assertions: [assertion],
    sources: [],
    origin: 'MANUAL',
    authoredBy: 'user-1',
    publishedToPageAudience: true,
  });

const DRAIN = { id: 'a', kind: 'action', phrase: 'drain the payment queue' };
const NO_PRIMARY = {
  id: 'a',
  kind: 'absent',
  match: { kind: 'action', phrase: 'restart the primary database' },
};

const headingWithLevel = (level: unknown, value: string): Node => ({ ...h(1, value), attrs: { level } });

/** A page nested `depth` blockquotes deep, built as JSON text: serialising the object would overflow. */
function nestedJson(depth: number, inner: Node): string {
  const open = '{"type":"blockquote","content":['.repeat(depth);
  return `{"type":"doc","version":1,"content":[${open}${JSON.stringify(inner)}${']}'.repeat(depth)}]}`;
}

const CASES: readonly [string, Node | string, unknown, string][] = [
  ['text that starts with a comma', doc(p(', drain the payment queue')), DRAIN, 'PASS'],
  // Kept under the block size limit so that the comma scanner itself is exercised.
  ['only commas before the step', doc(p(`${', '.repeat(9000)}drain the payment queue`)), DRAIN, 'PASS'],
  // Text past the block size limit is not read, so a step there cannot be confirmed either way.
  [
    'step beyond the block size limit',
    doc(p(`${', '.repeat(20000)}drain the payment queue`)),
    DRAIN,
    'REVIEW_REQUIRED',
  ],
  ['heading level 0', doc(headingWithLevel(0, 'Procedure'), p('Drain the payment queue.')), DRAIN, 'PASS'],
  [
    'negative heading level',
    doc(headingWithLevel(-3, 'Procedure'), p('Drain the payment queue.')),
    DRAIN,
    'PASS',
  ],
  [
    'non-numeric heading level',
    doc(headingWithLevel('x', 'Procedure'), p('Drain the payment queue.')),
    DRAIN,
    'PASS',
  ],
  [
    '-Infinity heading level',
    doc(headingWithLevel(Number.NEGATIVE_INFINITY, 'Procedure'), p('Drain the payment queue.')),
    DRAIN,
    'PASS',
  ],
  ['one huge block of repeated steps', doc(p('drain the payment queue, '.repeat(4000))), DRAIN, 'PASS'],
  [
    'many blocks',
    doc(...Array.from({ length: 20000 }, (_, i) => p(`Step ${String(i)}: check the dashboard.`))),
    DRAIN,
    'FAIL',
  ],
  // Content nested beyond the limit is not read, so absence cannot be confirmed.
  ['very deep nesting', nestedJson(5000, p('Restart the primary database.')), NO_PRIMARY, 'REVIEW_REQUIRED'],
];

describe('evaluator termination and resource bounds', () => {
  test.each(CASES)(
    '%s',
    async (_name, adf, assertion, outcome) => {
      const json = typeof adf === 'string' ? adf : JSON.stringify(adf);
      const result = await evaluateBounded(json, revision(assertion), DEADLINE_MS);
      expect(result.ok ? result.outcomes[0]?.[0] : result.error).toBe(outcome);
      if (result.ok) expect(result.ms).toBeLessThan(BUDGET_MS);
    },
    15000,
  );
});
