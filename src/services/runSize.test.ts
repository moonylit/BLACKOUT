import { describe, expect, test } from 'vitest';
import type { TestRun } from '../domain/records';
import {
  MAX_ASSERTIONS_PER_TEST,
  MAX_REFS_PER_ASSERTION,
  MAX_SNIPPET_CHARS,
  type TestResult,
} from '../domain/schemas';
import { boundRun, EVIDENCE_TRIMMED, MAX_RUN_BYTES } from './runSize';

// The largest run the schemas allow still fits the entity size limit after trimming (M5).

const ref = {
  blockId: 'b'.repeat(16),
  section: 's'.repeat(MAX_SNIPPET_CHARS),
  snippet: 'x'.repeat(MAX_SNIPPET_CHARS),
};

function worstResult(i: number): TestResult {
  return {
    testId: `t${String(i).padStart(40, '0')}`,
    revision: 999_999,
    outcome: 'REVIEW_REQUIRED',
    transition: 'NEEDS_REVIEW',
    method: 'DETERMINISTIC',
    assertions: Array.from({ length: MAX_ASSERTIONS_PER_TEST }, (_, a) => ({
      id: `assertion-${String(a).padStart(6, '0')}`,
      outcome: 'REVIEW_REQUIRED' as const,
      reason: 'CONDITION_UNCERTAIN' as const,
      detail: 'd'.repeat(200),
      matched: Array.from({ length: MAX_REFS_PER_ASSERTION }, () => ref),
      negated: Array.from({ length: MAX_REFS_PER_ASSERTION }, () => ref),
      matchCount: 999,
    })),
    explanation: 'e'.repeat(4000),
    lastPassingVersion: 999_999,
    attribution: { status: 'UNVERIFIED', afterVersion: 999_998, byVersion: 999_999 },
  };
}

const run = (results: TestResult[]): TestRun => ({
  runKey: 'k',
  pageId: '1',
  epoch: 0,
  pageVersion: 1,
  suiteRevision: 'r',
  suiteSeq: 1,
  evaluatorVersion: '2.0.0',
  runOrder: 'o',
  trigger: 'EVENT',
  startedAt: 's',
  finishedAt: 'f',
  contentHash: 'h',
  warnings: Array.from({ length: 10 }, (_, i) => `W${String(i)}`),
  results,
  summary: { pass: 0, fail: 0, review: results.length, total: results.length, regressions: 0, fixed: 0 },
});

const bytes = (value: unknown): number => Buffer.byteLength(JSON.stringify(value));

describe('boundRun', () => {
  test('leaves runs that fit untouched', () => {
    const small = run([worstResult(1)]);
    expect(boundRun(small)).toBe(small);
  });

  test('fits the largest possible run, keeping every outcome and transition', () => {
    const huge = run(Array.from({ length: 100 }, (_, i) => worstResult(i)));
    expect(bytes(huge)).toBeGreaterThan(2_000_000);
    const bounded = boundRun(huge);
    expect(bytes(bounded)).toBeLessThanOrEqual(MAX_RUN_BYTES);
    expect(bounded.warnings).toHaveLength(10);
    expect(bounded.warnings).toContain(EVIDENCE_TRIMMED);
    expect(bounded.results.map((r) => [r.testId, r.outcome, r.transition])).toEqual(
      huge.results.map((r) => [r.testId, r.outcome, r.transition]),
    );
    expect(bounded.summary).toEqual(huge.summary);
  });
});
