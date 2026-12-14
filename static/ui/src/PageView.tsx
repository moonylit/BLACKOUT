import { useCallback, useEffect, useState } from 'react';
import type { PageReport, PageState, ResultView, TestView } from '../../../src/domain/records';
import { describeAssertion } from '../../../src/domain/assertionText';
import type { TestResult } from '../../../src/domain/schemas';
import { call, messageOf } from './api';
import { CreateTestForm } from './CreateTestForm';
import { Remediation } from './Remediation';
import { askRovo, useRovoEnabled } from './rovoAgent';
import { PanelShell } from './ui/PanelShell';

// Byline view: latest run, Run now, the page's tests, drafts and approval.

const OUTCOME_LABEL: Record<TestResult['outcome'], string> = {
  PASS: 'PASS',
  FAIL: 'FAIL',
  REVIEW_REQUIRED: 'REVIEW REQUIRED',
};

/** What Run now did, when the result alone would not show it. */
const RUN_NOTICE: Readonly<Record<string, string>> = {
  EXISTING: 'This page version was already tested with the current tests; showing that result.',
  SUPERSEDED: 'A newer run already covers this page.',
  SKIPPED: 'Nothing to run: this page has no approved tests, or its content cannot be evaluated.',
  UNAVAILABLE:
    'BLACKOUT could not read this page as the app. Check that the app can view this space and page.',
};

/** The project of an issue key such as BLK-2, or empty. */
const projectOf = (keys: readonly string[] | undefined): string => keys?.[0]?.split('-')[0] ?? '';

function attributionText(result: ResultView): string | null {
  const a = result.attribution;
  if (!a) return null;
  return a.status === 'VERIFIED'
    ? `Changed in page version ${String(a.version)}.`
    : `Changed after version ${String(a.afterVersion)}, by version ${String(a.byVersion)} (not verified).`;
}

interface ResultProps {
  readonly result: ResultView;
  readonly title: string;
  readonly canRemediate: boolean;
  readonly suggestedProject: string;
  readonly onChange: () => void;
}

function ResultItem({ result, title, canRemediate, suggestedProject, onChange }: ResultProps) {
  const attribution = attributionText(result);
  return (
    <li>
      <details>
        <summary>
          <strong>{OUTCOME_LABEL[result.outcome]}</strong> {title}{' '}
          <small>({result.transition.replace('_', ' ')})</small>
          {result.remediation?.issueKey && <small> · Jira {result.remediation.issueKey}</small>}
        </summary>
        <Remediation
          result={result}
          canCreate={canRemediate}
          suggestedProject={suggestedProject}
          onCreated={onChange}
        />
        <p>{result.explanation}</p>
        {attribution && <p>{attribution}</p>}
        {result.lastPassingVersion !== undefined && (
          <p>Last passed on version {result.lastPassingVersion}.</p>
        )}
        <ul>
          {result.assertions.map((a) => (
            <li key={a.id}>
              {a.id}: {OUTCOME_LABEL[a.outcome]} ({a.reason}){a.detail ? `: ${a.detail}` : ''}
              {a.matched.map((ref) => (
                <blockquote key={`m${ref.blockId}`}>
                  {ref.section && <small>{ref.section}: </small>}
                  {ref.snippet}
                </blockquote>
              ))}
              {a.negated.map((ref) => (
                <blockquote key={`n${ref.blockId}`}>
                  <small>Prohibited: </small>
                  {ref.snippet}
                </blockquote>
              ))}
            </li>
          ))}
        </ul>
      </details>
    </li>
  );
}

function TestItem({ test, canEdit, onChange }: { test: TestView; canEdit: boolean; onChange: () => void }) {
  const [confirm, setConfirm] = useState(false);
  const [confirmIncident, setConfirmIncident] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const sourced = (test.draft?.sourceCount ?? 0) > 0;

  async function act(name: 'approveTest' | 'retireTest') {
    setBusy(true);
    setError(null);
    try {
      await call(
        name,
        name === 'approveTest'
          ? {
              testId: test.testId,
              publishToPageAudience: confirm,
              ...(sourced ? { publishIncidentContent: confirmIncident } : {}),
            }
          : { testId: test.testId },
      );
      onChange();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <li>
      <strong>{test.title}</strong>{' '}
      <small>{test.status === 'APPROVED' ? `approved, revision ${String(test.revision)}` : 'draft'}</small>
      {test.sources && <small> · from incident {test.sources.join(', ')}</small>}
      {test.procedure && <p>{test.procedure}</p>}
      {test.draft && canEdit && (
        <div>
          <p>Pending draft: {test.draft.procedure}</p>
          <p>Approving publishes exactly these checks:</p>
          <ul>
            {test.draft.assertions.map((a) => (
              <li key={a.id}>{describeAssertion(a)}</li>
            ))}
          </ul>
          <label>
            <input
              type="checkbox"
              checked={confirm}
              onChange={(e) => {
                setConfirm(e.target.checked);
              }}
            />{' '}
            Publish this test's title, procedure and checks to everyone who can view this page
          </label>
          {sourced && (
            <label>
              <input
                type="checkbox"
                checked={confirmIncident}
                onChange={(e) => {
                  setConfirmIncident(e.target.checked);
                }}
              />{' '}
              This test was derived from {test.draft.sourceCount} incident(s). Publish that content to the
              page audience too
            </label>
          )}
          <button
            type="button"
            disabled={!confirm || (sourced && !confirmIncident) || busy}
            onClick={() => void act('approveTest')}
          >
            Approve
          </button>
        </div>
      )}
      {canEdit && (
        <button type="button" disabled={busy} onClick={() => void act('retireTest')}>
          Retire
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </li>
  );
}

export function PageView() {
  const [state, setState] = useState<PageState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const rovoEnabled = useRovoEnabled();

  const load = useCallback(() => {
    call<PageReport>('getPageState')
      .then((report) => {
        setState(report.state);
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

  if (!state)
    return (
      <PanelShell context="dialog" title="Runbook tests">
        {error ? <p role="alert">{error}</p> : <p>Loading…</p>}
      </PanelShell>
    );
  const titles = new Map(state.tests.map((t) => [t.testId, t.title]));
  const sources = new Map(state.tests.map((t) => [t.testId, t.sources]));
  const run = state.latestRun;
  return (
    <PanelShell context="dialog" title="Runbook tests">
      {error && <p role="alert">{error}</p>}
      {state.runbook?.status && state.runbook.status !== 'ACTIVE' && (
        <p role="status">Runbook status: {state.runbook.status}</p>
      )}
      {run ? (
        <section aria-label="Latest run">
          <p>
            Version {run.pageVersion}: {run.summary.pass} passed, {run.summary.fail} failed,{' '}
            {run.summary.review} need review
            {run.summary.regressions > 0 ? `, ${String(run.summary.regressions)} regressed` : ''}.{' '}
            {run.trigger.replace('_', ' ')} run, {new Date(run.finishedAt).toLocaleString()}.
          </p>
          {!run.current && (
            <p role="status">
              These results are from before the latest change to the tests or the page. A new run is pending.
            </p>
          )}
          {run.warnings.includes('UNEVALUATED_INCLUDED_CONTENT') && (
            <p role="status">This page includes content from other pages that was not checked.</p>
          )}
          {run.warnings.includes('EVIDENCE_TRIMMED') && (
            <p role="status">Some evidence was shortened to fit storage limits.</p>
          )}
          <ul>
            {run.results.map((r) => (
              <ResultItem
                key={r.testId}
                result={r}
                title={titles.get(r.testId) ?? 'Retired test'}
                canRemediate={state.canEdit && run.current}
                suggestedProject={projectOf(sources.get(r.testId))}
                onChange={load}
              />
            ))}
          </ul>
        </section>
      ) : (
        <p>No runs yet.</p>
      )}
      <button type="button" onClick={() => void runNow()} disabled={running}>
        {running ? 'Running…' : 'Run now'}
      </button>
      {rovoEnabled && run && (
        <>
          {' '}
          <button
            type="button"
            onClick={() => {
              askRovo(`Explain the BLACKOUT results for runbook ${state.pageId}.`);
            }}
          >
            Ask Rovo
          </button>
        </>
      )}
      {notice && <p role="status">{notice}</p>}
      <section aria-label="Tests">
        <h2>Tests</h2>
        {state.tests.length === 0 && <p>No tests for this page yet.</p>}
        <ul>
          {state.tests.map((t) => (
            <TestItem key={t.testId} test={t} canEdit={state.canEdit} onChange={load} />
          ))}
        </ul>
        {state.canEdit &&
          (creating ? (
            <CreateTestForm
              onCreated={() => {
                setCreating(false);
                load();
              }}
            />
          ) : (
            <button
              type="button"
              onClick={() => {
                setCreating(true);
              }}
            >
              New test
            </button>
          ))}
      </section>
      <footer>
        <small>Evaluator {state.evaluatorVersion}</small>
      </footer>
    </PanelShell>
  );
}
