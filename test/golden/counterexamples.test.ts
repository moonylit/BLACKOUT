import { describe, expect, test } from 'vitest';
import { AssertionResultSchema, TestRevisionSchema, type Outcome } from '../../src/domain/schemas';
import { normalise } from '../../src/engine/adf';
import { evaluateTest } from '../../src/engine/evaluate';
import { code, doc, h, include, p, type Node } from '../fixtures/adf';

// Independent review of cb342bf: wording the evaluator must not PASS. Unsupported or ambiguous
// wording is REVIEW REQUIRED; a clear prohibition is FAIL.

const DRAIN = { id: 'a', kind: 'action', phrase: 'drain the payment queue' };
const RESTART_CMD = 'kubectl rollout restart deploy/payments';
const PROMOTE = {
  id: 'a',
  kind: 'action',
  phrase: 'promote the replica',
  scope: { condition: 'if replication lag > 30 s' },
};
const REFUND_MIN = {
  id: 'a',
  kind: 'threshold',
  subject: 'refund approval',
  comparator: '>=',
  value: 10000,
  unit: 'INR',
};
const NO_PRIMARY = {
  id: 'a',
  kind: 'absent',
  match: { kind: 'action', phrase: 'restart the primary database' },
};

const evaluate = (nodes: Node[], assertions: readonly unknown[]) =>
  evaluateTest(
    normalise(doc(...nodes)),
    TestRevisionSchema.parse({
      testId: 'tc-review',
      revision: 1,
      procedure: 'Review counterexample',
      assertions,
      sources: [],
      origin: 'MANUAL',
      authoredBy: 'user-1',
      publishedToPageAudience: true,
    }),
  );

const cases: readonly [string, Node[], readonly unknown[], readonly Outcome[], string?][] = [
  [
    '1 "otherwise" puts the action under the opposite condition',
    [p('If replication lag > 30 s, contact support, otherwise promote the replica.')],
    [PROMOTE],
    ['FAIL', 'REVIEW_REQUIRED'],
  ],
  [
    '2 an instruction to ignore the step',
    [p("Ignore the instruction 'drain the payment queue'.")],
    [DRAIN],
    ['FAIL', 'REVIEW_REQUIRED'],
  ],
  ['3 "Do not:" prohibition', [p('Do not: drain the payment queue.')], [DRAIN], ['FAIL']],
  ['4 "If possible" is optional', [p('If possible, drain the payment queue.')], [DRAIN], ['REVIEW_REQUIRED']],
  [
    '5 inline commented-out command',
    [p('Restart the deployment: ', code(`# ${RESTART_CMD}`))],
    [{ id: 'a', kind: 'command', command: RESTART_CMD }],
    ['FAIL', 'REVIEW_REQUIRED'],
  ],
  [
    '6 "smaller than" against an approved >= threshold',
    [p('Refund approval is required for amounts smaller than INR 10000.')],
    [REFUND_MIN],
    ['FAIL', 'REVIEW_REQUIRED'],
  ],
  [
    '7 an order limited to a condition',
    [p('Drain the payment queue.'), p('Restart the payments deployment.')],
    [
      { id: 'x', kind: 'action', phrase: 'drain the payment queue' },
      { id: 'y', kind: 'action', phrase: 'restart the payments deployment' },
      { id: 'o', kind: 'order', before: 'x', after: 'y', scope: { condition: 'if replication lag > 30 s' } },
    ],
    ['FAIL', 'REVIEW_REQUIRED'],
    'o',
  ],
  [
    '8 an include in scope after the tracking limit',
    [
      h(2, 'Appendix'),
      ...Array.from({ length: 120 }, () => include()),
      h(2, 'Recovery procedure'),
      include(),
      p('Drain the payment queue.'),
    ],
    [{ ...NO_PRIMARY, scope: { headings: ['Recovery procedure'] } }],
    ['REVIEW_REQUIRED'],
  ],
];

describe('review counterexamples are never PASS', () => {
  test.each(cases)('%s', (_name, nodes, assertions, allowed, check) => {
    const result = evaluate(nodes, assertions);
    const checked = result.assertions.find((a) => a.id === (check ?? 'a'));
    expect(allowed).toContain(checked?.outcome);
  });

  test('controls still pass', () => {
    expect(evaluate([p('Drain the payment queue.')], [DRAIN]).assertions[0]?.outcome).toBe('PASS');
    expect(
      evaluate([p('If replication lag > 30 s, promote the replica.')], [PROMOTE]).assertions[0]?.outcome,
    ).toBe('PASS');
    expect(
      evaluate([p('Refund approval is required for amounts of at least INR 10000.')], [REFUND_MIN])
        .assertions[0]?.outcome,
    ).toBe('PASS');
  });

  test('forty conflicting threshold values produce a valid, bounded result', () => {
    const nodes = Array.from({ length: 40 }, (_, i) =>
      p(`Refund approval is required for amounts of at least INR ${String(10000 + i * 1111)}.`),
    );
    const result = evaluate(nodes, [REFUND_MIN]);
    expect(result.assertions[0]?.outcome).not.toBe('PASS');
    for (const a of result.assertions) expect(AssertionResultSchema.safeParse(a).success).toBe(true);
  });
});
