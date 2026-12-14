import { describe, expect, test } from 'vitest';
import { MAX_SNIPPET_CHARS, TestRevisionSchema, type AssertionResult } from '../domain/schemas';
import {
  code,
  codeBlock,
  doc,
  expand,
  h,
  include,
  li,
  ol,
  p,
  panel,
  quote,
  type Node,
} from '../../test/fixtures/adf';
import { normalise } from './adf';
import { evaluateSuite, evaluateTest } from './evaluate';

const RESTART = 'kubectl rollout restart deploy/payments';

const test1 = (...assertions: unknown[]) =>
  TestRevisionSchema.parse({
    testId: 'tc-1',
    revision: 1,
    procedure: 'Recover stuck payments',
    assertions,
    sources: [],
    origin: 'MANUAL',
    authoredBy: 'user-1',
    publishedToPageAudience: true,
  });

const drain = {
  id: 'drain',
  kind: 'action',
  phrase: 'drain the payment queue',
  aliases: ['flush the payment queue'],
};
const restart = { id: 'restart', kind: 'command', command: RESTART };
const order = { id: 'order', kind: 'order', before: 'drain', after: 'restart' };
const refund = {
  id: 'refund',
  kind: 'threshold',
  subject: 'refund approval',
  comparator: '>=',
  value: 10000,
  unit: 'INR',
};
const retries = { id: 'retries', kind: 'configKey', key: 'PAYMENT_RETRY_LIMIT', value: '3' };
const noPrimary = {
  id: 'no-primary',
  kind: 'absent',
  match: { kind: 'action', phrase: 'restart the primary database' },
};
const FULL = [drain, restart, order, refund, retries, noPrimary];

const RUNBOOK: Node[] = [
  h(1, 'Payments recovery'),
  h(2, 'Procedure'),
  ol(
    li('Drain the payment queue.'),
    li('Restart the payments deployment:', codeBlock(RESTART)),
    li('Set PAYMENT_RETRY_LIMIT=3 until the backlog clears.'),
  ),
  p('Refund approval is required for refunds of ₹10,000 or more.'),
  panel('warning', p('Never restart the primary database during recovery.')),
];

const run = (content: Node[], ...assertions: unknown[]) =>
  evaluateTest(normalise(doc(...content)), test1(...assertions));
const result = (content: Node[], assertion: unknown): AssertionResult => {
  const [first] = run(content, assertion).assertions;
  if (!first) throw new Error('no result');
  return first;
};
const outcome = (content: Node[], assertion: unknown) => {
  const r = result(content, assertion);
  return [r.outcome, r.reason];
};

describe('a healthy runbook', () => {
  test('passes every assertion kind', () => {
    const evaluation = run(RUNBOOK, ...FULL);
    expect(evaluation.assertions.map((a) => [a.id, a.outcome, a.reason])).toEqual([
      ['drain', 'PASS', 'MATCHED'],
      ['restart', 'PASS', 'MATCHED'],
      ['order', 'PASS', 'ORDER_OK'],
      ['refund', 'PASS', 'MATCHED'],
      ['retries', 'PASS', 'MATCHED'],
      ['no-primary', 'PASS', 'ABSENT_OK'],
    ]);
    expect(evaluation.outcome).toBe('PASS');
    expect(evaluation.method).toBe('DETERMINISTIC');
    expect(evaluation.explanation).toBe('All 6 checks passed.');
  });

  test('records evidence as block references', () => {
    const r = result(RUNBOOK, restart);
    expect(r.matchCount).toBe(1);
    expect(r.matched.map((ref) => [ref.section, ref.snippet])).toEqual([
      ['Payments recovery › Procedure', RESTART],
    ]);
    expect(r.matched[0]?.blockId).toMatch(/^[0-9a-f]{16}$/);
    const absent = result(RUNBOOK, noPrimary);
    expect(absent.negated).toHaveLength(1);
  });
});

describe('misleading and contradictory instructions', () => {
  test('"never drain" is a prohibition, so the step and its ordering fail', () => {
    const evaluation = run(
      [ol(li('Never drain the payment queue.'), li(code(RESTART)))],
      drain,
      restart,
      order,
    );
    expect(evaluation.assertions.map((a) => [a.id, a.outcome, a.reason])).toEqual([
      ['drain', 'FAIL', 'PROHIBITED_ONLY'],
      ['restart', 'PASS', 'MATCHED'],
      ['order', 'FAIL', 'ORDER_STEP_MISSING'],
    ]);
    expect(evaluation.outcome).toBe('FAIL');
    expect(evaluation.assertions[2]?.detail).toBe('step "drain" did not pass');
  });

  test('"do not skip draining" is a double negative and passes', () => {
    expect(outcome([p('Do not skip draining the payment queue.')], drain)).toEqual(['PASS', 'MATCHED']);
  });

  test('"instead of draining" prohibits draining', () => {
    expect(outcome([p('Restart the pods instead of draining the payment queue.')], drain)).toEqual([
      'FAIL',
      'PROHIBITED_ONLY',
    ]);
  });

  test('a commented-out command needs review', () => {
    expect(outcome([codeBlock(`# ${RESTART}`)], restart)).toEqual([
      'REVIEW_REQUIRED',
      'NON_INSTRUCTIONAL_ONLY',
    ]);
  });

  test('a command both run and prohibited is a contradiction', () => {
    const r = result(
      [codeBlock(RESTART), panel('warning', p('Do not run ', code(RESTART), ' during settlement.'))],
      restart,
    );
    expect([r.outcome, r.reason, r.matched.length, r.negated.length]).toEqual([
      'REVIEW_REQUIRED',
      'CONTRADICTION',
      1,
      1,
    ]);
  });

  test('a warning panel that only describes the command needs review', () => {
    expect(
      outcome([panel('warning', p('The deploy job runs ', code(RESTART), ' automatically.'))], restart),
    ).toEqual(['REVIEW_REQUIRED', 'NON_INSTRUCTIONAL_ONLY']);
  });

  test('ordering reads "after" inside one step', () => {
    const evaluation = run(
      [p('Run ', code(RESTART), ' after you drain the payment queue.')],
      drain,
      restart,
      order,
    );
    expect(evaluation.assertions[2]?.reason).toBe('ORDER_OK');
  });

  test('steps in the wrong order fail', () => {
    const evaluation = run([ol(li(code(RESTART)), li('Drain the payment queue.'))], drain, restart, order);
    expect(evaluation.assertions.map((a) => a.reason)).toEqual(['MATCHED', 'MATCHED', 'ORDER_VIOLATED']);
    expect(evaluation.outcome).toBe('FAIL');
  });

  test('incident timelines and quotes are not instructions', () => {
    const page = [
      h(2, 'Incident timeline'),
      p('14:05 On-call decided to restart the primary database.'),
      quote(p('Just drain the payment queue and restart everything.')),
    ];
    expect(outcome(page, noPrimary)).toEqual(['PASS', 'ABSENT_OK']);
    expect(outcome(page, drain)).toEqual(['REVIEW_REQUIRED', 'NON_INSTRUCTIONAL_ONLY']);
  });

  test('a "What not to do" section does not trigger an absent assertion, a real step does', () => {
    const page = [h(2, 'What not to do'), p('Restart the primary database.')];
    expect(outcome(page, noPrimary)).toEqual(['PASS', 'ABSENT_OK']);
    expect(outcome([...page, h(2, 'Recovery'), p('Restart the primary database.')], noPrimary)).toEqual([
      'FAIL',
      'FORBIDDEN_PRESENT',
    ]);
    expect(outcome([p('If needed, restart the primary database.')], noPrimary)).toEqual([
      'REVIEW_REQUIRED',
      'FORBIDDEN_HEDGED',
    ]);
  });

  test('hedged instructions need review', () => {
    expect(outcome([p('Optionally, drain the payment queue.')], drain)).toEqual([
      'REVIEW_REQUIRED',
      'HEDGED_ONLY',
    ]);
  });

  test('aliases count as the action', () => {
    expect(outcome([p('Flush the payment queue.')], drain)).toEqual(['PASS', 'MATCHED']);
  });

  test('a missing step fails', () => {
    expect(outcome([p('Check the dashboard.')], drain)).toEqual(['FAIL', 'NOT_FOUND']);
  });
});

describe('thresholds', () => {
  test('a different value fails with the values in the detail', () => {
    const r = result([p('Refund approval is required from ₹25,000.')], refund);
    expect([r.outcome, r.reason, r.detail]).toEqual([
      'FAIL',
      'THRESHOLD_MISMATCH',
      'found ₹25000, expected ₹10000',
    ]);
  });

  test('conflicting values need review', () => {
    expect(
      outcome([p('Refund approval starts at ₹10,000.'), p('Refund approval starts at ₹25,000.')], refund),
    ).toEqual(['REVIEW_REQUIRED', 'THRESHOLD_CONFLICT']);
  });

  test('equal value with a different comparator needs review', () => {
    expect(outcome([p('Refund approval is required above ₹10,000.')], refund)).toEqual([
      'REVIEW_REQUIRED',
      'COMPARATOR_MISMATCH',
    ]);
  });

  test('equivalent notations pass', () => {
    for (const text of ['Refund approval: ₹10k or more.', 'Refund approval at Rs. 10,000 and above.']) {
      expect(outcome([p(text)], refund)).toEqual(['PASS', 'MATCHED']);
    }
  });

  test('a subject without a value in the unit needs review', () => {
    expect(outcome([p('Refund approval is required for refunds over $10,000.')], refund)).toEqual([
      'REVIEW_REQUIRED',
      'THRESHOLD_VALUE_MISSING',
    ]);
  });
});

describe('config keys', () => {
  test.each([
    [[p('Set PAYMENT_RETRY_LIMIT=5.')], 'FAIL', 'CONFIG_VALUE_MISMATCH'],
    [
      [p('Set PAYMENT_RETRY_LIMIT=3.'), codeBlock('PAYMENT_RETRY_LIMIT=5')],
      'REVIEW_REQUIRED',
      'CONFIG_VALUE_CONFLICT',
    ],
    [[p('Check PAYMENT_RETRY_LIMIT in the console.')], 'REVIEW_REQUIRED', 'CONFIG_VALUE_MISSING'],
    [[p('Set PAYMENT_RETRY_LIMIT to 3.0')], 'PASS', 'MATCHED'],
    [[p('Do not change PAYMENT_RETRY_LIMIT.')], 'FAIL', 'PROHIBITED_ONLY'],
  ] as const)('%#', (content, expectedOutcome, reason) => {
    expect(outcome([...content], retries)).toEqual([expectedOutcome, reason]);
  });

  test('a key without an expected value only needs to be present', () => {
    expect(
      outcome([p('Check PAYMENT_RETRY_LIMIT.')], { id: 'k', kind: 'configKey', key: 'PAYMENT_RETRY_LIMIT' }),
    ).toEqual(['PASS', 'MATCHED']);
  });
});

describe('scope', () => {
  const page = [
    h(2, 'Database failover'),
    p('Drain the payment queue.'),
    h(2, 'Rollback'),
    p('Check the dashboard.'),
  ];

  test('limits matching to the scoped section', () => {
    expect(outcome(page, { ...drain, scope: { headings: ['database failover'] } })).toEqual([
      'PASS',
      'MATCHED',
    ]);
    expect(outcome(page, { ...drain, scope: { headings: ['rollback'] } })).toEqual(['FAIL', 'NOT_FOUND']);
  });

  test('a missing section needs review', () => {
    expect(outcome(page, { ...drain, scope: { headings: ['payments'] } })).toEqual([
      'REVIEW_REQUIRED',
      'SCOPE_NOT_FOUND',
    ]);
  });

  test('condition scope', () => {
    const conditional = [ol(li('If replication lag > 30 s:', ol(li('Drain the payment queue.'))))];
    expect(outcome(conditional, { ...drain, scope: { condition: 'if replication lag > 30 s' } })).toEqual([
      'PASS',
      'MATCHED',
    ]);
  });
});

describe('page-level conditions', () => {
  test('an empty page fails every assertion, absent ones included', () => {
    const evaluation = run([], drain, noPrimary);
    expect(evaluation.assertions.map((a) => [a.outcome, a.reason])).toEqual([
      ['FAIL', 'NO_CONTENT'],
      ['FAIL', 'NO_CONTENT'],
    ]);
  });

  test('included content makes a missing step a review, not a failure', () => {
    const r = result([include(), p('Check the dashboard.')], drain);
    expect([r.outcome, r.reason, r.detail]).toEqual([
      'REVIEW_REQUIRED',
      'NOT_FOUND',
      'the page includes content that was not evaluated',
    ]);
  });

  test('evidence is capped and snippets stay short', () => {
    const long = `Drain the payment queue. ${'Wait for the consumer lag graph to settle. '.repeat(20)}`;
    const r = result(
      [
        p('Drain the payment queue.'),
        p('Drain the payment queue!'),
        p('Drain the payment queue?'),
        p(long),
        expand('More', p('Drain the payment queue')),
      ],
      drain,
    );
    expect(r.matchCount).toBe(5);
    expect(r.matched).toHaveLength(3);
    const evaluation = run([p(long)], drain);
    const snippet = evaluation.assertions[0]?.matched[0]?.snippet ?? '';
    expect(snippet.length).toBeLessThanOrEqual(MAX_SNIPPET_CHARS);
    expect(snippet.startsWith('Drain the payment queue')).toBe(true);
  });
});

describe('outcome and explanation', () => {
  test('any FAIL fails the test, otherwise any REVIEW', () => {
    expect(run([p('Optionally, drain the payment queue.')], drain, restart).outcome).toBe('FAIL');
    expect(run([p('Optionally, drain the payment queue.')], drain).outcome).toBe('REVIEW_REQUIRED');
  });

  test('explains failures and reviews from reason codes', () => {
    const evaluation = run([p('Optionally, drain the payment queue.')], drain, restart);
    expect(evaluation.explanation).toBe(
      '1 of 2 checks failed and 1 needs review. restart: not found on the page. drain: appears only as an optional step.',
    );
  });

  test('is deterministic', () => {
    const page = normalise(doc(...RUNBOOK));
    const revision = test1(...FULL);
    const first = JSON.stringify(evaluateTest(page, revision));
    for (let i = 0; i < 100; i += 1) expect(JSON.stringify(evaluateTest(page, revision))).toBe(first);
  });

  test('evaluates a suite in order', () => {
    const page = normalise(doc(...RUNBOOK));
    const results = evaluateSuite(page, [test1(drain), { ...test1(restart), testId: 'tc-2' }]);
    expect(results.map((r) => [r.testId, r.outcome])).toEqual([
      ['tc-1', 'PASS'],
      ['tc-2', 'PASS'],
    ]);
  });
});
