import { router, rovo } from '@forge/bridge';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { describeAssertion } from '../../../src/domain/assertionText';
import type { Candidate, IncidentView } from '../../../src/domain/incidents';
import type { RunbookListItem } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { CreateTestForm, type TestFields } from './CreateTestForm';
import { rowFromProposal } from './testForm';

// Jira issue panel (ARCHITECTURE §7.4): the incident's recovery steps become draft tests for a
// runbook. Drafts are approved on the runbook page with the existing approval flow.

const AGENT = { type: 'forge', agentKey: 'blackout-agent', agentName: 'BLACKOUT' } as const;
const MAX_TITLE = 120;
const MAX_PROCEDURE = 1000;

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;

function Steps({
  candidates,
  chosen,
  toggle,
}: {
  candidates: readonly Candidate[];
  chosen: ReadonlySet<string>;
  toggle: (id: string) => void;
}) {
  return (
    <fieldset>
      <legend>Recovery steps found in this incident</legend>
      {candidates.map((c) => (
        <label key={c.id} style={{ display: 'block', marginBottom: 8 }}>
          <input
            type="checkbox"
            checked={chosen.has(c.id)}
            onChange={() => {
              toggle(c.id);
            }}
          />{' '}
          <q>{c.excerpt}</q>
          <br />
          <small>
            From the {c.field}. Proposed check: {describeAssertion(c.proposal)}
          </small>
        </label>
      ))}
    </fieldset>
  );
}

function RunbookChoice({ value, onChange }: { value: string; onChange: (pageId: string) => void }) {
  const [runbooks, setRunbooks] = useState<RunbookListItem[]>([]);
  useEffect(() => {
    // Listing is a convenience; a page link always works.
    call<RunbookListItem[]>('listRunbooks')
      .then(setRunbooks)
      .catch(() => {
        setRunbooks([]);
      });
  }, []);
  return (
    <fieldset>
      <legend>Runbook</legend>
      {runbooks.length > 0 && (
        <label>
          Existing runbook{' '}
          <select
            value={runbooks.some((r) => r.pageId === value) ? value : ''}
            onChange={(e) => {
              onChange(e.target.value);
            }}
          >
            <option value="">Choose…</option>
            {runbooks.map((r) => (
              <option key={r.pageId} value={r.pageId}>
                {r.title}
              </option>
            ))}
          </select>
        </label>
      )}
      <label style={{ display: 'block' }}>
        Confluence page link or ID{' '}
        <input
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
          }}
          required
          size={40}
        />
      </label>
    </fieldset>
  );
}

function LinkedTests({ view }: { view: IncidentView }) {
  if (view.tests.length === 0) return null;
  return (
    <section>
      <h3>Tests from this incident</h3>
      <ul>
        {view.tests.map((t) => (
          <li key={t.testId}>
            {t.title} <small>({t.status.toLowerCase()})</small> in{' '}
            <a
              href="#"
              onClick={(e) => {
                e.preventDefault();
                void router.open(`/wiki/pages/viewpage.action?pageId=${t.pageId}`);
              }}
            >
              {t.pageTitle}
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function IncidentPanel() {
  const [view, setView] = useState<IncidentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [pageId, setPageId] = useState('');
  const [saved, setSaved] = useState<string | null>(null);
  const [rovoEnabled, setRovoEnabled] = useState(false);

  const load = useCallback(() => {
    call<IncidentView>('getIncident')
      .then((v) => {
        setView(v);
        setChosen(new Set(v.candidates.map((c) => c.id)));
      })
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, []);

  useEffect(() => {
    load();
    rovo
      .isEnabled()
      .then(setRovoEnabled)
      .catch(() => {
        setRovoEnabled(false);
      });
  }, [load]);

  const selected = useMemo(() => view?.candidates.filter((c) => chosen.has(c.id)) ?? [], [view, chosen]);
  const initial = useMemo(
    () => ({
      title: clip(view ? `Recovery: ${view.summary}` : '', MAX_TITLE),
      procedure: clip(selected.map((c) => c.excerpt).join(' '), MAX_PROCEDURE),
      rows: selected.slice(0, 10).map((c, i) => rowFromProposal(c.proposal, i + 1)),
    }),
    [view, selected],
  );

  if (error) return <p role="alert">{error}</p>;
  if (!view) return <p>Loading…</p>;

  const toggle = (id: string) => {
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const save = async (fields: TestFields) => {
    const created = await call<{ testId: string; pageId: string }>('createIncidentTest', {
      ...fields,
      pageId,
      candidateIds: selected.map((c) => c.id),
    });
    setSaved(created.pageId);
  };

  return (
    <main>
      <p>
        <strong>{view.issueKey}</strong> {view.summary} <small>({view.status})</small>
      </p>
      {!view.resolved ? (
        <p role="status">BLACKOUT proposes tests from resolved incidents. Resolve this incident first.</p>
      ) : view.candidates.length === 0 ? (
        <p role="status">
          No recovery steps found. Document them under a heading such as “Resolution” or “Recovery”, or in a
          comment that starts with “Recovery:”, then reload.
        </p>
      ) : (
        <>
          <Steps candidates={view.candidates} chosen={chosen} toggle={toggle} />
          <RunbookChoice value={pageId} onChange={setPageId} />
          {rovoEnabled && (
            <p>
              <button
                type="button"
                onClick={() =>
                  void rovo.open({
                    ...AGENT,
                    prompt: `Propose regression tests from incident ${view.issueKey}${pageId ? ` for the runbook ${pageId}` : ''}.`,
                  })
                }
              >
                Propose with Rovo
              </button>{' '}
              <small>Rovo saves drafts too; you review them the same way.</small>
            </p>
          )}
          {selected.length === 0 ? (
            <p>Select at least one recovery step.</p>
          ) : (
            <CreateTestForm
              key={[...chosen].sort().join(',')}
              heading="Draft test from this incident"
              initial={initial}
              save={save}
              onCreated={load}
            />
          )}
          {saved && (
            <p role="status">
              Saved as a draft. Approve it on the{' '}
              <a
                href="#"
                onClick={(e) => {
                  e.preventDefault();
                  void router.open(`/wiki/pages/viewpage.action?pageId=${saved}`);
                }}
              >
                runbook page
              </a>{' '}
              from the BLACKOUT byline; it runs once approved.
            </p>
          )}
        </>
      )}
      <LinkedTests view={view} />
    </main>
  );
}
