import { describe, expect, test } from 'vitest';
import { RunJobSchema, rejectionPaths, toPageJob } from './pageEvent';

const event = (overrides: Record<string, unknown> = {}, content: Record<string, unknown> = {}) => ({
  eventType: 'avi:confluence:updated:page',
  selfGenerated: false,
  updateTrigger: 'edit_page',
  content: { id: '3866633', type: 'page', status: 'current', version: { number: 4 }, ...content },
  ...overrides,
});

describe('toPageJob', () => {
  test('maps an updated page to a job keyed by page id', () => {
    expect(toPageJob(event())).toEqual({ pageId: '3866633', pageVersion: 4, live: false });
  });

  test('accepts live-doc snapshot and publish events and marks live docs', () => {
    for (const eventType of ['avi:confluence:snapshotted:page', 'avi:confluence:published:page']) {
      expect(toPageJob(event({ eventType }, { subType: 'live' }))).toEqual({
        pageId: '3866633',
        pageVersion: 4,
        live: true,
      });
    }
  });

  test('ignores blog posts, non-current content and other event types', () => {
    expect(toPageJob(event({}, { type: 'blogpost' }))).toBeNull();
    expect(toPageJob(event({}, { status: 'draft' }))).toBeNull();
    expect(toPageJob(event({ eventType: 'avi:confluence:viewed:page' }))).toBeNull();
  });

  test('ignores malformed payloads instead of throwing', () => {
    expect(toPageJob(undefined)).toBeNull();
    expect(toPageJob(event({}, { id: 'abc' }))).toBeNull();
    expect(toPageJob(event({}, { version: { number: 0 } }))).toBeNull();
    expect(toPageJob({ eventType: 'avi:confluence:updated:page' })).toBeNull();
  });

  test('does not copy titles, authors or other content into the job', () => {
    const job = toPageJob(event({}, { title: 'Secret runbook', history: { createdBy: { accountId: 'x' } } }));
    expect(Object.keys(job ?? {}).sort()).toEqual(['live', 'pageId', 'pageVersion']);
  });
});

describe('rejectionPaths', () => {
  test('accepts a null subType on classic pages', () => {
    expect(toPageJob(event({}, { subType: null }))).toEqual({
      pageId: '3866633',
      pageVersion: 4,
      live: false,
    });
  });

  test('names the failing fields without their values', () => {
    expect(rejectionPaths(event({}, { id: 'secret-value' }))).toEqual(['content.id']);
    expect(rejectionPaths(event())).toEqual([]);
  });
});

describe('RunJobSchema', () => {
  test('defaults older page-event messages to EVENT and accepts suite changes', () => {
    expect(RunJobSchema.parse({ pageId: '1', pageVersion: 2, live: false })).toEqual({
      pageId: '1',
      pageVersion: 2,
      live: false,
      trigger: 'EVENT',
    });
    expect(RunJobSchema.parse({ pageId: '1', trigger: 'TEST_CHANGE' })).toEqual({
      pageId: '1',
      trigger: 'TEST_CHANGE',
    });
    expect(RunJobSchema.safeParse({ pageId: '1', trigger: 'RUN_NOW' }).success).toBe(false);
  });
});
