import { describe, expect, test } from 'vitest';
import { pageReport } from '../../preview/fixtures';
import { matchLabel, resultStatus, versionStatus } from './status';
import { timelineOf } from './timeline';

const timeline = (fixture: Parameters<typeof pageReport>[0]) => {
  const { state, history } = pageReport(fixture);
  return timelineOf(history.versions, state.latestRun);
};

describe('status', () => {
  test('a failure that passed before is a regression, one that never passed is a gap', () => {
    expect(resultStatus({ outcome: 'FAIL', lastPassingVersion: 8 })).toBe('fail');
    expect(resultStatus({ outcome: 'FAIL' })).toBe('gap');
    expect(resultStatus({ outcome: 'REVIEW_REQUIRED' })).toBe('review');
    expect(resultStatus({ outcome: 'PASS', lastPassingVersion: 9 })).toBe('pass');
  });

  test('a version failing only on gaps is a gap, not a failure', () => {
    const summary = { pass: 6, fail: 1, review: 0, total: 7, regressions: 0, fixed: 0 };
    expect(versionStatus({ summary, gaps: 1 })).toBe('gap');
    expect(versionStatus({ summary, gaps: 0 })).toBe('fail');
  });

  test('match labels stay within the deterministic reason codes', () => {
    expect(matchLabel('MATCHED')).toBe('Matched');
    expect(matchLabel('NOT_FOUND')).toBe('Not found');
    expect(matchLabel('WORDING_DIFFERS')).toBe('Wording differs');
  });
});

describe('timelineOf', () => {
  test('a regression ends on a red node with no invented remediation', () => {
    const nodes = timeline('regression');
    expect(nodes.at(-1)).toMatchObject({ kind: 'version', status: 'fail', label: 'v9' });
    expect(nodes.some((n) => n.kind === 'remediation')).toBe(false);
  });

  test('an open remediation follows the regression, with recovery still pending', () => {
    const kinds = timeline('remediation').slice(-3);
    expect(kinds.map((n) => [n.kind, n.label])).toEqual([
      ['version', 'v9'],
      ['remediation', 'BLK-42'],
      ['pending', 'Recovery'],
    ]);
  });

  test('recovery closes the story on the version that passed again', () => {
    const nodes = timeline('recovered').slice(-3);
    expect(nodes.map((n) => [n.kind, n.status, n.label])).toEqual([
      ['version', 'fail', 'v9'],
      ['remediation', 'remediation', 'BLK-42'],
      ['version', 'pass', 'v10'],
    ]);
  });

  test('a ticket stays with the episode it was created for', () => {
    const nodes = timeline('episodes');
    expect(nodes.map((n) => n.label)).toEqual([
      'v2',
      'v3',
      'v4',
      'v5',
      'v6',
      'BLK-7',
      'v7',
      'v8',
      'v9',
      'v10',
      'v11',
    ]);
    expect(nodes.filter((n) => n.phase !== 'passing').map((n) => [n.label, n.phase])).toEqual([
      ['v6', 'regressed'],
      ['BLK-7', 'remediation'],
      ['v7', 'recovered'],
      ['v9', 'regressed'],
      ['v10', 'failing'],
      ['v11', 'recovered'],
    ]);
  });

  test('a ticket is left out when its episode cannot be placed', () => {
    const { state, history } = pageReport('episodes');
    const later = history.versions.filter((v) => v.pageVersion > 6);
    expect(timelineOf(later, state.latestRun).some((n) => n.kind === 'remediation')).toBe(false);

    const run = state.latestRun;
    if (!run) throw new Error('no run');
    const unplaced = run.results.map((r) =>
      r.remediation ? { ...r, remediation: { status: 'UNCONFIRMED' as const } } : r,
    );
    const nodes = timelineOf(history.versions, { ...run, results: unplaced });
    expect(nodes.some((n) => n.kind === 'remediation')).toBe(false);
  });

  test('results not current for the viewed version end on a pending node', () => {
    expect(timeline('pending').at(-1)).toMatchObject({ kind: 'pending', caption: 'Results pending' });
  });

  test('a runbook without history has no timeline', () => {
    expect(timeline('notsetup')).toEqual([]);
  });
});
