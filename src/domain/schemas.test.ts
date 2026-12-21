import { describe, expect, test } from 'vitest';
import { AssertionSchema, AttributionSchema, TestResultSchema, TestRevisionSchema } from './schemas';

const revision = (assertions: unknown[]) => ({
  testId: 't-1',
  revision: 1,
  procedure: 'Drain the payment queue before restarting payments.',
  assertions,
  sources: [],
  origin: 'MANUAL',
  authoredBy: 'acc-1',
  publishedToPageAudience: false,
});

describe('AssertionSchema', () => {
  const valid = [
    { id: 'a1', kind: 'command', command: 'kubectl rollout restart deploy/payments' },
    { id: 'a2', kind: 'action', phrase: 'drain the payment queue', aliases: ['flush the payment queue'] },
    { id: 'a3', kind: 'configKey', key: 'PAYMENT_RETRY_LIMIT', value: '3' },
    { id: 'a4', kind: 'threshold', subject: 'refund approval', comparator: '>=', value: 10000, unit: 'INR' },
    { id: 'a5', kind: 'order', before: 'a2', after: 'a1' },
    {
      id: 'a6',
      kind: 'absent',
      match: { kind: 'action', phrase: 'restart the primary database', aliases: [] },
    },
    {
      id: 'a7',
      kind: 'action',
      phrase: 'promote the replica',
      aliases: [],
      scope: { condition: 'replication lag' },
    },
  ];

  test('round-trips every assertion kind', () => {
    for (const assertion of valid) {
      const parsed = AssertionSchema.parse(assertion);
      expect(AssertionSchema.parse(JSON.parse(JSON.stringify(parsed)))).toEqual(parsed);
    }
  });

  test('applies defaults for command options and aliases', () => {
    expect(AssertionSchema.parse({ id: 'a1', kind: 'command', command: 'x y' })).toMatchObject({
      allowExtraArgs: false,
      allowProse: false,
    });
    expect(AssertionSchema.parse({ id: 'a1', kind: 'action', phrase: 'drain queue' })).toMatchObject({
      aliases: [],
    });
  });

  test('rejects malformed assertions', () => {
    const invalid = [
      { id: 'a1', kind: 'command', command: '   ' },
      { id: 'A 1', kind: 'command', command: 'ls' },
      { id: 'a1', kind: 'action', phrase: 'the a an', aliases: [] },
      { id: 'a1', kind: 'threshold', subject: 'refund', comparator: '≈', value: 1, unit: 'INR' },
      { id: 'a1', kind: 'threshold', subject: 'refund', comparator: '>=', value: Number.NaN, unit: 'INR' },
      {
        id: 'a1',
        kind: 'action',
        phrase: 'drain',
        aliases: Array.from({ length: 11 }, (_, i) => `alias ${String(i)}`),
      },
      { id: 'a1', kind: 'unknown' },
    ];
    for (const assertion of invalid) expect(AssertionSchema.safeParse(assertion).success).toBe(false);
  });
});

describe('TestRevisionSchema', () => {
  test('accepts a valid revision', () => {
    expect(
      TestRevisionSchema.safeParse(
        revision([
          { id: 'a1', kind: 'action', phrase: 'drain the payment queue' },
          { id: 'a2', kind: 'command', command: 'kubectl rollout restart deploy/payments' },
          { id: 'a3', kind: 'order', before: 'a1', after: 'a2' },
        ]),
      ).success,
    ).toBe(true);
  });

  test('rejects duplicate ids, dangling or invalid order references and empty or oversized suites', () => {
    const action = { id: 'a1', kind: 'action', phrase: 'drain queue' };
    const cases = [
      [action, { ...action }],
      [action, { id: 'a2', kind: 'order', before: 'a1', after: 'zz' }],
      [action, { id: 'a2', kind: 'order', before: 'a1', after: 'a1' }],
      [
        action,
        { id: 'a2', kind: 'absent', match: { kind: 'command', command: 'rm -rf /' } },
        { id: 'a3', kind: 'order', before: 'a1', after: 'a2' },
      ],
      [],
      Array.from({ length: 11 }, (_, i) => ({ id: `a${String(i)}`, kind: 'action', phrase: 'drain queue' })),
    ];
    for (const assertions of cases)
      expect(TestRevisionSchema.safeParse(revision(assertions)).success).toBe(false);
  });
});

describe('result schemas', () => {
  test('caps stored evidence per assertion', () => {
    const ref = { blockId: 'b', section: 'Recovery', snippet: 'x' };
    const result = {
      testId: 't-1',
      revision: 1,
      outcome: 'PASS',
      transition: 'NEW',
      method: 'DETERMINISTIC',
      assertions: [
        {
          id: 'a1',
          outcome: 'PASS',
          reason: 'MATCHED',
          matched: [ref, ref, ref, ref],
          negated: [],
          matchCount: 4,
        },
      ],
      explanation: 'ok',
    };
    expect(TestResultSchema.safeParse(result).success).toBe(false);
    expect(
      TestResultSchema.safeParse({ ...result, assertions: [{ ...result.assertions[0], matched: [ref] }] })
        .success,
    ).toBe(true);
    expect(
      TestResultSchema.safeParse({
        ...result,
        assertions: [{ ...result.assertions[0], matched: [{ ...ref, snippet: 'x'.repeat(301) }] }],
      }).success,
    ).toBe(false);
  });

  test('attribution is either verified with an author or an unverified range without one', () => {
    expect(AttributionSchema.safeParse({ status: 'VERIFIED', version: 5, authorId: 'acc' }).success).toBe(
      true,
    );
    expect(AttributionSchema.safeParse({ status: 'UNVERIFIED', afterVersion: 4, byVersion: 7 }).success).toBe(
      true,
    );
    expect(
      AttributionSchema.safeParse({ status: 'UNVERIFIED', afterVersion: 4, byVersion: 7, authorId: 'acc' })
        .success,
    ).toBe(false);
    expect(AttributionSchema.safeParse({ status: 'VERIFIED', version: 5 }).success).toBe(false);
  });
});

describe('run triggers', () => {
  test('reads the retired DEMO trigger of early stored runs as a requested run', async () => {
    const { RunTriggerSchema } = await import('./records');
    expect(RunTriggerSchema.parse('DEMO')).toBe('RUN_NOW');
    expect(RunTriggerSchema.parse('EVENT')).toBe('EVENT');
    expect(RunTriggerSchema.safeParse('OTHER').success).toBe(false);
  });
});
