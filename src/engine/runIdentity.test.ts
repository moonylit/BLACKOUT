import { describe, expect, test } from 'vitest';
import { runKey, runOrder } from './runIdentity';

describe('runKey', () => {
  const key = (over: Partial<Parameters<typeof runKey>[0]> = {}) =>
    runKey({
      pageId: '1',
      epoch: 0,
      pageVersion: 1,
      suiteSeq: 1,
      suiteRevision: 'r',
      evaluatorVersion: '1.0.0',
      ...over,
    });

  test('joins page, epoch, version, suite sequence and revision, and evaluator version', () => {
    expect(
      key({
        pageId: '123',
        epoch: 2,
        pageVersion: 4,
        suiteSeq: 7,
        suiteRevision: 'abc',
        evaluatorVersion: '1.2.3',
      }),
    ).toBe('123:e2:4:7:abc:1.2.3');
  });

  test('differs when the same suite returns at a later sequence', () => {
    expect(key({ suiteSeq: 1 })).not.toBe(key({ suiteSeq: 3 }));
  });

  test('rejects non-numeric page ids and invalid versions', () => {
    expect(() => key({ pageId: '12a' })).toThrow();
    expect(() => key({ pageVersion: 0 })).toThrow();
    expect(() => key({ suiteRevision: '' })).toThrow();
    expect(() => key({ evaluatorVersion: '1.0' })).toThrow();
  });
});

describe('runOrder', () => {
  const order = (pageVersion: number, suiteSeq: number, evaluatorVersion: string, epoch = 0) =>
    runOrder({ epoch, pageVersion, suiteSeq, evaluatorVersion });

  test('is fixed width so string order matches numeric order', () => {
    expect(order(2, 1, '1.0.0').length).toBe(order(12345, 999, '10.20.300').length);
  });

  test('orders by page version, then suite sequence, then evaluator version', () => {
    const sorted = [
      order(10, 1, '1.0.0'),
      order(9, 5, '2.0.0'),
      order(9, 5, '1.10.0'),
      order(9, 5, '1.9.0'),
      order(9, 2, '3.0.0'),
    ].sort();
    expect(sorted).toEqual([
      order(9, 2, '3.0.0'),
      order(9, 5, '1.9.0'),
      order(9, 5, '1.10.0'),
      order(9, 5, '2.0.0'),
      order(10, 1, '1.0.0'),
    ]);
  });

  test('a later epoch sorts above everything earlier, including orders without an epoch', () => {
    const legacy = '0000000009:0000000005:00002.00000.00000';
    expect([order(1, 0, '1.0.0', 1), order(99, 9, '9.0.0', 0), legacy].sort()).toEqual([
      legacy,
      order(99, 9, '9.0.0', 0),
      order(1, 0, '1.0.0', 1),
    ]);
    expect(() => order(1, 1, '1.0.0', -1)).toThrow();
  });

  test('rejects values that would overflow the padding', () => {
    expect(() => order(2 ** 31, 1, '1.0.0')).toThrow();
    expect(() => order(1, -1, '1.0.0')).toThrow();
    expect(() => order(1, 1, '100000.0.0')).toThrow();
  });
});
