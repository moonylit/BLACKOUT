import { useCallback, useEffect, useMemo, useState } from 'react';
import { reasonText } from '../../../../src/domain/corrections';
import type { PageReport, PageState } from '../../../../src/domain/records';
import { call, messageOf } from '../api';
import { RovoAsk } from '../RovoAsk';
import { CoverageStrip } from '../ui/CoverageStrip';
import { EmptyState, Skeleton } from '../ui/EmptyState';
import { EvidenceQuote } from '../ui/EvidenceQuote';
import { EvidenceTrace } from '../ui/EvidenceTrace';
import { Facts } from '../ui/Facts';
import { PanelShell } from '../ui/PanelShell';
import { RecoveredRow } from '../ui/RegressionCard';
import { StatusLight } from '../ui/StatusLight';
import { resultStatus, timeLabel } from '../ui/status';
import { timelineOf } from '../ui/timeline';
import { VersionTimeline } from '../ui/VersionTimeline';
import { AttentionCard } from './AttentionCard';
import {
  checkLines,
  coverageSegments,
  failingResults,
  headline,
  recoveredResults,
  type CheckLine,
} from './model';
import { compareVersions, openIssue, openRunbook } from './navigation';
import { SourceLinks } from './SourceLinks';

// The full runbook report on the global page: score, version timeline, what needs attention,
// then requirements beside the checks and how each one is traced.

function Requirements({ state }: { readonly state: PageState }) {
  const results = new Map((state.latestRun?.results ?? []).map((r) => [r.testId, r]));
  const approved = state.tests.filter((t) => t.status === 'APPROVED');
  return (
    <section className="bk-section" aria-labelledby="bk-req">
      <h2 id="bk-req" className="bk-heading">
        Approved requirements
      </h2>
      <ul className="bk-reqs">
        {approved.map((t) => {
          const r = results.get(t.testId);
          return (
            <li key={t.testId} className="bk-reqs__item">
              <div className="bk-reqs__head">
                <StatusLight status={r ? resultStatus(r) : 'pending'} />
                <span className="bk-reqs__title">{t.title}</span>
              </div>
              {t.procedure && <p className="bk-reqs__procedure">{t.procedure}</p>}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Trace({
  line,
  version,
  current,
}: {
  readonly line: CheckLine;
  readonly version: number;
  readonly current: boolean;
}) {
  return (
    <>
      <EvidenceTrace
        steps={[
          {
            key: 'source',
            caption: 'Source incident',
            content:
              line.sources.length > 0 ? (
                <span className="bk-inline">
                  <SourceLinks keys={line.sources} />
                </span>
              ) : (
                <p className="bk-muted">No source incident you can view</p>
              ),
          },
          {
            key: 'requirement',
            caption: 'Approved requirement',
            content: <p>{line.procedure ?? line.testTitle}</p>,
          },
          { key: 'check', caption: 'Deterministic check', content: <p>{line.requirement}</p> },
          {
            key: 'result',
            caption: `Evaluation of v${String(version)}: ${line.match.toLowerCase()}`,
            status: line.status,
            content: line.snippet ? (
              <EvidenceQuote text={line.snippet} source={line.section} />
            ) : (
              <p>
                {current
                  ? reasonText(line.reason)
                  : 'Evidence is shown only for the version you are viewing.'}
              </p>
            ),
          },
        ]}
      />
      <details className="bk-tech">
        <summary>Technical details</summary>
        <Facts
          items={[
            { label: 'Test ID', value: line.testId },
            { label: 'Revision', value: String(line.revision) },
            { label: 'Check ID', value: line.checkId },
            { label: 'Reason code', value: line.reason },
          ]}
        />
      </details>
    </>
  );
}

function Checks({ state }: { readonly state: PageState }) {
  const lines = useMemo(() => checkLines(state), [state]);
  const [selected, setSelected] = useState<string | undefined>(
    () => (lines.find((l) => l.status !== 'pass') ?? lines[0])?.key,
  );
  const run = state.latestRun;
  const line = lines.find((l) => l.key === selected);
  if (!run || lines.length === 0) return null;
  return (
    <section className="bk-section" aria-labelledby="bk-checks">
      <h2 id="bk-checks" className="bk-heading">
        Checks on v{run.pageVersion}
      </h2>
      <div className="bk-table-wrap">
        <table className="bk-table bk-table--checks">
          <thead>
            <tr>
              <th scope="col">Status</th>
              <th scope="col">Check</th>
              <th scope="col">Match</th>
              <th scope="col">Section</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.key} className={l.key === selected ? 'is-selected' : undefined}>
                <td>
                  <StatusLight status={l.status} />
                </td>
                <td>
                  <button
                    type="button"
                    className="bk-row-link"
                    aria-pressed={l.key === selected}
                    onClick={() => {
                      setSelected(l.key);
                    }}
                  >
                    {l.requirement}
                  </button>
                  <span className="bk-muted">{l.testTitle}</span>
                </td>
                <td className="bk-nowrap">{l.match}</td>
                <td className="bk-table__source">{l.section ?? '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {line && (
        <div className="bk-panel bk-section">
          <Trace line={line} version={run.pageVersion} current={run.current} />
        </div>
      )}
    </section>
  );
}

interface ReportProps {
  readonly report: PageReport;
  readonly onBack?: () => void;
  /** Reloads the report after a change made from it. */
  readonly onChange?: () => void;
}

export function RunbookReport({ report, onBack, onChange }: ReportProps) {
  const { state, history } = report;
  const run = state.latestRun;
  const failing = failingResults(state);
  const recovered = recoveredResults(state);
  const title = state.runbook?.title ?? 'Runbook report';
  const actions = (
    <>
      {onBack && (
        <button type="button" className="bk-button--subtle" onClick={onBack}>
          All runbooks
        </button>
      )}
      <button
        type="button"
        onClick={() => {
          openRunbook(state.pageId);
        }}
      >
        Open runbook
      </button>
      <RovoAsk prompt={`Explain the BLACKOUT results for runbook ${state.pageId}.`} />
    </>
  );
  if (!run) {
    return (
      <PanelShell context="page" title={title} actions={actions}>
        <EmptyState title={headline(state)}>
          <p>
            Approved tests run on every published version. Add tests from the runbook&apos;s BLACKOUT byline
            or from a resolved incident in Jira.
          </p>
        </EmptyState>
      </PanelShell>
    );
  }
  const s = run.summary;
  return (
    <PanelShell
      context="page"
      title={title}
      meta={`v${String(run.pageVersion)} evaluated ${timeLabel(run.finishedAt)}`}
      actions={actions}
    >
      <div className="bk-score">
        <p className="bk-score__value">
          {s.pass}
          <span className="bk-score__total">/{s.total}</span>
        </p>
        <div className="bk-score__text">
          <p className="bk-score__headline">{headline(state)}</p>
          <p className="bk-score__label">Approved tests passing on v{run.pageVersion}</p>
        </div>
        <CoverageStrip segments={coverageSegments(state)} />
      </div>
      {state.runbook?.status !== undefined && state.runbook.status !== 'ACTIVE' && (
        <EmptyState title="BLACKOUT cannot read this runbook now" tone="error">
          <p>Give the BLACKOUT app the Viewer role in this space so new versions are evaluated.</p>
        </EmptyState>
      )}
      {history.versions.length > 0 && (
        <section className="bk-section" aria-labelledby="bk-history">
          <h2 id="bk-history" className="bk-heading">
            Version history
          </h2>
          <VersionTimeline
            nodes={timelineOf(history.versions, run)}
            titles={new Map(state.tests.map((t) => [t.testId, t.title]))}
            onOpenIssue={openIssue}
            onCompare={(from, to) => {
              compareVersions(state.pageId, from, to);
            }}
          />
        </section>
      )}
      {(failing.length > 0 || recovered.length > 0) && (
        <section className="bk-section" aria-labelledby="bk-attention">
          <h2 id="bk-attention" className="bk-heading">
            {failing.length > 0 ? 'Needs attention' : 'Recovered'}
          </h2>
          {failing.map((r) => (
            <AttentionCard
              key={r.testId}
              state={state}
              result={r}
              versions={history.versions}
              onChange={onChange}
            />
          ))}
          {recovered.map((r) => (
            <RecoveredRow
              key={r.testId}
              title={state.tests.find((t) => t.testId === r.testId)?.title ?? 'Retired test'}
              version={run.pageVersion}
              regressedIn={history.versions.findLast((v) => v.regressed.includes(r.testId))?.pageVersion}
              ticket={
                // A ticket resolved in an earlier version belongs to an earlier regression.
                r.remediation?.issueKey && r.remediation.resolvedVersion === run.pageVersion ? (
                  <SourceLinks keys={[r.remediation.issueKey]} />
                ) : undefined
              }
            />
          ))}
        </section>
      )}
      <div className="bk-columns">
        <Requirements state={state} />
        <Checks state={state} />
      </div>
      <p className="bk-footnote">
        Deterministic checks, evaluator {state.evaluatorVersion}. Documentation coverage shows what the
        runbook instructs, not that a recovery will succeed.
      </p>
    </PanelShell>
  );
}

/** The report for a page chosen on the global page. */
export function ReportScreen({ pageId, onBack }: { readonly pageId: string; readonly onBack: () => void }) {
  const [report, setReport] = useState<PageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    setError(null);
    call<PageReport>('getRunbookReport', { pageId })
      .then(setReport)
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, [pageId]);
  useEffect(load, [load]);
  if (report) return <RunbookReport report={report} onBack={onBack} onChange={load} />;
  return (
    <PanelShell
      context="page"
      title="Runbook report"
      actions={
        <button type="button" className="bk-button--subtle" onClick={onBack}>
          All runbooks
        </button>
      }
    >
      {error ? (
        <EmptyState
          title="The report could not load"
          tone="error"
          action={
            <button type="button" onClick={load}>
              Try again
            </button>
          }
        >
          <p>{error}</p>
        </EmptyState>
      ) : (
        <Skeleton lines={6} />
      )}
    </PanelShell>
  );
}
