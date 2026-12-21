import { describe, expect, test } from 'vitest';
import type { ResultView } from '../../../../src/domain/records';
import { BYLINE_FAILING_SHOWN, breakSummary, overviewCounts, splitFailing } from './model';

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

describe('breakSummary', () => {
  const versions = [
    { pageVersion: 4, finishedAt: '2026-12-20T10:00:00.000Z' },
    { pageVersion: 5, finishedAt: '2026-12-20T11:00:00.000Z' },
  ];

  test('names the verified version and when its run found it, never the editor', () => {
    const summary = breakSummary(
      { outcome: 'FAIL', lastPassingVersion: 4, attribution: { status: 'VERIFIED', version: 5 } },
      versions,
    );
    expect(summary).toEqual({ label: 'Broke in v5', detectedAt: '2026-12-20T11:00:00.000Z' });
  });

  test('gives the range when not every version in between was evaluated', () => {
    expect(
      breakSummary(
        {
          outcome: 'FAIL',
          lastPassingVersion: 2,
          attribution: { status: 'UNVERIFIED', afterVersion: 2, byVersion: 5 },
        },
        versions,
      ),
    ).toEqual({ label: 'Broke between v2 and v5', detectedAt: '2026-12-20T11:00:00.000Z' });
  });

  test('leaves the time out when the history no longer holds the version', () => {
    expect(breakSummary({ outcome: 'FAIL', lastPassingVersion: 1 }, versions)).toEqual({
      label: 'Broke after v1',
    });
  });

  test('has no badge for a gap or a result that needs review', () => {
    expect(breakSummary({ outcome: 'FAIL' }, versions)).toBeUndefined();
    expect(breakSummary({ outcome: 'REVIEW_REQUIRED', lastPassingVersion: 1 }, versions)).toBeUndefined();
  });
});

describe('overviewCounts', () => {
  test('counts runbooks by status', () => {
    expect(
      overviewCounts(['pass', 'pass', 'fail', 'remediation', 'gap', 'review', 'pending', 'none']),
    ).toEqual({
      passing: 2,
      failing: 2,
      attention: 2,
      noResults: 2,
    });
  });
});
