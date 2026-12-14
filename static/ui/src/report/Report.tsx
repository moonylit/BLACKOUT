import { router } from '@forge/bridge';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { reasonText } from '../../../../src/domain/corrections';
import type { PageReport, PageState, ResultView } from '../../../../src/domain/records';
import { call, messageOf } from '../api';
import { RovoAsk } from '../RovoAsk';
import { AnchorChip } from '../ui/AnchorChip';
import { CoverageStrip } from '../ui/CoverageStrip';
import { EmptyState, Skeleton } from '../ui/EmptyState';
import { EvidenceQuote } from '../ui/EvidenceQuote';
import { EvidenceTrace } from '../ui/EvidenceTrace';
import { PanelShell } from '../ui/PanelShell';
import { RegressionCard } from '../ui/RegressionCard';
import { RemovedStep } from '../ui/RemovedStep';
import { StatusLight } from '../ui/StatusLight';
import { resultStatus, timeLabel, type Status } from '../ui/status';
import { timelineOf } from '../ui/timeline';
import { VersionTimeline } from '../ui/VersionTimeline';
import {
  checkLines,
  failingResults,
  headline,
  recoveredResults,
  requirementText,
  type CheckLine,
} from './model';

// The full runbook report on the global page: score, version timeline, what needs attention,
// then requirements beside the checks and how each one is traced.

const MISSING: ReadonlySet<string> = new Set(['NOT_FOUND', 'NO_CONTENT', 'SCOPE_NOT_FOUND']);

export const openRunbook = (pageId: string): void => {
  void router.navigate(`/wiki/pages/viewpage.action?pageId=${pageId}`);
};

export const openIssue = (key: string): void => {
  void router.open(`/browse/${key}`);
};

function RemediationLine({ result }: { readonly result: ResultView }) {
  const r = result.remediation;
  if (!r) {
    return resultStatus(result) === 'fail' ? (
      <p className="bk-muted">
        No remediation ticket yet. Page editors create one from the runbook&apos;s BLACKOUT byline.
      </p>
    ) : null;
  }
  const key = r.issueKey ? (
    <AnchorChip
      tone="remediation"
      onOpen={() => {
        openIssue(r.issueKey ?? '');
      }}
      openLabel={`Open ${r.issueKey} in Jira`}
    >
      {r.issueKey}
    </AnchorChip>
  ) : (
    <span className="bk-muted">a ticket you cannot view</span>
  );
  const text: Record<typeof r.status, string> = {
    PENDING: 'Remediation ticket being created',
    UNCONFIRMED: 'Remediation ticket not confirmed',
    OPEN: 'Remediation open',
    RESOLVED: `Resolved on v${String(r.resolvedVersion ?? '')}`,
  };
  return (
    <div className="bk-inline">
      <StatusLight status={r.status === 'RESOLVED' ? 'pass' : 'remediation'} label={text[r.status]} />
      {key}
    </div>
  );
}

function AttentionCard({ state, result }: { readonly state: PageState; readonly result: ResultView }) {
  const run = state.latestRun;
  const test = state.tests.find((t) => t.testId === result.testId);
  const title = test?.title ?? 'Retired test';
  const status = resultStatus(result);
  const failingSince =
    result.attribution?.status === 'VERIFIED' ? result.attribution.version : (run?.pageVersion ?? 0);
  const failed = result.assertions.filter((a) => a.outcome !== 'PASS');
  return (
    <RegressionCard
      title={title}
      testId={result.testId}
      kind={status === 'gap' ? 'gap' : 'regression'}
      anchors={
        <>
          {result.lastPassingVersion !== undefined && (
            <AnchorChip tone="pass">passed v{result.lastPassingVersion}</AnchorChip>
          )}
          <AnchorChip tone={status === 'gap' ? 'gap' : 'fail'}>
            {status === 'gap' ? 'never passed' : `failing since v${String(failingSince)}`}
          </AnchorChip>
          {(test?.sources ?? []).map((key) => (
            <AnchorChip
              key={key}
              onOpen={() => {
                openIssue(key);
              }}
              openLabel={`Open ${key} in Jira`}
            >
              {key}
            </AnchorChip>
          ))}
        </>
      }
      actions={
        <RovoAsk
          label="Ask Rovo why it matters"
          prompt={`Explain why the BLACKOUT test "${title}" failing on runbook ${state.pageId} matters and how to fix the runbook.`}
        />
      }
    >
      {failed.map((a) => {
        const definition = test?.assertions?.find((d) => d.id === a.id);
        const requirement = definition ? requirementText(definition) : a.id;
        return MISSING.has(a.reason) ? (
          <RemovedStep key={a.id} requirement={requirement} version={run?.pageVersion ?? 0} />
        ) : (
          <p key={a.id} className="bk-requirement">
            <strong>{requirement}</strong>
            <span className="bk-muted">{reasonText(a.reason)}</span>
          </p>
        );
      })}
      <RemediationLine result={result} />
    </RegressionCard>
  );
}

function Requirements({ state }: { readonly state: PageState }) {
  const results = new Map((state.latestRun?.results ?? []).map((r) => [r.testId, r]));
  const approved = state.tests.filter((t) => t.status === 'APPROVED');
  return (
    <section className="bk-section" aria-labelledby="bk-req">
      <h2 id="bk-req" className="bk-caption">
        Approved requirements
      </h2>
      <CoverageStrip
        segments={approved.map((t) => {
          const r = results.get(t.testId);
          return { key: t.testId, label: t.title, status: r ? resultStatus(r) : 'pending' };
        })}
      />
      <ul className="bk-reqs">
        {approved.map((t) => {
          const r = results.get(t.testId);
          return (
            <li key={t.testId} className="bk-reqs__item">
              <div className="bk-reqs__head">
                <StatusLight status={r ? resultStatus(r) : 'pending'} />
                <span className="bk-reqs__title">{t.title}</span>
                <code className="bk-check__id">{t.testId}</code>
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
  const found: Status = line.status;
  return (
    <EvidenceTrace
      steps={[
        {
          key: 'source',
          caption: 'Source',
          content:
            line.sources.length > 0 ? (
              <span className="bk-inline">
                {line.sources.map((key) => (
                  <AnchorChip
                    key={key}
                    onOpen={() => {
                      openIssue(key);
                    }}
                    openLabel={`Open ${key} in Jira`}
                  >
                    {key}
                  </AnchorChip>
                ))}
              </span>
            ) : (
              <p className="bk-muted">No source incident you can view</p>
            ),
        },
        {
          key: 'check',
          caption: `Check · ${line.testTitle}`,
          content: <p>{line.requirement}</p>,
        },
        {
          key: 'now',
          caption: `In v${String(version)}`,
          status: found,
          content: line.snippet ? (
            <EvidenceQuote text={line.snippet} source={line.section} />
          ) : (
            <p>
              {current ? reasonText(line.reason) : 'Evidence is shown only for the version you are viewing.'}
            </p>
          ),
        },
      ]}
    />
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
      <h2 id="bk-checks" className="bk-caption">
        Checks on v{run.pageVersion}
      </h2>
      <div className="bk-table-wrap">
        <table className="bk-table">
          <thead>
            <tr>
              <th scope="col">Status</th>
              <th scope="col">Check</th>
              <th scope="col">Match</th>
              <th scope="col">Source</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr
                key={l.key}
                aria-selected={l.key === selected}
                className={l.key === selected ? 'is-selected' : undefined}
              >
                <td>
                  <StatusLight status={l.status} />
                </td>
                <td>
                  <button
                    type="button"
                    className="bk-row-link"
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
        <div className="bk-panel">
          <Trace line={line} version={run.pageVersion} current={run.current} />
        </div>
      )}
    </section>
  );
}

interface ReportProps {
  readonly report: PageReport;
  readonly onBack?: () => void;
}

export function RunbookReport({ report, onBack }: ReportProps) {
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
      meta={`Version ${String(run.pageVersion)} · evaluated ${timeLabel(run.finishedAt)}`}
      actions={actions}
    >
      <div className="bk-score">
        <p className="bk-score__value">
          {s.pass}
          <span className="bk-score__total">/{s.total}</span>
        </p>
        <div className="bk-score__text">
          <p className="bk-score__label">approved tests passing on v{run.pageVersion}</p>
          <p className="bk-score__headline">{headline(state)}</p>
        </div>
      </div>
      {state.runbook?.status !== undefined && state.runbook.status !== 'ACTIVE' && (
        <EmptyState title="BLACKOUT cannot read this runbook now" tone="error">
          <p>Give the BLACKOUT app the Viewer role in this space so new versions are evaluated.</p>
        </EmptyState>
      )}
      {history.versions.length > 0 && (
        <section className="bk-section" aria-labelledby="bk-history">
          <h2 id="bk-history" className="bk-caption">
            Last {history.versions.length} versions
          </h2>
          <VersionTimeline nodes={timelineOf(history.versions, run)} />
        </section>
      )}
      {(failing.length > 0 || recovered.length > 0) && (
        <section className="bk-section" aria-labelledby="bk-attention">
          <h2 id="bk-attention" className="bk-caption">
            {failing.length > 0 ? 'Needs attention' : 'Recovered'}
          </h2>
          {failing.map((r) => (
            <AttentionCard key={r.testId} state={state} result={r} />
          ))}
          {recovered.map((r) => (
            <RegressionCard
              key={r.testId}
              title={state.tests.find((t) => t.testId === r.testId)?.title ?? 'Retired test'}
              testId={r.testId}
              recoveredIn={run.pageVersion}
              anchors={
                r.remediation?.issueKey ? (
                  <AnchorChip tone="pass">{r.remediation.issueKey}</AnchorChip>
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
  if (report) return <RunbookReport report={report} onBack={onBack} />;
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
