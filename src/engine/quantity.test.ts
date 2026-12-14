import { describe, expect, test } from 'vitest';
import { comparatorAt, parseQuantities } from './quantity';

const values = (text: string) => parseQuantities(text).map((q) => [q.value, q.unit]);

describe('parseQuantities', () => {
  test('reads rupee amounts in every supported format', () => {
    for (const text of ['₹10,000', '10000 inr', '₹10k', 'rs. 10,000', '10 thousand rupees', '₹0.1 lakh']) {
      expect(values(text)).toEqual([[10000, 'INR']]);
    }
    expect(values('₹1,00,000')).toEqual([[100000, 'INR']]);
    expect(values('₹2 crore')).toEqual([[20000000, 'INR']]);
  });

  test('reads other currencies, durations and percentages', () => {
    expect(values('$1.5m')).toEqual([[1500000, 'USD']]);
    expect(values('€250')).toEqual([[250, 'EUR']]);
    expect(values('30 s')).toEqual([[30, 'second']]);
    expect(values('2 minutes')).toEqual([[120, 'second']]);
    expect(values('500ms')).toEqual([[0.5, 'second']]);
    expect(values('15%')).toEqual([[15, 'percent']]);
    expect(values('10 thousand')).toEqual([[10000, null]]);
  });

  test('ignores digits inside identifiers', () => {
    expect(values('deploy/payments-v2 and pg14')).toEqual([]);
  });
});

describe('comparatorAt', () => {
  const comparator = (text: string) => {
    const [q] = parseQuantities(text);
    if (!q) throw new Error('no quantity');
    return comparatorAt(text, q);
  };

  test('detects comparators written as symbols and words', () => {
    expect(comparator('approval ≥ ₹10,000')).toBe('>=');
    expect(comparator('approval at least ₹10,000')).toBe('>=');
    expect(comparator('approval for ₹10,000 and above')).toBe('>=');
    expect(comparator('approval above ₹10,000')).toBe('>');
    expect(comparator('approval for more than ₹10,000')).toBe('>');
    expect(comparator('no more than 3 retries')).toBe('<=');
    expect(comparator('lag under 30 s')).toBe('<');
    expect(comparator('limit = 3')).toBe('=');
  });

  test('returns null when no comparator is stated', () => {
    expect(comparator('refund approval needs ₹10,000')).toBeNull();
  });
});

describe('comparator phrases', () => {
  const comparator = (text: string) => {
    const [q] = parseQuantities(text);
    if (!q) throw new Error('no quantity');
    return comparatorAt(text, q);
  };

  test('reads negated and inclusive phrases as the inclusive comparator', () => {
    expect(comparator('does not exceed ₹10,000')).toBe('<=');
    expect(comparator('is not over ₹10,000')).toBe('<=');
    expect(comparator('less than or equal to ₹10,000')).toBe('<=');
    expect(comparator('greater than or equal to ₹10,000')).toBe('>=');
    expect(comparator('no fewer than 3 pods')).toBe('>=');
  });

  test('flips a comparison written with the number first', () => {
    expect(comparator('when ₹10,000 < the amount')).toBe('>');
    expect(comparator('when ₹10,000 <= the amount')).toBe('>=');
  });

  test('a negation the phrase does not include leaves the comparison unresolved', () => {
    expect(comparator('must not be more than ₹10,000')).toBe('UNRESOLVED');
  });
});
