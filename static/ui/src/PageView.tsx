import { useCallback, useEffect, useRef, useState } from 'react';
import { describeAssertion } from '../../../src/domain/assertionText';
import type { PageReport, ResultView, RunSummaryView, TestView } from '../../../src/domain/records';
import { Alerts } from './Alerts';
import { call, messageOf } from './api';
import { CreateTestForm } from './CreateTestForm';
import { PageSuggestions } from './PageSuggestions';
import { rowsFromAssertions } from './testForm';
import { Remediation } from './Remediation';
import {
  awaitingResult,
  breakSummary,
  coverageSegments,
  draftsToApprove,
  failingResults,
  firstFailing,
  headline,
  requirementText,
  setupProblem,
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
import { dateLabel, resultStatus, timeLabel, versionStatus, type Status } from './ui/status';
import { VersionDots } from './ui/VersionDots';

// Byline dialog: the latest result in one glance, the failing test and its remediation, then
// the page's tests, drafts and approval under "Manage tests".

/** What Run now did, when the result alone would not show it. */
const RUN_NOTICE: Readonly<Record<string, string>> = {
  EXISTING: 'This version was already evaluated with the current tests; showing that result.',
  SUPERSEDED: 'A newer run already covers this page.',
  SKIPPED: 'Nothing to run: this page has no approved tests, or its content cannot be evaluated.',
  UNAVAILABLE:
    'BLACKOUT could not read this page. In Space settings, then Permissions, then Apps, give BLACKOUT the Viewer role, then choose Run now.',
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
      <p className="bk-caption">
        {test.status === 'APPROVED' ? 'Pending edit, not running yet' : 'Pending draft'}
      </p>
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

/** Approves every waiting draft with one set of confirmations; each is still approved on its own. */
function ApproveAll({
  drafts,
  onChange,
}: {
  readonly drafts: readonly TestView[];
  readonly onChange: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const [confirmIncident, setConfirmIncident] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const sourced = drafts.filter((t) => (t.draft?.sourceCount ?? 0) > 0).length;

  async function approveAll() {
    setBusy(true);
    setError(null);
    let done = 0;
    let failure: string | null = null;
    for (const test of drafts) {
      try {
        await call('approveTest', {
          testId: test.testId,
          publishToPageAudience: confirm,
          ...((test.draft?.sourceCount ?? 0) > 0 ? { publishIncidentContent: confirmIncident } : {}),
        });
        done += 1;
      } catch (e) {
        failure ??= `${test.title}: ${messageOf(e)}`;
      }
    }
    setBusy(false);
    if (failure) setError(`Approved ${String(done)} of ${String(drafts.length)}. ${failure}`);
    onChange();
  }

  return (
    <div className="bk-form bk-form--inset">
      <p className="bk-caption">Approve all {drafts.length} drafts</p>
      <p className="bk-muted">
        Each draft&apos;s checks are listed with it below. Approving publishes them as they are.
      </p>
      <label className="bk-confirm">
        <input
          type="checkbox"
          checked={confirm}
          onChange={(e) => {
            setConfirm(e.target.checked);
          }}
        />
        <span>
          Publish these tests&apos; titles, procedures and checks to everyone who can view this page
        </span>
      </label>
      {sourced > 0 && (
        <label className="bk-confirm">
          <input
            type="checkbox"
            checked={confirmIncident}
            onChange={(e) => {
              setConfirmIncident(e.target.checked);
            }}
          />
          <span>{sourced} of them came from incidents. Publish that content to the page audience too</span>
        </label>
      )}
      <div className="bk-actions">
        <button
          type="button"
          className="bk-button--primary"
          disabled={!confirm || (sourced > 0 && !confirmIncident) || busy}
          onClick={() => void approveAll()}
        >
          {busy ? 'Approving…' : `Approve all ${String(drafts.length)}`}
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
  const [confirming, setConfirming] = useState(false);
  const [editing, setEditing] = useState(false);
  const isDraft = test.status === 'DRAFT';
  const pendingEdit = test.status === 'APPROVED' && test.draft !== undefined;
  // What the editor starts from: the pending content if any, else the approved revision.
  const current =
    test.draft ??
    (test.assertions ? { procedure: test.procedure ?? '', assertions: test.assertions } : undefined);
  const rows = current ? rowsFromAssertions(current.assertions) : undefined;
  const sourced = (test.sources?.length ?? 0) > 0 || (test.draft?.sourceCount ?? 0) > 0;

  async function discardEditOf() {
    setBusy(true);
    setError(null);
    try {
      await call('discardEdit', { testId: test.testId });
      onChange();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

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
      note={
        test.status === 'APPROVED'
          ? `rev ${String(test.revision)}${test.approvedAt ? `, approved ${dateLabel(test.approvedAt)}` : ''}`
          : 'Draft'
      }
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
      {canEdit && !editing && <DraftApproval test={test} onChange={onChange} />}
      {canEdit && editing && current && rows && (
        <CreateTestForm
          heading={isDraft ? 'Edit draft' : 'Edit test'}
          initial={{ title: test.title, procedure: current.procedure, rows, severity: test.severity }}
          titleLocked={!isDraft}
          canApprove={!sourced}
          submitLabel={isDraft ? 'Save draft' : 'Save edit'}
          save={(fields) =>
            call('reviseTest', { ...fields, testId: test.testId, title: fields.title || test.title })
          }
          onCancel={() => {
            setEditing(false);
          }}
          onCreated={() => {
            setEditing(false);
            onChange();
          }}
        />
      )}
      {canEdit && !editing && !confirming && rows && (
        <div className="bk-actions">
          <button
            type="button"
            onClick={() => {
              setEditing(true);
            }}
          >
            {pendingEdit ? 'Change edit' : 'Edit'}
          </button>
          {pendingEdit && (
            <button
              type="button"
              className="bk-button--subtle"
              disabled={busy}
              onClick={() => void discardEditOf()}
            >
              Discard edit
            </button>
          )}
        </div>
      )}
      {canEdit && !editing && !confirming && (
        <div className="bk-actions">
          <button
            type="button"
            className="bk-button--subtle"
            disabled={busy}
            onClick={() => {
              setConfirming(true);
            }}
          >
            {isDraft ? 'Discard draft' : 'Retire'}
          </button>
        </div>
      )}
      {canEdit && confirming && (
        <div className="bk-form bk-form--inset" role="group" aria-label="Confirm">
          <p className="bk-plain">
            {isDraft
              ? 'Discard this draft? It has never run, and it cannot be brought back.'
              : 'Retire this test? It stops running on new versions and leaves this list. Its past results stay in the history, but it cannot be brought back.'}
          </p>
          <div className="bk-actions">
            <button
              type="button"
              className="bk-button--primary"
              disabled={busy}
              onClick={() => void retire()}
            >
              {busy ? 'Working…' : isDraft ? 'Discard draft' : 'Retire test'}
            </button>
            <button
              type="button"
              className="bk-button--subtle"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
              }}
            >
              Keep it
            </button>
          </div>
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

/** How often, and how many times, the dialog looks again while a result is on its way. */
const AUTO_POLL_MS = 4000;
const AUTO_POLLS = 10;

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
  const [suggesting, setSuggesting] = useState(false);
  /** Whether the dialog is checking the viewed version by itself. */
  const [checking, setChecking] = useState(false);
  /** Manage tests: open when the person opens it; by default only when there are no tests. */
  const [manageOpen, setManageOpen] = useState<boolean | null>(null);
  const manageRef = useRef<HTMLDetailsElement>(null);
  const autoChecked = useRef(false);
  const polls = useRef(0);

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

  // A version without results is checked as soon as the dialog opens, then the dialog refreshes
  // itself until the result is there, so nobody waits on "pending" or has to press Run now.
  useEffect(() => {
    if (!loaded) return undefined;
    if (!awaitingResult(loaded.report.state)) {
      setChecking(false);
      return undefined;
    }
    if (!autoChecked.current) {
      autoChecked.current = true;
      setChecking(true);
      call<{ kind: string }>('runNow')
        .then((outcome) => {
          if (outcome.kind === 'UNAVAILABLE') setNotice(RUN_NOTICE.UNAVAILABLE ?? null);
          // The check finished; look twice more in case the stored result lags. When the call
          // fails instead, keep looking: the page event or the hourly check may still land.
          polls.current = AUTO_POLLS - 2;
        })
        .catch(() => undefined)
        .finally(load);
      return undefined;
    }
    if (polls.current >= AUTO_POLLS) {
      setChecking(false);
      return undefined;
    }
    const timer = setTimeout(() => {
      polls.current += 1;
      load();
    }, AUTO_POLL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [loaded, load]);

  async function runNow() {
    polls.current = 0;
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
  const waiting = draftsToApprove(state);
  const problem = setupProblem(state);
  const overall: Status = !run ? 'none' : !run.current ? 'pending' : first ? resultStatus(first) : 'pass';
  const reviewDrafts = () => {
    setManageOpen(true);
    manageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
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
          status={checking ? 'pending' : overall}
          size="medium"
          label={
            checking
              ? 'Checking…'
              : run
                ? `${String(run.summary.pass)}/${String(run.summary.total)} passing`
                : 'No results yet'
          }
        />
        <p className="bk-summary__sentence" aria-live="polite">
          {checking ? 'Checking the version you are viewing. This updates by itself.' : headline(state)}
        </p>
        {run && <CoverageStrip segments={coverageSegments(state)} />}
      </div>
      {problem && (
        <EmptyState title={problem.title} tone="error">
          <ol className="bk-steps">
            {problem.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </EmptyState>
      )}
      {waiting.length > 0 && (
        <p className="bk-notice" role="status">
          <StatusLight status="pending" />
          <span>
            {waiting.length} draft{waiting.length === 1 ? '' : 's'} waiting for your approval. Only approved
            tests run.{' '}
            <button type="button" className="bk-link" onClick={reviewDrafts}>
              Review {waiting.length === 1 ? 'it' : 'them'}
            </button>
          </span>
        </p>
      )}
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
      {state.tests.some((t) => t.status === 'APPROVED') && (
        <Alerts suggestedProject={projectOf(state.tests.find((t) => t.sources)?.sources)} />
      )}
      <details
        ref={manageRef}
        className="bk-disclosure"
        open={manageOpen ?? state.tests.length === 0}
        onToggle={(e) => {
          setManageOpen(e.currentTarget.open);
        }}
      >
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
          {waiting.length > 1 && <ApproveAll drafts={waiting} onChange={load} />}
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
                canApprove
                onCancel={() => {
                  setCreating(false);
                }}
                onCreated={() => {
                  setCreating(false);
                  load();
                }}
              />
            ) : suggesting ? (
              <PageSuggestions
                onClose={() => {
                  setSuggesting(false);
                }}
                onSaved={() => {
                  setSuggesting(false);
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
                <button
                  type="button"
                  className="bk-button--subtle"
                  onClick={() => {
                    setSuggesting(true);
                  }}
                >
                  Suggest tests from this page
                </button>
              </div>
            ))}
        </div>
      </details>
      <p className="bk-footnote">Evaluator {state.evaluatorVersion}</p>
    </PanelShell>
  );
}
