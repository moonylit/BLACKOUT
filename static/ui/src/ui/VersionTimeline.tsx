import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import type { RunTrigger } from '../../../../src/domain/records';
import { AnchorChip } from './AnchorChip';
import { Facts, type Fact } from './Facts';
import { StatusLight } from './StatusLight';
import { timeLabel } from './status';
import {
  PHASE_LABEL,
  type Phase,
  type RemediationNode,
  type TimelineNode,
  type VersionNode,
} from './timeline';

// The runbook's story across versions. Each recorded node is a button; the one selected shows
// what was recorded for it below. Not-yet-happened steps are dashed. Scrolls inside itself.

const TRIGGER: Readonly<Record<RunTrigger, string>> = {
  EVENT: 'page published',
  RUN_NOW: 'run on request',
  TEST_CHANGE: 'approved tests changed',
  RECONCILE: 'scheduled check',
};

const MARK: Partial<Record<Phase, string>> = {
  regressed: 'M5.5 5.5l5 5M10.5 5.5l-5 5',
  recovered: 'M4.9 8.2l2.1 2.1 4.1-4.5',
};

interface Props {
  readonly nodes: readonly TimelineNode[];
  /** Titles by test ID; a test missing here was retired. */
  readonly titles: ReadonlyMap<string, string>;
  readonly onOpenIssue: (key: string) => void;
  /** Opens Confluence's comparison of two versions of the page; no button without it. */
  readonly onCompare?: ((from: number, to: number) => void) | undefined;
}

type DetailProps<N> = Omit<Props, 'nodes'> & { readonly node: N };

function Ticket({ node, onOpenIssue }: { node: RemediationNode; onOpenIssue: (key: string) => void }) {
  const key = node.remediation.issueKey;
  if (!key) return <>A ticket you cannot view</>;
  return (
    <AnchorChip
      onOpen={() => {
        onOpenIssue(key);
      }}
      openLabel={`Open ${key} in Jira`}
    >
      {key}
    </AnchorChip>
  );
}

function VersionDetail({
  node,
  tickets,
  titles,
  onOpenIssue,
  onCompare,
}: DetailProps<VersionNode> & { readonly tickets: readonly RemediationNode[] }) {
  const { run } = node;
  const named = (ids: readonly string[]): string =>
    ids.map((id) => titles.get(id) ?? 'Retired test').join(', ');
  const still = run.failing.filter((id) => !run.regressed.includes(id));
  const ticketFact = (label: string, items: readonly RemediationNode[]): Fact[] =>
    items.length === 0
      ? []
      : [
          {
            label,
            value: items.map((t): ReactNode => <Ticket key={t.key} node={t} onOpenIssue={onOpenIssue} />),
          },
        ];
  const facts: Fact[] = [
    ...(run.regressed.length > 0 ? [{ label: 'First failed here', value: named(run.regressed) }] : []),
    ...(still.length > 0
      ? [{ label: node.phase === 'failing' ? 'Still failing' : 'Also failing', value: named(still) }]
      : []),
    ...(run.fixed.length > 0 ? [{ label: 'Passing again', value: named(run.fixed) }] : []),
    ...ticketFact(
      'Remediation',
      tickets.filter((t) => t.remediation.pageVersion === run.pageVersion),
    ),
    ...ticketFact(
      'Resolved remediation',
      tickets.filter((t) => t.remediation.resolvedVersion === run.pageVersion),
    ),
  ];
  return (
    <>
      <StatusLight status={node.status} label={`${node.label} ${PHASE_LABEL[node.phase].toLowerCase()}`} />
      <p className="bk-muted bk-plain">
        {run.summary.pass} of {run.summary.total} approved tests passing. Evaluated{' '}
        {timeLabel(run.finishedAt)}, {TRIGGER[run.trigger]}.
      </p>
      {facts.length > 0 && <Facts items={facts} />}
      {onCompare && run.pageVersion > 1 && (
        <div className="bk-actions">
          <button
            type="button"
            className="bk-button--subtle"
            onClick={() => {
              onCompare(run.pageVersion - 1, run.pageVersion);
            }}
          >
            See what changed in v{run.pageVersion}
          </button>
        </div>
      )}
    </>
  );
}

function RemediationDetail({ node, titles, onOpenIssue }: DetailProps<RemediationNode>) {
  const { pageVersion, resolvedVersion } = node.remediation;
  return (
    <>
      <StatusLight status="remediation" label={`Remediation ${node.caption.toLowerCase()}`} />
      <Facts
        items={[
          { label: 'Jira ticket', value: <Ticket node={node} onOpenIssue={onOpenIssue} /> },
          { label: 'Regression', value: titles.get(node.testId) ?? 'Retired test' },
          { label: 'Created for', value: `v${String(pageVersion)}` },
          ...(resolvedVersion === undefined
            ? []
            : [{ label: 'Passing again in', value: `v${String(resolvedVersion)}` }]),
        ]}
      />
    </>
  );
}

function NodeFace({ node }: { readonly node: TimelineNode }) {
  const mark = MARK[node.phase];
  const quiet = node.phase === 'passing';
  return (
    <>
      <span className="bk-timeline__marker" aria-hidden="true">
        {mark && (
          <svg viewBox="0 0 16 16">
            <path d={mark} />
          </svg>
        )}
      </span>
      <code className="bk-timeline__label">{node.label}</code>
      {node.kind === 'version' && (
        <span className="bk-timeline__count">
          {node.run.summary.pass}/{node.run.summary.total}
          <span className="bk-sr"> passing</span>
        </span>
      )}
      <span className={quiet ? 'bk-sr' : 'bk-timeline__caption'}>{node.caption}</span>
    </>
  );
}

export function VersionTimeline({ nodes, titles, onOpenIssue, onCompare }: Props) {
  const list = useRef<HTMLOListElement>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const newest = nodes.findLast((n) => n.kind === 'version');
  // On a narrow frame the latest versions matter most: start scrolled to the end.
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [nodes.length]);
  if (!newest) return null;
  const selected = nodes.find((n) => n.key === chosen && n.kind !== 'pending') ?? newest;
  const tickets = nodes.filter((n) => n.kind === 'remediation');
  return (
    <div className="bk-story">
      <ol ref={list} className="bk-timeline" aria-label="Version timeline">
        {nodes.map((node, i) => (
          <li
            key={node.key}
            className={`bk-timeline__node bk-timeline__node--${node.phase} bk-tone--${node.status}`}
            data-from={i === 0 ? undefined : nodes[i - 1]?.status}
          >
            {node.kind === 'pending' ? (
              <span className="bk-timeline__face">
                <NodeFace node={node} />
              </span>
            ) : (
              <button
                type="button"
                className="bk-timeline__face"
                aria-pressed={node.key === selected.key}
                onClick={() => {
                  setChosen(node.key);
                }}
              >
                <NodeFace node={node} />
              </button>
            )}
          </li>
        ))}
      </ol>
      <div className="bk-story__detail" role="status">
        {selected.kind === 'remediation' ? (
          <RemediationDetail node={selected} titles={titles} onOpenIssue={onOpenIssue} />
        ) : (
          selected.kind === 'version' && (
            <VersionDetail
              node={selected}
              tickets={tickets}
              titles={titles}
              onOpenIssue={onOpenIssue}
              onCompare={onCompare}
            />
          )
        )}
      </div>
    </div>
  );
}
