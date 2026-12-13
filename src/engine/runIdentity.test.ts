import { describe, expect, test } from 'vitest';
import { runKey, runOrder } from './runIdentity.js';

describe('runKey', () => {
  test('joins page, version, suite revision and evaluator version', () => {
    expect(runKey({ pageId: '123', pageVersion: 4, suiteRevision: 'abc', evaluatorVersion: '1.2.3' })).toBe(
      '123:4:abc:1.2.3',
    );
  });

  test('rejects non-numeric page ids and invalid versions', () => {
    expect(() =>
      runKey({ pageId: '12a', pageVersion: 1, suiteRevision: 'r', evaluatorVersion: '1.0.0' }),
    ).toThrow();
    expect(() =>
      runKey({ pageId: '1', pageVersion: 0, suiteRevision: 'r', evaluatorVersion: '1.0.0' }),
    ).toThrow();
    expect(() =>
      runKey({ pageId: '1', pageVersion: 1, suiteRevision: '', evaluatorVersion: '1.0.0' }),
    ).toThrow();
    expect(() =>
      runKey({ pageId: '1', pageVersion: 1, suiteRevision: 'r', evaluatorVersion: '1.0' }),
    ).toThrow();
  });
});

describe('runOrder', () => {
  const order = (pageVersion: number, suiteSeq: number, evaluatorVersion: string) =>
    runOrder({ pageVersion, suiteSeq, evaluatorVersion });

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

  test('rejects values that would overflow the padding', () => {
    expect(() => order(2 ** 31, 1, '1.0.0')).toThrow();
    expect(() => order(1, -1, '1.0.0')).toThrow();
    expect(() => order(1, 1, '100000.0.0')).toThrow();
  });
});
