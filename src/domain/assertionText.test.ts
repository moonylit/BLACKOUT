import { describe, expect, test } from 'vitest';
import { describeAssertion } from './assertionText';
import { AssertionListSchema } from './schemas';

describe('describeAssertion', () => {
  test('renders every kind with its exact values', () => {
    const assertions = AssertionListSchema.parse([
      { id: 'drain', kind: 'action', phrase: 'drain the payment queue', aliases: ['empty the queue'] },
      { id: 'restart', kind: 'command', command: 'kubectl rollout restart deploy/payments' },
      { id: 'mode', kind: 'configKey', key: 'payments.mode', value: 'safe' },
      {
        id: 'refund',
        kind: 'threshold',
        subject: 'refund approval',
        comparator: '>=',
        value: 10000,
        unit: 'INR',
      },
      { id: 'no-delete', kind: 'absent', match: { kind: 'action', phrase: 'delete the queue' } },
      { id: 'order', kind: 'order', before: 'drain', after: 'restart' },
    ]);
    const text = assertions.map(describeAssertion);
    expect(text[0]).toBe(
      'drain: the page instructs the action "drain the payment queue" (or "empty the queue")',
    );
    expect(text[1]).toContain('the command "kubectl rollout restart deploy/payments"');
    expect(text[2]).toBe('mode: the page sets "payments.mode" to "safe"');
    expect(text[3]).toBe('refund: "refund approval" >= 10000 INR');
    expect(text[4]).toBe('no-delete: the page does not instruct the action "delete the queue"');
    expect(text[5]).toBe('order: drain comes before restart');
  });
});
