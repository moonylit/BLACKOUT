import { describe, expect, test } from 'vitest';
import type { ResultView } from '../../../../src/domain/records';
import { BYLINE_FAILING_SHOWN, splitFailing } from './model';

const failing = (id: string) => ({ testId: id, outcome: 'FAIL', lastPassingVersion: 1 }) as ResultView;

describe('splitFailing', () => {
  test('keeps the first regressions in view and every other one reachable', () => {
    const all = ['a', 'b', 'c'].map(failing);
    const { shown, more } = splitFailing(all);
    expect(shown).toHaveLength(BYLINE_FAILING_SHOWN);
    expect([...shown, ...more].map((r) => r.testId)).toEqual(['a', 'b', 'c']);
    expect(more.map((r) => r.testId)).toEqual(['c']);
  });

  test('has nothing behind the disclosure when few results fail', () => {
    expect(splitFailing([failing('a')]).more).toEqual([]);
  });
});
