import { describe, expect, test } from 'vitest';
import type { PageState, ResultView, TestView } from '../../../../src/domain/records';
import {
  BYLINE_FAILING_SHOWN,
  awaitingResult,
  breakSummary,
  draftsToApprove,
  headline,
  overviewCounts,
  setupProblem,
  splitFailing,
} from './model';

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

const approvedTest: TestView = { testId: 'ta00001', title: 'Drain', status: 'APPROVED' } as TestView;
const draftTest = {
  testId: 'ta00002',
  title: 'Restart',
  status: 'DRAFT',
  draft: { procedure: 'Restart.', assertions: [], createdAt: '2026-12-20T10:00:00.000Z', sourceCount: 0 },
} as unknown as TestView;

function pageState(overrides: Partial<PageState> = {}): PageState {
  const base: PageState = {
    pageId: '2002',
    canEdit: true,
    runbook: { status: 'ACTIVE', title: 'Payments', health: { pass: 0, fail: 0, review: 0, total: 0 } },
    tests: [approvedTest],
    evaluatorVersion: '1',
  };
  return { ...base, ...overrides };
}

const run = (current: boolean) =>
  ({
    pageVersion: 3,
    current,
    results: [],
    summary: { pass: 1, fail: 0, review: 0, total: 1 },
  }) as unknown as NonNullable<PageState['latestRun']>;

describe('awaitingResult', () => {
  test('is true when approved tests have no result for the version being viewed', () => {
    expect(awaitingResult(pageState())).toBe(true);
    expect(awaitingResult(pageState({ latestRun: run(false) }))).toBe(true);
  });

  test('is false once the viewed version is checked, or when nothing can run', () => {
    expect(awaitingResult(pageState({ latestRun: run(true) }))).toBe(false);
    expect(awaitingResult(pageState({ tests: [draftTest] }))).toBe(false);
    const unreadable = pageState({
      runbook: {
        status: 'INACCESSIBLE',
        title: 'Payments',
        health: { pass: 0, fail: 0, review: 0, total: 1 },
      },
    });
    expect(awaitingResult(unreadable)).toBe(false);
  });
});

describe('setupProblem', () => {
  test('gives the space permission steps when the app cannot read the page', () => {
    for (const status of ['INACCESSIBLE', 'ORPHANED'] as const) {
      const state = pageState({
        runbook: { status, title: 'P', health: { pass: 0, fail: 0, review: 0, total: 1 } },
      });
      expect(setupProblem(state)?.steps.join(' ')).toContain('Viewer role');
      expect(headline(state)).toBe('BLACKOUT cannot read this page, so its tests do not run.');
    }
  });

  test('explains live docs, and says nothing when the page is readable', () => {
    const live = pageState({
      runbook: {
        status: 'UNSUPPORTED_LIVE_DOC',
        title: 'P',
        health: { pass: 0, fail: 0, review: 0, total: 1 },
      },
    });
    expect(setupProblem(live)?.title).toContain('live doc');
    expect(setupProblem(pageState())).toBeUndefined();
  });
});

describe('draftsToApprove', () => {
  test('lists drafts only to people who can edit the page', () => {
    expect(draftsToApprove(pageState({ tests: [approvedTest, draftTest] }))).toEqual([draftTest]);
    expect(draftsToApprove(pageState({ tests: [draftTest], canEdit: false }))).toEqual([]);
  });
});
