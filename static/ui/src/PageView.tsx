import { router } from '@forge/bridge';
import { useCallback, useEffect, useState } from 'react';
import { describeAssertion } from '../../../src/domain/assertionText';
import type { PageReport, ResultView, TestView } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { CreateTestForm } from './CreateTestForm';
import { Remediation } from './Remediation';
import { failingResults, headline, requirementText } from './report/model';
import { RovoAsk } from './RovoAsk';
import { AnchorChip } from './ui/AnchorChip';
import { CheckRow } from './ui/CheckRow';
import { EmptyState, Skeleton } from './ui/EmptyState';
import { PanelShell } from './ui/PanelShell';
import { StatusLight } from './ui/StatusLight';
import { resultStatus, timeLabel, versionStatus, type Status } from './ui/status';
import { VersionDots } from './ui/VersionDots';

// Byline dialog: the latest result in one glance, the failing test and its remediation, then
// the page's tests, drafts and approval under "Manage tests".

/** What Run now did, when the result alone would not show it. */
const RUN_NOTICE: Readonly<Record<string, string>> = {
  EXISTING: 'This version was already evaluated with the current tests; showing that result.',
  SUPERSEDED: 'A newer run already covers this page.',
  SKIPPED: 'Nothing to run: this page has no approved tests, or its content cannot be evaluated.',
  UNAVAILABLE:
    'BLACKOUT could not read this page as the app. Check that the app can view this space and page.',
};

/** The project of an issue key such as BLK-2, or empty. */
const projectOf = (keys: readonly string[] | undefined): string => keys?.[0]?.split('-')[0] ?? '';

const BOX_LABEL: Partial<Record<Status, string>> = { gap: 'Gap', review: 'Review', fail: 'Regression' };

function FailingBox({
  result,
  test,
  canRemediate,
  onChange,
}: {
  readonly result: ResultView;
  readonly test: TestView | undefined;
  readonly canRemediate: boolean;
  readonly onChange: () => void;
}) {
  const status = resultStatus(result);
  const failed = result.assertions.filter((a) => a.outcome !== 'PASS');
  return (
    <div className={`bk-mini bk-tone--${status}`}>
      <div className="bk-mini__head">
        <StatusLight status={status} label={BOX_LABEL[status] ?? 'Failing'} />
        <code className="bk-check__id">{result.testId}</code>
      </div>
      <p className="bk-mini__title">{test?.title ?? 'Retired test'}</p>
      <ul className="bk-mini__checks">
        {failed.map((a) => {
          const definition = test?.assertions?.find((d) => d.id === a.id);
          return <li key={a.id}>{definition ? requirementText(definition) : a.id}</li>;
        })}
      </ul>
      <div className="bk-inline">
        {result.lastPassingVersion !== undefined && (
          <AnchorChip tone="pass">passed v{result.lastPassingVersion}</AnchorChip>
        )}
        {result.attribution?.status === 'VERIFIED' && (
          <AnchorChip tone="fail">changed in v{result.attribution.version}</AnchorChip>
        )}
      </div>
      <Remediation
        result={result}
        canCreate={canRemediate}
        suggestedProject={projectOf(test?.sources)}
        onCreated={onChange}
      />
    </div>
  );
}

function DraftApproval({ test, onChange }: { readonly test: TestView; readonly onChange: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [confirmIncident, setConfirmIncident] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const draft = test.draft;
  if (!draft) return null;
  const sourced = draft.sourceCount > 0;

  async function approve() {
    setBusy(true);
    setError(null);
    try {
      await call('approveTest', {
        testId: test.testId,
        publishToPageAudience: confirm,
        ...(sourced ? { publishIncidentContent: confirmIncident } : {}),
      });
      onChange();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bk-form bk-form--inset">
      <p className="bk-caption">Pending draft</p>
      <p className="bk-plain">{draft.procedure}</p>
      <p className="bk-muted">Approving publishes exactly these checks:</p>
      <ul className="bk-mini__checks">
        {draft.assertions.map((a) => (
          <li key={a.id}>{describeAssertion(a)}</li>
        ))}
      </ul>
      <label className="bk-confirm">
        <input
          type="checkbox"
          checked={confirm}
          onChange={(e) => {
            setConfirm(e.target.checked);
          }}
        />
        <span>Publish this test&apos;s title, procedure and checks to everyone who can view this page</span>
      </label>
      {sourced && (
        <label className="bk-confirm">
          <input
            type="checkbox"
            checked={confirmIncident}
            onChange={(e) => {
              setConfirmIncident(e.target.checked);
            }}
          />
          <span>
            This test was derived from {draft.sourceCount} incident(s). Publish that content to the page
            audience too
          </span>
        </label>
      )}
      <div className="bk-actions">
        <button
          type="button"
          className="bk-button--primary"
          disabled={!confirm || (sourced && !confirmIncident) || busy}
          onClick={() => void approve()}
        >
          Approve
        </button>
      </div>
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
    </div>
  );
}

function TestItem({ test, canEdit, onChange }: { test: TestView; canEdit: boolean; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function retire() {
    setBusy(true);
    setError(null);
    try {
      await call('retireTest', { testId: test.testId });
      onChange();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <CheckRow
      status={test.status === 'APPROVED' ? 'pass' : 'pending'}
      title={test.title}
      note={test.status === 'APPROVED' ? `rev ${String(test.revision)}` : 'Draft'}
    >
      {test.sources && (
        <div className="bk-inline">
          <span className="bk-muted">From</span>
          {test.sources.map((key) => (
            <AnchorChip key={key}>{key}</AnchorChip>
          ))}
        </div>
      )}
      {test.procedure && <p className="bk-plain">{test.procedure}</p>}
      {canEdit && <DraftApproval test={test} onChange={onChange} />}
      {canEdit && (
        <div className="bk-actions">
          <button type="button" className="bk-button--subtle" disabled={busy} onClick={() => void retire()}>
            Retire
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
    </CheckRow>
  );
}

interface Props {
  /** Where the full report of a page opens, when known. */
  readonly reportPath?: ((pageId: string) => string) | undefined;
}

export function PageView({ reportPath }: Props) {
  const [report, setReport] = useState<PageReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    call<PageReport>('getPageState')
      .then((r) => {
        setReport(r);
        setError(null);
      })
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, []);

  useEffect(load, [load]);

  async function runNow() {
    setRunning(true);
    setError(null);
    setNotice(null);
    try {
      const outcome = await call<{ kind: string }>('runNow');
      setNotice(RUN_NOTICE[outcome.kind] ?? null);
      load();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setRunning(false);
    }
  }

  if (!report) {
    return (
      <PanelShell context="dialog">
        {error ? (
          <EmptyState
            title="Results could not load"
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
          <Skeleton lines={4} />
        )}
      </PanelShell>
    );
  }

  const { state, history } = report;
  const run = state.latestRun;
  const tests = new Map(state.tests.map((t) => [t.testId, t]));
  const failing = failingResults(state);
  const first = failing[0];
  const drafts = state.tests.filter((t) => t.status === 'DRAFT').length;
  const overall: Status = !run ? 'none' : !run.current ? 'pending' : first ? resultStatus(first) : 'pass';
  const reportUrl = reportPath?.(state.pageId);

  return (
    <PanelShell
      context="dialog"
      title={state.runbook?.title ?? 'Runbook tests'}
      meta={run ? `v${String(run.pageVersion)} · ${timeLabel(run.finishedAt)}` : undefined}
    >
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
      <div className="bk-summary">
        <StatusLight
          status={overall}
          size="medium"
          label={run ? `${String(run.summary.pass)}/${String(run.summary.total)} passing` : 'No results yet'}
        />
        <p className="bk-summary__sentence">{headline(state)}</p>
      </div>
      {run?.current &&
        failing
          .slice(0, 2)
          .map((r) => (
            <FailingBox
              key={r.testId}
              result={r}
              test={tests.get(r.testId)}
              canRemediate={state.canEdit}
              onChange={load}
            />
          ))}
      {run?.current && failing.length > 2 && (
        <p className="bk-muted">and {failing.length - 2} more in the full report.</p>
      )}
      {run?.warnings.includes('UNEVALUATED_INCLUDED_CONTENT') && (
        <p className="bk-muted">Content included from other pages was not checked.</p>
      )}
      {history.versions.length > 0 && (
        <div className="bk-inline bk-inline--spread">
          <span className="bk-caption">Last {history.versions.length} versions</span>
          <VersionDots
            versions={history.versions.map((v) => ({ version: v.pageVersion, status: versionStatus(v) }))}
          />
        </div>
      )}
      <div className="bk-actions">
        {reportUrl && (
          <button
            type="button"
            className="bk-button--primary"
            onClick={() => {
              void router.navigate(reportUrl);
            }}
          >
            Open full report
          </button>
        )}
        {run && <RovoAsk prompt={`Explain the BLACKOUT results for runbook ${state.pageId}.`} />}
        <button type="button" className="bk-button--subtle" onClick={() => void runNow()} disabled={running}>
          {running ? 'Running…' : 'Run now'}
        </button>
      </div>
      {notice && (
        <p role="status" className="bk-muted">
          {notice}
        </p>
      )}
      <details className="bk-disclosure" open={state.tests.length === 0 || undefined}>
        <summary>
          Manage tests{' '}
          <span className="bk-muted">
            {state.tests.length - drafts} approved{drafts > 0 ? `, ${String(drafts)} draft` : ''}
          </span>
        </summary>
        <div className="bk-disclosure__body">
          {state.tests.length === 0 && (
            <EmptyState title="No tests for this page yet">
              <p>
                Write a test by hand, or open a resolved incident in Jira and turn its recovery steps into
                tests.
              </p>
            </EmptyState>
          )}
          {state.tests.length > 0 && (
            <ul className="bk-checks">
              {state.tests.map((t) => (
                <TestItem key={t.testId} test={t} canEdit={state.canEdit} onChange={load} />
              ))}
            </ul>
          )}
          {state.canEdit &&
            (creating ? (
              <CreateTestForm
                previewPage={state.pageId}
                onCancel={() => {
                  setCreating(false);
                }}
                onCreated={() => {
                  setCreating(false);
                  load();
                }}
              />
            ) : (
              <div className="bk-actions">
                <button
                  type="button"
                  onClick={() => {
                    setCreating(true);
                  }}
                >
                  Write a test
                </button>
              </div>
            ))}
        </div>
      </details>
      <p className="bk-footnote">Evaluator {state.evaluatorVersion}</p>
    </PanelShell>
  );
}
