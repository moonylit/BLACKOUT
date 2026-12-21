import { useEffect, useRef, useState } from 'react';
import type { RemediationView, ResultView } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { openIssue } from './report/navigation';
import { AnchorChip } from './ui/AnchorChip';
import { StatusLight } from './ui/StatusLight';

// The Jira ticket of a confirmed regression: its status, or the button that creates it. The server
// revalidates everything; this only mirrors when the button makes sense.

const PROJECT_KEY = /^[A-Z][A-Z0-9_]{1,19}$/;

/** Where the ticket stands, with its key as a link to Jira when the user can view it. */
function StatusText({ view }: { readonly view: RemediationView }) {
  const key = view.issueKey;
  const ticket = key ? (
    <>
      Jira ticket{' '}
      <AnchorChip
        tone="remediation"
        onOpen={() => {
          openIssue(key);
        }}
        openLabel={`Open ${key} in Jira`}
      >
        {key}
      </AnchorChip>
    </>
  ) : (
    'A Jira ticket you cannot view'
  );
  switch (view.status) {
    case 'PENDING':
      return <>A Jira ticket is being created for this regression. This updates by itself.</>;
    case 'UNCONFIRMED':
      return (
        <>
          An earlier attempt to create the Jira ticket did not finish. Only the person who started it can
          retry, so that no duplicate is created.
        </>
      );
    case 'OPEN':
      return <>{ticket} is open for this regression.</>;
    case 'RESOLVED':
      return (
        <>
          Resolved in BLACKOUT: the test passes again on page version {String(view.resolvedVersion ?? '?')}.{' '}
          {ticket} was left for its owner to close.
        </>
      );
  }
}

/** How often, and how many times, a ticket being created is checked again. */
const PENDING_POLL_MS = 4000;
const PENDING_POLLS = 8;

interface Props {
  readonly result: ResultView;
  /** The user may edit the page and the results are for the version being viewed. */
  readonly canCreate: boolean;
  /** Project of the test's first source incident, as a starting point. */
  readonly suggestedProject: string;
  /** Reloads the results: after the ticket is created, and while it is being created. */
  readonly onCreated: () => void;
  /** The runbook, when the result is shown outside its page (the full report). */
  readonly pageId?: string;
}

export function Remediation({ result, canCreate, suggestedProject, onCreated, pageId }: Props) {
  const [projectKey, setProjectKey] = useState(suggestedProject);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const view = result.remediation;
  const polls = useRef(0);
  const pending = view?.status === 'PENDING';
  useEffect(() => {
    if (!pending || polls.current >= PENDING_POLLS) return undefined;
    const timer = setTimeout(() => {
      polls.current += 1;
      onCreated();
    }, PENDING_POLL_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [pending, onCreated, view]);
  if (view) {
    return (
      <p className="bk-remediation" role="status">
        <StatusLight status={view.status === 'RESOLVED' ? 'pass' : 'remediation'} />
        <span>
          <StatusText view={view} />
        </span>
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
      await call('createRemediation', {
        testId: result.testId,
        projectKey,
        shareWithProject: confirm,
        ...(pageId ? { pageId } : {}),
      });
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
          {busy ? 'Creating…' : 'Create remediation ticket'}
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
