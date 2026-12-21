import { correctionFor, reasonText } from '../../../../src/domain/corrections';
import type { PageState, RemediationView, ResultView, RunSummaryView } from '../../../../src/domain/records';
import { Remediation } from '../Remediation';
import { RovoAsk } from '../RovoAsk';
import { AnchorChip } from '../ui/AnchorChip';
import { BreakBadge } from '../ui/BreakBadge';
import { Facts, type Fact } from '../ui/Facts';
import { RegressionCard } from '../ui/RegressionCard';
import { RestoreText } from '../ui/RestoreText';
import { resultStatus } from '../ui/status';
import { breakSummary, capitalised, findingLabel, firstFailing, requirementText } from './model';
import { openIssue } from './navigation';
import { SourceLinks } from './SourceLinks';

// One failing test on the report: the recorded facts, the approved requirement beside what the
// evaluator found, the documentation change, and where the remediation stands.

const REMEDIATION: Readonly<Record<RemediationView['status'], string>> = {
  PENDING: 'Ticket being created',
  UNCONFIRMED: 'Ticket not confirmed',
  OPEN: 'Open',
  RESOLVED: 'Resolved',
};

function RemediationFact({ view }: { readonly view: RemediationView | undefined }) {
  if (!view) return <>No ticket yet</>;
  const key = view.issueKey;
  if (!key) return <>{REMEDIATION[view.status]}</>;
  return (
    <>
      <AnchorChip
        tone="remediation"
        onOpen={() => {
          openIssue(key);
        }}
        openLabel={`Open ${key} in Jira`}
      >
        {key}
      </AnchorChip>
      {REMEDIATION[view.status]}
    </>
  );
}

function factsOf(state: PageState, result: ResultView): Fact[] {
  const test = state.tests.find((t) => t.testId === result.testId);
  const first = firstFailing(result);
  return [
    ...(result.lastPassingVersion !== undefined
      ? [{ label: 'Last passing version', value: `v${String(result.lastPassingVersion)}` }]
      : []),
    ...(first ? [{ label: 'First failing version', value: first }] : []),
    ...(test ? [{ label: 'Severity', value: capitalised(test.severity.toLowerCase()) }] : []),
    ...(test?.sources && test.sources.length > 0
      ? [{ label: 'Source incident', value: <SourceLinks keys={test.sources} /> }]
      : []),
    ...(resultStatus(result) === 'fail'
      ? [{ label: 'Remediation', value: <RemediationFact view={result.remediation} /> }]
      : []),
  ];
}

export function AttentionCard({
  state,
  result,
  versions,
  onChange,
}: {
  readonly state: PageState;
  readonly result: ResultView;
  /** The page's recent versions, to tell when BLACKOUT found the break. */
  readonly versions: readonly RunSummaryView[];
  /** Reloads the report, for example after a remediation ticket is created. */
  readonly onChange?: (() => void) | undefined;
}) {
  const test = state.tests.find((t) => t.testId === result.testId);
  const title = test?.title ?? 'Retired test';
  const status = resultStatus(result);
  const kind = status === 'fail' ? 'regression' : status === 'gap' ? 'gap' : 'review';
  const version = state.latestRun?.pageVersion ?? 0;
  const failed = result.assertions
    .filter((a) => a.outcome !== 'PASS')
    .map((a) => {
      const definition = test?.assertions?.find((d) => d.id === a.id);
      return { ...a, requirement: definition ? requirementText(definition) : a.id };
    });
  const needsTicket = status === 'fail' && !result.remediation;
  const broke = breakSummary(result, versions);
  return (
    <RegressionCard
      title={title}
      kind={kind}
      badge={broke && <BreakBadge summary={broke} />}
      facts={<Facts items={factsOf(state, result)} />}
      actions={
        <>
          <RovoAsk
            label="Ask Rovo why it matters"
            prompt={`Explain why the BLACKOUT test "${title}" failing on runbook ${state.pageId} matters and how to fix the runbook.`}
          />
          {needsTicket && !state.canEdit && (
            <span className="bk-muted">Page editors can create the remediation ticket.</span>
          )}
        </>
      }
    >
      <div className="bk-compare">
        <div className="bk-compare__side">
          <h4 className="bk-caption">Approved requirement</h4>
          <p>{test?.procedure ?? 'This test is no longer approved.'}</p>
        </div>
        <div className="bk-compare__side">
          <h4 className="bk-caption">Evaluation of v{version}</h4>
          {failed.map((a) => (
            <div key={a.id} className={`bk-finding bk-finding--${kind}`}>
              <span className="bk-finding__label">{findingLabel(a.reason)}</span>
              <p>{reasonText(a.reason)}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="bk-compare__side">
        <h4 className="bk-caption">Recommended correction</h4>
        {failed.map((a) => (
          <p key={a.id}>{correctionFor(a.reason, a.requirement)}</p>
        ))}
      </div>
      {needsTicket && state.canEdit && onChange && (
        <Remediation
          result={result}
          pageId={state.pageId}
          canCreate={state.latestRun?.current === true}
          suggestedProject={test?.sources?.[0]?.split('-')[0] ?? ''}
          onCreated={onChange}
        />
      )}
      {status === 'fail' && (
        <RestoreText
          pageId={state.pageId}
          testId={result.testId}
          requirements={new Map(failed.map((a) => [a.id, a.requirement]))}
          canEdit={state.canEdit}
        />
      )}
      <details className="bk-tech">
        <summary>Technical details</summary>
        <Facts
          items={[
            { label: 'Test ID', value: result.testId },
            { label: 'Revision', value: String(result.revision) },
            { label: 'Failed checks', value: failed.map((a) => `${a.id}: ${a.reason}`).join(', ') },
          ]}
        />
      </details>
    </RegressionCard>
  );
}
