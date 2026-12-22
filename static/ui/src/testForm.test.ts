import { describe, expect, test } from 'vitest';
import { AssertionListSchema } from '../../../src/domain/schemas';
import {
  newRow,
  parseNumber,
  removeRow,
  rowFromProposal,
  rowsFromAssertions,
  toAssertions,
  type Row,
} from './testForm';

const row = (sequence: number, patch: Partial<Row>): Row => ({ ...newRow(sequence), ...patch });

describe('test editor model', () => {
  test('proposed checks from an incident become editable rows that build the same checks', () => {
    const rows = [
      rowFromProposal(
        {
          id: 'p1',
          kind: 'command',
          command: 'helm rollback payments 41',
          allowExtraArgs: false,
          allowProse: false,
        },
        1,
      ),
      rowFromProposal(
        { id: 'p1', kind: 'action', phrase: 'drain the payment queue', aliases: ['flush the queue'] },
        2,
      ),
      rowFromProposal(
        { id: 'p1', kind: 'absent', match: { kind: 'action', phrase: 'restart the primary', aliases: [] } },
        3,
      ),
    ];
    const built = toAssertions(rows);
    expect(built.ok && built.assertions).toEqual([
      { id: 'a1', kind: 'command', command: 'helm rollback payments 41' },
      { id: 'a2', kind: 'action', phrase: 'drain the payment queue', aliases: ['flush the queue'] },
      { id: 'a3', kind: 'absent', match: { kind: 'action', phrase: 'restart the primary' } },
    ]);
    expect(built.ok && AssertionListSchema.safeParse(built.assertions).success).toBe(true);
  });

  test('order checks keep their targets when an earlier row is removed', () => {
    const rows = [
      row(1, { kind: 'action', text: 'note the incident' }),
      row(2, { kind: 'action', text: 'drain the payment queue' }),
      row(3, { kind: 'command', text: 'kubectl rollout restart deploy/payments' }),
      row(4, { kind: 'order', before: 'a2', after: 'a3' }),
    ];
    const built = toAssertions(removeRow(rows, 'a1'));
    expect(built.ok && built.assertions.at(-1)).toEqual({
      id: 'a4',
      kind: 'order',
      before: 'a2',
      after: 'a3',
    });
    expect(built.ok && AssertionListSchema.safeParse(built.assertions).success).toBe(true);
  });

  test('removing a referenced row clears the reference instead of retargeting it', () => {
    const rows = [
      row(1, { kind: 'action', text: 'drain the payment queue' }),
      row(2, { kind: 'action', text: 'restart payments' }),
      row(3, { kind: 'action', text: 'verify payments' }),
      row(4, { kind: 'order', before: 'a1', after: 'a2' }),
    ];
    const after = removeRow(rows, 'a2');
    expect(after.at(-1)).toMatchObject({ before: 'a1', after: '' });
    expect(toAssertions(after)).toEqual({
      ok: false,
      error: 'Check a4: choose two different steps to order.',
    });
  });

  test('a threshold needs a numeric value; empty is not zero', () => {
    const threshold = row(1, { kind: 'threshold', text: 'refund approval', extra: '' });
    expect(toAssertions([threshold])).toEqual({
      ok: false,
      error: 'Check a1: enter the threshold value as a number.',
    });
    expect(toAssertions([{ ...threshold, extra: '10,000' }])).toMatchObject({
      ok: true,
      assertions: [{ value: 10000 }],
    });
    expect(parseNumber('12abc')).toBeUndefined();
    expect(parseNumber('0')).toBe(0);
  });
});

describe('editing an approved test', () => {
  const approved = AssertionListSchema.parse([
    { id: 'drain', kind: 'action', phrase: 'drain the payment queue', aliases: ['flush the payment queue'] },
    { id: 'restart', kind: 'command', command: 'kubectl rollout restart deploy/payments' },
    { id: 'limit', kind: 'configKey', key: 'PAYMENT_RETRY_LIMIT', value: '3' },
    { id: 'refunds', kind: 'threshold', subject: 'refunds', comparator: '>=', value: 10000, unit: 'INR' },
    { id: 'no-db', kind: 'absent', match: { kind: 'action', phrase: 'restart the primary database' } },
    { id: 'first', kind: 'order', before: 'drain', after: 'restart' },
  ]);

  test('round-trips every check the editor can show, keeping IDs', () => {
    const rows = rowsFromAssertions(approved);
    expect(rows?.map((r) => r.id)).toEqual(['drain', 'restart', 'limit', 'refunds', 'no-db', 'first']);
    const built = toAssertions(rows ?? []);
    expect(built.ok && AssertionListSchema.parse(built.assertions)).toEqual(approved);
  });

  test('refuses checks the editor would drop', () => {
    const scoped = AssertionListSchema.parse([
      { id: 'a', kind: 'action', phrase: 'promote the replica', scope: { headings: ['Database failover'] } },
    ]);
    expect(rowsFromAssertions(scoped)).toBeUndefined();
    const loose = AssertionListSchema.parse([
      { id: 'c', kind: 'command', command: 'kubectl get pods', allowProse: true },
    ]);
    expect(rowsFromAssertions(loose)).toBeUndefined();
  });
});
