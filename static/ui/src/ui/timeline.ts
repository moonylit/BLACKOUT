import type { PageState, RemediationView, RunSummaryView } from '../../../../src/domain/records';
import { versionStatus, type Status } from './status';

// The version timeline of a runbook: one node per evaluated page version (at most the ten the
// history returns), a diamond where a remediation ticket was opened, and a dashed node for what
// has not happened yet. Built only from the history and the current results; nothing is inferred.

/** What a node means in the runbook's story; `regressed` is the first failing version. */
export type Phase =
  | 'passing'
  | 'regressed'
  | 'failing'
  | 'recovered'
  | 'gap'
  | 'review'
  | 'untested'
  | 'remediation'
  | 'pending';

interface NodeBase {
  readonly key: string;
  readonly phase: Phase;
  readonly status: Status;
  /** Short label under the node: v9, OPS-42, Pending. */
  readonly label: string;
  /** What happened at this node, in words. */
  readonly caption: string;
}

export interface VersionNode extends NodeBase {
  readonly kind: 'version';
  readonly run: RunSummaryView;
}

export interface RemediationNode extends NodeBase {
  readonly kind: 'remediation';
  readonly testId: string;
  readonly remediation: RemediationView;
}

export interface PendingNode extends NodeBase {
  readonly kind: 'pending';
}

export type TimelineNode = VersionNode | RemediationNode | PendingNode;

const PHASE_OF: Readonly<Record<Status, Phase>> = {
  pass: 'passing',
  fail: 'failing',
  gap: 'gap',
  review: 'review',
  remediation: 'remediation',
  pending: 'pending',
  none: 'untested',
};

export const PHASE_LABEL: Readonly<Record<Phase, string>> = {
  passing: 'Passing',
  regressed: 'Regressed',
  failing: 'Still failing',
  recovered: 'Recovered',
  gap: 'Gap',
  review: 'Needs review',
  untested: 'No approved tests',
  remediation: 'Remediation',
  pending: 'Pending',
};

function phaseOf(v: RunSummaryView, status: Status): Phase {
  if (v.regressed.length > 0) return 'regressed';
  if (v.fixed.length > 0 && status === 'pass') return 'recovered';
  return PHASE_OF[status];
}

function versionNode(v: RunSummaryView): VersionNode {
  const status = versionStatus(v);
  const phase = phaseOf(v, status);
  const label = `v${String(v.pageVersion)}`;
  return { key: label, kind: 'version', phase, status, label, caption: PHASE_LABEL[phase], run: v };
}

/** Tickets created for this version and for a test that failed on it; any other is left out. */
function ticketsOf(v: RunSummaryView, latest: PageState['latestRun']): RemediationNode[] {
  return (latest?.results ?? []).flatMap(({ testId, remediation }) => {
    if (!remediation || remediation.pageVersion !== v.pageVersion || !v.failing.includes(testId)) return [];
    const resolved = remediation.status === 'RESOLVED';
    return [
      {
        key: `ticket-${testId}`,
        kind: 'remediation' as const,
        phase: 'remediation' as const,
        status: 'remediation' as const,
        label: remediation.issueKey ?? 'Ticket',
        caption: resolved ? 'Resolved' : remediation.status === 'PENDING' ? 'Being created' : 'Open',
        testId,
        remediation,
      },
    ];
  });
}

const pendingNode = (label: string, caption: string): PendingNode => ({
  key: 'pending',
  kind: 'pending',
  phase: 'pending',
  status: 'pending',
  label,
  caption,
});

export function timelineOf(
  versions: readonly RunSummaryView[],
  latest: PageState['latestRun'],
): TimelineNode[] {
  const nodes = versions.flatMap((v): TimelineNode[] => [versionNode(v), ...ticketsOf(v, latest)]);
  if (latest && !latest.current) return [...nodes, pendingNode('Pending', 'Results pending')];
  const awaited = nodes.some((n) => n.kind === 'remediation' && n.remediation.status !== 'RESOLVED');
  const failing = nodes.findLast((n) => n.kind === 'version')?.status === 'fail';
  return awaited && failing ? [...nodes, pendingNode('Recovery', 'Recovery pending')] : nodes;
}
