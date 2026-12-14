import { useState } from 'react';
import type { RemediationView, ResultView } from '../../../src/domain/records';
import { call, messageOf } from './api';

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

  if (result.remediation) return <p role="status">{statusText(result.remediation)}</p>;
  const regressed = result.outcome === 'FAIL' && result.lastPassingVersion !== undefined;
  if (!canCreate || !regressed) return null;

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
    <div>
      <label>
        Jira project key{' '}
        <input
          value={projectKey}
          maxLength={20}
          onChange={(e) => {
            setProjectKey(e.target.value.trim().toUpperCase());
          }}
        />
      </label>
      <label>
        <input
          type="checkbox"
          checked={confirm}
          onChange={(e) => {
            setConfirm(e.target.checked);
          }}
        />{' '}
        Share this test's title, procedure and failed checks with everyone who can view issues in this project
      </label>
      <p>
        <small>
          The ticket links to this page version and recommends a correction. It contains no page text and no
          incident content, and BLACKOUT never closes it.
        </small>
      </p>
      <button
        type="button"
        disabled={busy || !confirm || !PROJECT_KEY.test(projectKey)}
        onClick={() => void create()}
      >
        {busy ? 'Creating…' : 'Create remediation'}
      </button>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
