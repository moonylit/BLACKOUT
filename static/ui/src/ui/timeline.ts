import type { PageState, RemediationView, RunSummaryView } from '../../../../src/domain/records';
import { versionStatus, type Status } from './status';

// The version timeline of a runbook: one node per evaluated page version (at most the ten the
// history returns), a diamond where a remediation ticket was opened, and a dashed node for what
// has not happened yet. Built only from the history and the current results; nothing is inferred.

export type NodeKind = 'version' | 'remediation' | 'pending';

export interface TimelineNode {
  readonly key: string;
  readonly kind: NodeKind;
  readonly status: Status;
  /** Short label under the node: v9, BLK-42, Pending. */
  readonly label: string;
  /** What happened at this node, in words. */
  readonly caption: string;
  readonly version?: number;
}

function versionCaption(v: RunSummaryView): string {
  const s = v.summary;
  if (v.regressed.length > 0) return `Regression: ${String(v.regressed.length)} newly failing`;
  if (v.fixed.length > 0 && s.fail === 0) return `Recovered: ${String(s.pass)}/${String(s.total)} passing`;
  if (s.total === 0) return 'No approved tests';
  return `${String(s.pass)}/${String(s.total)} passing`;
}

const remediationOf = (latest: PageState['latestRun']): RemediationView | undefined =>
  latest?.results.find((r) => r.remediation !== undefined)?.remediation;

export function timelineOf(
  versions: readonly RunSummaryView[],
  latest: PageState['latestRun'],
): TimelineNode[] {
  const nodes: TimelineNode[] = [];
  const remediation = remediationOf(latest);
  const lastRegression = [...versions].reverse().find((v) => v.regressed.length > 0);
  for (const v of versions) {
    const recovered = v.fixed.length > 0 && v.summary.fail === 0;
    nodes.push({
      key: `v${String(v.pageVersion)}`,
      kind: 'version',
      status: recovered ? 'pass' : versionStatus(v),
      label: `v${String(v.pageVersion)}`,
      caption: versionCaption(v),
      version: v.pageVersion,
    });
    if (remediation && v === lastRegression && remediation.status !== 'UNCONFIRMED') {
      nodes.push({
        key: 'remediation',
        kind: 'remediation',
        status: remediation.status === 'RESOLVED' ? 'pass' : 'remediation',
        label: remediation.issueKey ?? 'Ticket',
        caption: remediation.status === 'RESOLVED' ? 'Remediation resolved' : 'Remediation open',
      });
    }
  }
  const newest = versions.at(-1);
  if (latest && !latest.current) {
    nodes.push({
      key: 'pending',
      kind: 'pending',
      status: 'pending',
      label: 'Pending',
      caption: 'Results pending',
    });
  } else if (
    newest &&
    newest.summary.fail > newest.gaps &&
    remediation &&
    remediation.status !== 'RESOLVED'
  ) {
    nodes.push({
      key: 'pending',
      kind: 'pending',
      status: 'pending',
      label: 'Recovery',
      caption: 'Recovery pending',
    });
  }
  return nodes;
}
