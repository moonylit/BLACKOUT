import { useState } from 'react';
import type { RemediationView, ResultView } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { StatusLight } from './ui/StatusLight';

// The Jira ticket of a confirmed regression: its status, or the button that creates it. The server
// revalidates everything; this only mirrors when the button makes sense.

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,19}$/;

function statusText(view: RemediationView): string {
  const ticket = view.issueKey ? `Jira ticket ${view.issueKey}` : 'A Jira ticket you cannot view';
  switch (view.status) {
    case 'PENDING':
      return 'A Jira ticket is being created for this regression. Reload in a moment.';
    case 'UNCONFIRMED':
      return 'An earlier attempt to create the Jira ticket did not finish. Only the person who started it can retry, so that no duplicate is created.';
    case 'OPEN':
      return `${ticket} is open for this regression.`;
    case 'RESOLVED':
      return `Resolved in BLACKOUT: the test passes again on page version ${String(view.resolvedVersion ?? '?')}. ${ticket} was left for its owner to close.`;
  }
}

interface Props {
  readonly result: ResultView;
  /** The user may edit the page and the results are for the version being viewed. */
  readonly canCreate: boolean;
  /** Project of the test's first source incident, as a starting point. */
  readonly suggestedProject: string;
  readonly onCreated: () => void;
}

export function Remediation({ result, canCreate, suggestedProject, onCreated }: Props) {
  const [projectKey, setProjectKey] = useState(suggestedProject);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const view = result.remediation;
  if (view) {
    return (
      <p className="bk-remediation" role="status">
        <StatusLight status={view.status === 'RESOLVED' ? 'pass' : 'remediation'} />
        <span>{statusText(view)}</span>
      </p>
    );
  }
  const regressed = result.outcome === 'FAIL' && result.lastPassingVersion !== undefined;
  if (!canCreate || !regressed) return null;
  if (!open) {
    return (
      <div className="bk-actions">
        <button
          type="button"
          onClick={() => {
            setOpen(true);
          }}
        >
          Create remediation ticket
        </button>
      </div>
    );
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      await call('createRemediation', { testId: result.testId, projectKey, shareWithProject: confirm });
      onCreated();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="bk-form bk-form--inset">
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
          Share this test&apos;s title, procedure and failed checks with everyone who can view issues in this
          project
        </span>
      </label>
      <p className="bk-muted">
        The ticket links to this page version and recommends a correction. It contains no page text and no
        incident content, and BLACKOUT never closes it.
      </p>
      <div className="bk-actions">
        <button
          type="button"
          className="bk-button--primary"
          disabled={busy || !confirm || !PROJECT_KEY.test(projectKey)}
          onClick={() => void create()}
        >
          {busy ? 'Creating…' : 'Create remediation'}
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
