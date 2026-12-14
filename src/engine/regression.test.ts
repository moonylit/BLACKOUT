import { describe, expect, test } from 'vitest';
import type { Outcome } from '../domain/schemas';
import {
  attribute,
  attributionRange,
  classify,
  planAttribution,
  toTestResult,
  type PreviousResult,
} from './regression';
import type { TestEvaluation } from './evaluate';

const previous = (outcome: Outcome, extra: Partial<PreviousResult> = {}): PreviousResult => ({
  testId: 'tc-1',
  revision: 1,
  outcome,
  ...(outcome === 'PASS' ? { lastPassingVersion: 4 } : {}),
  ...extra,
});
const current = (outcome: Outcome, revision = 1) => ({ testId: 'tc-1', revision, outcome });

describe('classify', () => {
  test.each<[Outcome | null, Outcome, string]>([
    [null, 'PASS', 'NEW'],
    [null, 'FAIL', 'NEW'],
    [null, 'REVIEW_REQUIRED', 'NEW'],
    ['PASS', 'PASS', 'STILL_PASSING'],
    ['PASS', 'FAIL', 'REGRESSED'],
    ['PASS', 'REVIEW_REQUIRED', 'REGRESSED'],
    ['FAIL', 'PASS', 'FIXED'],
    ['FAIL', 'FAIL', 'STILL_FAILING'],
    ['FAIL', 'REVIEW_REQUIRED', 'NEEDS_REVIEW'],
    ['REVIEW_REQUIRED', 'PASS', 'FIXED'],
    ['REVIEW_REQUIRED', 'FAIL', 'STILL_FAILING'],
    ['REVIEW_REQUIRED', 'REVIEW_REQUIRED', 'NEEDS_REVIEW'],
  ])('%s → %s is %s', (before, after, transition) => {
    expect(classify(current(after), before ? previous(before) : undefined, 5).transition).toBe(transition);
  });

  test('a pass records the current page version as the last passing one', () => {
    expect(classify(current('PASS'), previous('PASS'), 5).lastPassingVersion).toBe(5);
    expect(classify(current('PASS'), undefined, 5).lastPassingVersion).toBe(5);
  });

  test('the last passing version is carried through fail and review', () => {
    const failed = classify(current('FAIL'), previous('PASS'), 5);
    expect(failed.lastPassingVersion).toBe(4);
    const review = classify(current('REVIEW_REQUIRED'), previous('FAIL', { lastPassingVersion: 4 }), 6);
    expect(review.lastPassingVersion).toBe(4);
    expect(classify(current('FAIL'), undefined, 5).lastPassingVersion).toBeUndefined();
  });

  test('a new test revision is NEW but keeps the regression episode', () => {
    const result = classify(current('FAIL', 2), previous('FAIL', { lastPassingVersion: 3 }), 7);
    expect(result).toEqual({ transition: 'NEW', lastPassingVersion: 3 });
    expect(classify(current('PASS', 2), previous('FAIL'), 7)).toEqual({
      transition: 'NEW',
      lastPassingVersion: 7,
    });
  });

  test('results for another test are ignored', () => {
    expect(classify(current('FAIL'), { ...previous('PASS'), testId: 'tc-2' }, 5).transition).toBe('NEW');
  });
});

describe('attribution', () => {
  test('range covers every version after the last pass up to the current one', () => {
    expect(attributionRange(4, 7)).toEqual([5, 6, 7]);
    expect(attributionRange(7, 7)).toEqual([]);
  });

  const anchor = { version: 4, authorId: 'z', outcome: 'PASS' } as const;
  const unverified = { status: 'UNVERIFIED', afterVersion: 4, byVersion: 7 };

  test('verified when every version was read: first failing version after the last pass', () => {
    expect(
      attribute(4, 7, [
        anchor,
        { version: 5, authorId: 'a', outcome: 'PASS' },
        { version: 6, authorId: 'b', outcome: 'FAIL' },
        { version: 7, authorId: 'c', outcome: 'FAIL' },
      ]),
    ).toEqual({ status: 'VERIFIED', version: 6, authorId: 'b' });
  });

  test('a later pass moves the episode start', () => {
    expect(
      attribute(4, 7, [
        { version: 7, authorId: 'c', outcome: 'REVIEW_REQUIRED' },
        { version: 5, authorId: 'a', outcome: 'FAIL' },
        anchor,
        { version: 6, authorId: 'b', outcome: 'PASS' },
      ]),
    ).toEqual({ status: 'VERIFIED', version: 7, authorId: 'c' });
  });

  test('unverified, naming no editor, when any version could not be read', () => {
    expect(
      attribute(4, 7, [
        anchor,
        { version: 5, authorId: 'a', outcome: 'FAIL' },
        { version: 6, outcome: null },
        { version: 7, authorId: 'c', outcome: 'FAIL' },
      ]),
    ).toEqual(unverified);
    expect(attribute(4, 7, [anchor, { version: 5, authorId: 'a', outcome: 'FAIL' }])).toEqual(unverified);
    expect(attribute(4, 7, [{ version: 5, authorId: 'a', outcome: 'FAIL' }])).toEqual(unverified);
    expect(attribute(4, 5, [anchor, { version: 5, outcome: 'FAIL' }])).toEqual({
      status: 'UNVERIFIED',
      afterVersion: 4,
      byVersion: 5,
    });
  });

  test('unverified when no version in the range fails', () => {
    expect(attribute(4, 5, [anchor, { version: 5, authorId: 'a', outcome: 'PASS' }])).toEqual({
      status: 'UNVERIFIED',
      afterVersion: 4,
      byVersion: 5,
    });
  });

  test('nothing is attributed when the last passing version no longer passes', () => {
    expect(
      attribute(4, 5, [
        { version: 4, authorId: 'z', outcome: 'FAIL' },
        { version: 5, authorId: 'a', outcome: 'FAIL' },
      ]),
    ).toBeUndefined();
  });
});

describe('planAttribution', () => {
  const attribution = { status: 'VERIFIED', version: 5, authorId: 'a' } as const;

  test('probes a regression of the same revision after an edit', () => {
    expect(planAttribution(current('FAIL'), previous('PASS'), 4, 6)).toEqual({
      kind: 'probe',
      anchorVersion: 4,
      currentVersion: 6,
    });
  });

  test('a new test revision is never attributed to an edit', () => {
    expect(planAttribution(current('FAIL', 2), previous('PASS'), 4, 6)).toEqual({ kind: 'none' });
    expect(planAttribution(current('FAIL', 2), previous('FAIL', { attribution }), 4, 6)).toEqual({
      kind: 'none',
    });
  });

  test('a run at the same page version (suite or evaluator change) is not an edit', () => {
    expect(planAttribution(current('FAIL'), previous('PASS'), 6, 6)).toEqual({ kind: 'none' });
    expect(planAttribution(current('FAIL'), previous('PASS'), undefined, 6)).toEqual({ kind: 'none' });
  });

  test('still failing keeps the episode attribution', () => {
    expect(planAttribution(current('FAIL'), previous('FAIL', { attribution }), 5, 6)).toEqual({
      kind: 'carry',
      attribution,
    });
    expect(planAttribution(current('FAIL'), previous('FAIL'), 5, 6)).toEqual({ kind: 'none' });
  });

  test('no plan without a previous result, or for passes and reviews after failures', () => {
    expect(planAttribution(current('FAIL'), undefined, undefined, 6)).toEqual({ kind: 'none' });
    expect(planAttribution(current('PASS'), previous('FAIL', { attribution }), 5, 6)).toEqual({
      kind: 'none',
    });
    expect(planAttribution(current('REVIEW_REQUIRED'), previous('FAIL', { attribution }), 5, 6)).toEqual({
      kind: 'none',
    });
  });
});

describe('toTestResult', () => {
  const evaluation: TestEvaluation = {
    testId: 'tc-1',
    revision: 1,
    outcome: 'FAIL',
    method: 'DETERMINISTIC',
    assertions: [{ id: 'a', outcome: 'FAIL', reason: 'NOT_FOUND', matched: [], negated: [], matchCount: 0 }],
    explanation: '1 of 1 checks failed.',
  };

  test('combines evaluation, transition and attribution into a valid result', () => {
    const attribution = { status: 'VERIFIED', version: 5, authorId: 'a' } as const;
    expect(toTestResult(evaluation, previous('PASS'), 5, attribution)).toMatchObject({
      outcome: 'FAIL',
      transition: 'REGRESSED',
      lastPassingVersion: 4,
      attribution,
    });
  });

  test('omits attribution unless the result regressed or is still failing', () => {
    const attribution = { status: 'VERIFIED', version: 5, authorId: 'a' } as const;
    expect(toTestResult(evaluation, undefined, 5, attribution).attribution).toBeUndefined();
    expect(toTestResult(evaluation, previous('PASS'), 5).attribution).toBeUndefined();
  });
});
