import { router } from '@forge/bridge';
import { useEffect, useState } from 'react';
import type { IncidentListItem } from '../../../src/domain/incidents';
import type { RunbookListItem } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { PanelShell } from './ui/PanelShell';

// Global page: runbooks the user can view, with their latest health, and the resolved incidents
// tests can be made from.

interface DemoResult {
  readonly created: readonly string[];
  readonly existing: number;
  readonly unresolved: readonly string[];
}

function demoMessage(result: DemoResult): string {
  const parts = [
    result.created.length > 0 ? `Created ${result.created.join(', ')}.` : 'No new incidents were needed.',
    `${String(result.existing)} already existed.`,
  ];
  if (result.unresolved.length > 0) {
    parts.push(`Resolve ${result.unresolved.join(', ')} by hand: the workflow has no transition to Done.`);
  }
  return parts.join(' ');
}

/** Resolved incidents of a project, opened in Jira to make tests from them. */
function Incidents() {
  const [projectKey, setProjectKey] = useState('BLK');
  const [items, setItems] = useState<IncidentListItem[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const list = () =>
    run(async () => {
      setItems(await call<IncidentListItem[]>('listIncidents', { projectKey }));
    });
  const createDemo = () =>
    run(async () => {
      setMessage(demoMessage(await call<DemoResult>('createDemoIncidents', { projectKey })));
      setItems(await call<IncidentListItem[]>('listIncidents', { projectKey }));
    });

  return (
    <section>
      <h2>Resolved incidents</h2>
      <p>Open a resolved incident and use the BLACKOUT panel to turn its recovery steps into tests.</p>
      <label>
        Jira project key{' '}
        <input
          value={projectKey}
          onChange={(e) => {
            setProjectKey(e.target.value.toUpperCase());
          }}
          size={10}
        />
      </label>{' '}
      <button type="button" disabled={busy} onClick={() => void list()}>
        Show incidents
      </button>{' '}
      <button type="button" disabled={busy} onClick={() => void createDemo()}>
        Create demo incidents
      </button>
      {message && <p role="status">{message}</p>}
      {items &&
        (items.length === 0 ? (
          <p>No resolved incidents in {projectKey}.</p>
        ) : (
          <ul>
            {items.map((i) => (
              <li key={i.issueKey}>
                <a
                  href="#"
                  onClick={(e) => {
                    e.preventDefault();
                    void router.open(`/browse/${i.issueKey}`);
                  }}
                >
                  {i.issueKey}
                </a>{' '}
                {i.summary}
              </li>
            ))}
          </ul>
        ))}
    </section>
  );
}

export function Overview() {
  const [items, setItems] = useState<RunbookListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    call<RunbookListItem[]>('listRunbooks')
      .then(setItems)
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, []);

  if (error || !items)
    return (
      <PanelShell context="page" title="Runbooks">
        {error ? <p role="alert">{error}</p> : <p>Loading…</p>}
      </PanelShell>
    );
  return (
    <PanelShell context="page" title="Runbooks">
      {items.length === 0 ? (
        <p>No runbooks with tests yet. Open a runbook page and add a test from the BLACKOUT byline.</p>
      ) : (
        <div className="bk-scroll-x">
          <table>
            <thead>
              <tr>
                <th>Runbook</th>
                <th>Status</th>
                <th>Passed</th>
                <th>Failed</th>
                <th>Review</th>
              </tr>
            </thead>
            <tbody>
              {items.map((r) => (
                <tr key={r.pageId}>
                  <td>{r.title}</td>
                  <td>{r.status}</td>
                  <td>{r.health.pass}</td>
                  <td>{r.health.fail}</td>
                  <td>{r.health.review}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Incidents />
    </PanelShell>
  );
}
