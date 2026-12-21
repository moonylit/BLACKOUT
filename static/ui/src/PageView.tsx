import { useCallback, useEffect, useState } from 'react';
import { describeAssertion } from '../../../src/domain/assertionText';
import type { PageReport, ResultView, RunSummaryView, TestView } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { CreateTestForm } from './CreateTestForm';
import { Remediation } from './Remediation';
import {
  breakSummary,
  coverageSegments,
  failingResults,
  firstFailing,
  headline,
  requirementText,
  splitFailing,
} from './report/model';
import { openReport } from './report/navigation';
import { RovoAsk } from './RovoAsk';
import { AnchorChip } from './ui/AnchorChip';
import { BreakBadge } from './ui/BreakBadge';
import { CheckRow } from './ui/CheckRow';
import { CoverageStrip } from './ui/CoverageStrip';
import { EmptyState, Skeleton } from './ui/EmptyState';
import { Facts } from './ui/Facts';
import { PanelShell } from './ui/PanelShell';
import { RestoreText } from './ui/RestoreText';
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

/** The project of an issue key such as OPS-2, or empty. */
const projectOf = (keys: readonly string[] | undefined): string => keys?.[0]?.split('-')[0] ?? '';

const BOX_LABEL: Partial<Record<Status, string>> = {
  gap: 'Gap: never passed',
  review: 'Needs review',
  fail: 'Verified regression',
};

function FailingBox({
  pageId,
  result,
  test,
  versions,
  canRemediate,
  isNew,
  onChange,
}: {
  readonly pageId: string;
  readonly result: ResultView;
  readonly test: TestView | undefined;
  readonly versions: readonly RunSummaryView[];
  readonly canRemediate: boolean;
  /** It appeared while this dialog was open. */
  readonly isNew: boolean;
  readonly onChange: () => void;
}) {
  const status = resultStatus(result);
  const failed = result.assertions.filter((a) => a.outcome !== 'PASS');
  const first = firstFailing(result);
  const broke = breakSummary(result, versions);
  const requirements = new Map(
    failed.map((a) => {
      const definition = test?.assertions?.find((d) => d.id === a.id);
      return [a.id, definition ? requirementText(definition) : a.id] as const;
    }),
  );
  return (
    <div className={`bk-mini${isNew ? ' bk-enter' : ''}`}>
      {broke && <BreakBadge summary={broke} />}
      <StatusLight status={status} label={BOX_LABEL[status] ?? 'Failing'} />
      <p className="bk-mini__title">{test?.title ?? 'Retired test'}</p>
      <ul className="bk-mini__checks">
        {[...requirements].map(([id, text]) => (
          <li key={id}>{text}</li>
        ))}
      </ul>
      {result.lastPassingVersion !== undefined && (
        <Facts
          items={[
            { label: 'Last passing', value: `v${String(result.lastPassingVersion)}` },
            ...(first ? [{ label: 'First failing', value: first }] : []),
          ]}
        />
      )}
      <Remediation
        result={result}
        canCreate={canRemediate}
        suggestedProject={projectOf(test?.sources)}
        onCreated={onChange}
      />
      {status === 'fail' && (
        <RestoreText
          pageId={pageId}
          testId={result.testId}
          requirements={requirements}
          canEdit={canRemediate}
        />
      )}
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
      <p className="bk-muted bk-flush">
        Test ID <code>{test.testId}</code>
      </p>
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

interface Loaded {
  readonly report: PageReport;
  /** Failing tests that were not failing in the report shown before this one. */
  readonly appeared: ReadonlySet<string>;
}

const failingIds = (report: PageReport): readonly string[] =>
  failingResults(report.state).map((r) => r.testId);

function nextLoaded(previous: Loaded | null, report: PageReport): Loaded {
  const now = failingIds(report);
  const before = previous ? failingIds(previous.report) : now;
  return { report, appeared: new Set(now.filter((id) => !before.includes(id))) };
}

export function PageView() {
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);

  const load = useCallback(() => {
    call<PageReport>('getPageState')
      .then((r) => {
        setLoaded((previous) => nextLoaded(previous, r));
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

  if (!loaded) {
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

  const { state, history } = loaded.report;
  const run = state.latestRun;
  const tests = new Map(state.tests.map((t) => [t.testId, t]));
  const failing = failingResults(state);
  const first = failing[0];
  const drafts = state.tests.filter((t) => t.status === 'DRAFT').length;
  const overall: Status = !run ? 'none' : !run.current ? 'pending' : first ? resultStatus(first) : 'pass';
  const showReport = () => {
    setError(null);
    openReport(state.pageId).catch(() => {
      setError('The full report could not open. Open BLACKOUT from the Confluence apps menu instead.');
    });
  };

  const { shown: shownFailing, more: moreFailing } = splitFailing(failing);
  const failingBox = (r: ResultView) => (
    <FailingBox
      key={r.testId}
      pageId={state.pageId}
      result={r}
      test={tests.get(r.testId)}
      versions={history.versions}
      canRemediate={state.canEdit}
      isNew={loaded.appeared.has(r.testId)}
      onChange={load}
    />
  );

  return (
    <PanelShell
      context="dialog"
      title={state.runbook?.title ?? 'Runbook tests'}
      meta={run ? `v${String(run.pageVersion)} checked ${timeLabel(run.finishedAt)}` : undefined}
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
        {run && <CoverageStrip segments={coverageSegments(state)} />}
      </div>
      {run?.current && shownFailing.map(failingBox)}
      {run?.current && moreFailing.length > 0 && (
        <details className="bk-disclosure">
          <summary>
            {moreFailing.length} more {moreFailing.length === 1 ? 'check needs' : 'checks need'} attention
          </summary>
          <div className="bk-disclosure__body">{moreFailing.map(failingBox)}</div>
        </details>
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
        {run && (
          <button type="button" className="bk-button--primary" onClick={showReport}>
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
