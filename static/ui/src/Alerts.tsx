import { useCallback, useEffect, useState } from 'react';
import type { AlertFailure, AlertsView } from '../../../src/domain/alerts';
import { call, messageOf } from './api';
import { StatusLight } from './ui/StatusLight';

// Break alerts (D-038): with them on, a confirmed regression opens its Jira ticket by itself and
// the people who approved and created the test watch it. Editors turn them on per runbook.

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,19}$/;

function failureText(failure: AlertFailure, projectKey: string): string {
  switch (failure.reason) {
    case 'NO_PROJECT_ACCESS':
      return `The last automatic ticket was not created: BLACKOUT cannot create issues in ${projectKey}. A Jira admin can give the app the Create issues permission there. Until then, use Create remediation ticket on the failing test.`;
    case 'CREATE_FAILED':
      return 'Jira refused the last automatic ticket. Use Create remediation ticket on the failing test.';
    case 'WATCHERS_FAILED':
      return 'The last ticket was opened, but Jira did not let BLACKOUT add its watchers, so nobody may have been emailed. Watch it in Jira, or ask a Jira admin to let the app manage watchers.';
  }
}

interface Props {
  /** The runbook, when shown outside its page; the byline dialog uses the page it is open on. */
  readonly pageId?: string;
  /** A suggested project, such as the one the test's incident came from. */
  readonly suggestedProject?: string;
}

export function Alerts({ pageId, suggestedProject = '' }: Props) {
  const [view, setView] = useState<AlertsView | null>(null);
  const [editing, setEditing] = useState(false);
  const [projectKey, setProjectKey] = useState(suggestedProject);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const target = pageId ? { pageId } : {};

  const load = useCallback(() => {
    call<AlertsView>('getAlerts', pageId ? { pageId } : {})
      .then(setView)
      .catch(() => {
        setView(null);
      });
  }, [pageId]);
  useEffect(load, [load]);

  async function save(enabled: boolean) {
    setBusy(true);
    setError(null);
    try {
      const next = await call<AlertsView>(
        'setAlerts',
        enabled
          ? { ...target, enabled: true, projectKey, shareWithProject: confirm }
          : { ...target, enabled: false },
      );
      setView(next);
      setEditing(false);
      setConfirm(false);
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  if (!view) return null;
  if (view.enabled) {
    return (
      <section className="bk-alerts" aria-label="Break alerts">
        <p className="bk-notice">
          <StatusLight status="remediation" />
          <span>
            Alerts on: when an approved test breaks, BLACKOUT opens a ticket in <code>{view.projectKey}</code>{' '}
            and adds the people who approved and created the test as watchers.
          </span>
        </p>
        {view.lastFailure && view.projectKey && (
          <p role="alert" className="bk-error">
            {failureText(view.lastFailure, view.projectKey)}
          </p>
        )}
        {view.canChange && (
          <div className="bk-actions">
            <button
              type="button"
              className="bk-button--subtle"
              disabled={busy}
              onClick={() => void save(false)}
            >
              {busy ? 'Turning off…' : 'Turn off alerts'}
            </button>
          </div>
        )}
        {error && (
          <p role="alert" className="bk-error">
            {error}
          </p>
        )}
      </section>
    );
  }
  if (!view.canChange) return null;
  if (!editing) {
    return (
      <div className="bk-actions">
        <button
          type="button"
          onClick={() => {
            setEditing(true);
          }}
        >
          Alert me when a test breaks
        </button>
      </div>
    );
  }
  return (
    <div className="bk-form bk-form--inset" role="group" aria-label="Break alerts">
      <p className="bk-plain">
        When an approved test on this page breaks, BLACKOUT opens its remediation ticket in Jira by itself, as
        the app, and adds the people who approved and created the test as watchers, so Jira emails them.
      </p>
      <label className="bk-field bk-field--short">
        Jira project key
        <input
          value={projectKey}
          maxLength={20}
          className="bk-mono"
          onChange={(e) => {
            setProjectKey(e.target.value.trim().toUpperCase());
          }}
        />
      </label>
      <label className="bk-confirm">
        <input
          type="checkbox"
          checked={confirm}
          onChange={(e) => {
            setConfirm(e.target.checked);
          }}
        />
        <span>
          Share each failing test&apos;s title, procedure and failed checks with everyone who can view issues
          in this project
        </span>
      </label>
      <div className="bk-actions">
        <button
          type="button"
          className="bk-button--primary"
          disabled={busy || !confirm || !PROJECT_KEY.test(projectKey)}
          onClick={() => void save(true)}
        >
          {busy ? 'Checking…' : 'Turn on alerts'}
        </button>
        <button
          type="button"
          className="bk-button--subtle"
          onClick={() => {
            setEditing(false);
          }}
        >
          Cancel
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
