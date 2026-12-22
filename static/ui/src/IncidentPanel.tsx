import { router } from '@forge/bridge';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { pageIdFrom, type Candidate, type IncidentView } from '../../../src/domain/incidents';
import type { ChecksPreview, RunbookListItem } from '../../../src/domain/records';
import type { Assertion } from '../../../src/domain/schemas';
import { call, messageOf } from './api';
import { browserStore, loadDismissed, saveDismissed } from './dismissedSteps';
import { CreateTestForm, type TestFields } from './CreateTestForm';
import { requirementText } from './report/model';
import { RovoAsk } from './RovoAsk';
import { rowFromProposal, toAssertions } from './testForm';
import { EmptyState, Skeleton } from './ui/EmptyState';
import { EvidenceQuote } from './ui/EvidenceQuote';
import { PanelShell } from './ui/PanelShell';
import { StatusLight } from './ui/StatusLight';

// Jira issue panel (ARCHITECTURE §7.4): each recovery step found in the incident is reviewed on
// its own card and saved as a draft test for a runbook. Drafts are approved on the runbook page
// with the existing approval flow; nothing here approves or runs a test.

const MAX_TITLE = 120;
const MAX_PROCEDURE = 1000;
const MAX_CHECKS = 10;
const PREVIEW_DELAY_MS = 600;

const clip = (text: string, max: number): string =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`;
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** A short title for a test made from one step. */
function titleOf(p: Assertion): string {
  switch (p.kind) {
    case 'action':
      return capital(p.phrase);
    case 'command':
      return `Run ${p.command}`;
    case 'threshold':
      return `${capital(p.subject)} ${p.comparator} ${String(p.value)} ${p.unit}`;
    case 'configKey':
      return `Set ${p.key}${p.value === undefined ? '' : ` to ${p.value}`}`;
    case 'absent':
      return `Never ${p.match.kind === 'action' ? p.match.phrase : p.match.command}`;
    case 'order':
      return 'Order of recovery steps';
  }
}

/** The words of a step the check looks for, highlighted in the quote. */
function highlightOf(p: Assertion): string | undefined {
  switch (p.kind) {
    case 'action':
      return p.phrase;
    case 'command':
      return p.command;
    case 'threshold':
      return p.subject;
    case 'configKey':
      return p.key;
    default:
      return undefined;
  }
}

const pageLink = (pageId: string) => () => {
  void router.open(`/wiki/pages/viewpage.action?pageId=${pageId}`);
};

interface ChoiceProps {
  readonly value: string;
  readonly onChange: (page: string) => void;
  /** Confluence pages the incident links to, offered first. */
  readonly linked?: readonly { readonly pageId: string; readonly title: string }[] | undefined;
}

function RunbookChoice({ value, onChange, linked = [] }: ChoiceProps) {
  const [runbooks, setRunbooks] = useState<RunbookListItem[]>([]);
  useEffect(() => {
    // Listing is a convenience; a page link always works.
    call<RunbookListItem[]>('listRunbooks')
      .then(setRunbooks)
      .catch(() => {
        setRunbooks([]);
      });
  }, []);
  // With only one runbook, and no page linked in the incident, there is nothing to choose.
  const only = runbooks.length === 1 && linked.length === 0 ? runbooks[0]?.pageId : undefined;
  const others = runbooks.filter((r) => !linked.some((l) => l.pageId === r.pageId));
  const listed = [...linked, ...others];
  useEffect(() => {
    if (only && value === '') onChange(only);
  }, [only, value, onChange]);
  return (
    <fieldset className="bk-choice">
      <legend className="bk-caption">Runbook for the new tests</legend>
      <div className="bk-choice__fields">
        {listed.length > 0 && (
          <label className="bk-field">
            Existing runbook
            <select
              value={listed.some((r) => r.pageId === value) ? value : ''}
              onChange={(e) => {
                onChange(e.target.value);
              }}
            >
              <option value="">Choose…</option>
              {linked.length > 0 && (
                <optgroup label="Linked in this incident">
                  {linked.map((r) => (
                    <option key={r.pageId} value={r.pageId}>
                      {r.title}
                    </option>
                  ))}
                </optgroup>
              )}
              {others.length > 0 &&
                (linked.length > 0 ? (
                  <optgroup label="Runbooks with BLACKOUT tests">
                    {others.map((r) => (
                      <option key={r.pageId} value={r.pageId}>
                        {r.title}
                      </option>
                    ))}
                  </optgroup>
                ) : (
                  others.map((r) => (
                    <option key={r.pageId} value={r.pageId}>
                      {r.title}
                    </option>
                  ))
                ))}
            </select>
          </label>
        )}
        <label className="bk-field">
          Or a Confluence page link or ID
          <input
            value={value}
            onChange={(e) => {
              onChange(e.target.value);
            }}
            placeholder="https://…/wiki/spaces/…/pages/123"
          />
        </label>
      </div>
      {!pageIdFrom(value) && (
        <p className="bk-muted bk-flush">
          Choose a runbook to save drafts and see which steps it already covers.
        </p>
      )}
      {linked.some((l) => l.pageId === pageIdFrom(value)) && (
        <p className="bk-muted bk-flush">This page is linked in the incident.</p>
      )}
    </fieldset>
  );
}

interface StepPreview {
  /** The step is in the chosen runbook, on its current version. */
  readonly found: boolean;
  /** An approved test on that runbook already checks the same text. */
  readonly covered: boolean;
}

/** Whether each step is already in the chosen runbook, and already tested there. */
function useStepPreview(
  candidates: readonly Candidate[],
  page: string,
): ReadonlyMap<string, StepPreview> | null {
  const [found, setFound] = useState<ReadonlyMap<string, StepPreview> | null>(null);
  useEffect(() => {
    setFound(null);
    if (!pageIdFrom(page) || candidates.length === 0) return undefined;
    const shown = candidates.slice(0, MAX_CHECKS);
    const built = toAssertions(shown.map((c, i) => rowFromProposal(c.proposal, i + 1)));
    if (!built.ok) return undefined;
    let cancelled = false;
    const timer = setTimeout(() => {
      call<ChecksPreview | null>('previewChecks', { page, assertions: built.assertions })
        .then((preview) => {
          if (cancelled || !preview) return;
          setFound(
            new Map(
              shown.map((c, i) => [
                c.id,
                {
                  found: preview.checks[i]?.outcome === 'PASS',
                  covered: preview.checks[i]?.covered === true,
                },
              ]),
            ),
          );
        })
        .catch(() => undefined);
    }, PREVIEW_DELAY_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [candidates, page]);
  return found;
}

interface CardProps {
  readonly candidate: Candidate;
  readonly found: boolean | undefined;
  readonly canSave: boolean;
  readonly saved: 'DRAFT' | 'APPROVED' | undefined;
  readonly selected: boolean;
  readonly onSave: () => Promise<void>;
  readonly onEdit: () => void;
  readonly onDismiss: () => void;
  readonly onSelect: (selected: boolean) => void;
}

function ReviewCard({
  candidate,
  found,
  canSave,
  saved,
  selected,
  onSave,
  onEdit,
  onDismiss,
  onSelect,
}: CardProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await onSave();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <article className={`bk-review${saved ? ' is-saved' : ''}`}>
      <header className="bk-review__head">
        {saved === 'APPROVED' ? (
          <StatusLight status="pass" label="In an approved test" />
        ) : saved === 'DRAFT' ? (
          <StatusLight status="pending" label="Saved as draft" />
        ) : (
          <strong>To review</strong>
        )}
        <span className="bk-muted">
          Evidence from the incident {candidate.field === 'comment' ? 'comments' : 'description'}
        </span>
        {!saved && (
          <label className="bk-confirm bk-review__select">
            <input
              type="checkbox"
              checked={selected}
              onChange={(e) => {
                onSelect(e.target.checked);
              }}
            />
            <span>Combine</span>
          </label>
        )}
      </header>
      <EvidenceQuote text={candidate.excerpt} highlight={highlightOf(candidate.proposal)} />
      <p className="bk-review__check">
        <span className="bk-caption">Proposed check</span>
        <span>{requirementText(candidate.proposal)}</span>
      </p>
      {found !== undefined && (
        <StatusLight
          status={found ? 'pass' : 'gap'}
          label={found ? 'Preview: found in the runbook' : 'Preview: missing from the runbook'}
        />
      )}
      {!saved && (
        <div className="bk-actions">
          <button
            type="button"
            className="bk-button--primary"
            disabled={!canSave || busy}
            onClick={() => void save()}
          >
            {busy ? 'Saving…' : 'Save draft'}
          </button>
          <button type="button" onClick={onEdit}>
            Edit
          </button>
          <button type="button" className="bk-button--subtle" onClick={onDismiss}>
            Not this step
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
    </article>
  );
}

function LinkedTests({ view }: { view: IncidentView }) {
  if (view.tests.length === 0) return null;
  return (
    <section className="bk-section" aria-labelledby="bk-linked">
      <h2 id="bk-linked" className="bk-heading">
        Tests from this incident
      </h2>
      <ul className="bk-checks">
        {view.tests.map((t) => (
          <li key={t.testId} className="bk-check">
            <div className="bk-check__head">
              <StatusLight
                status={t.status === 'APPROVED' ? 'pass' : t.status === 'DRAFT' ? 'pending' : 'none'}
                label={t.status === 'APPROVED' ? 'Approved' : t.status === 'DRAFT' ? 'Draft' : 'Retired'}
              />
              <span className="bk-check__title">{t.title}</span>
              <button type="button" className="bk-link bk-check__note" onClick={pageLink(t.pageId)}>
                {t.pageTitle}
              </button>
              <code className="bk-check__id">{t.testId}</code>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Editing = { readonly ids: readonly string[] } | null;

export function IncidentPanel() {
  const [view, setView] = useState<IncidentView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [page, setPage] = useState('');
  /** Steps marked "Not this step"; kept in this browser per incident, so they stay hidden. */
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  /** The incident whose dismissed steps were read from the browser; saving waits for it. */
  const [restoredFor, setRestoredFor] = useState<string | null>(null);
  /** Steps saved in this panel since it opened; the server reports those saved before. */
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(new Set());
  const [savingAll, setSavingAll] = useState(false);
  const [saveAllError, setSaveAllError] = useState<string | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [editing, setEditing] = useState<Editing>(null);
  const [saved, setSaved] = useState<string | null>(null);

  const load = useCallback(() => {
    setError(null);
    call<IncidentView>('getIncident')
      .then(setView)
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, []);

  useEffect(load, [load]);

  const issueId = view?.issueId;
  const stepIds = useMemo(() => view?.candidates.map((c) => c.id) ?? [], [view]);
  useEffect(() => {
    if (issueId === undefined || restoredFor === issueId) return;
    setDismissed(loadDismissed(browserStore(), issueId, stepIds));
    setRestoredFor(issueId);
  }, [issueId, stepIds, restoredFor]);
  useEffect(() => {
    // Only after the saved steps were read, so the first render does not overwrite them.
    if (issueId === undefined || restoredFor !== issueId) return;
    saveDismissed(browserStore(), issueId, dismissed, stepIds);
  }, [issueId, dismissed, stepIds, restoredFor]);

  const visible = useMemo(
    () => view?.candidates.filter((c) => !dismissed.has(c.id)) ?? [],
    [view, dismissed],
  );
  const found = useStepPreview(visible, page);
  const pageId = pageIdFrom(page);
  // The runbook these tests went to before is the likely one again; otherwise a page the
  // incident links to.
  const usedPage = view?.tests.find((t) => t.status !== 'RETIRED')?.pageId ?? view?.linkedPages?.[0]?.pageId;
  useEffect(() => {
    if (usedPage) setPage((current) => (current === '' ? usedPage : current));
  }, [usedPage]);
  const savedAs = useMemo(() => {
    const statuses = new Map<string, 'DRAFT' | 'APPROVED'>(
      (view?.savedSteps ?? []).map((s) => [s.id, s.status] as const),
    );
    for (const id of savedIds) if (!statuses.has(id)) statuses.set(id, 'DRAFT');
    // A step an approved test on the chosen runbook already checks is not offered again.
    for (const [id, step] of found ?? []) if (step.covered) statuses.set(id, 'APPROVED');
    return statuses;
  }, [view, savedIds, found]);

  if (!view) {
    return (
      <PanelShell context="panel" title="Recovery steps from this incident">
        {error ? (
          <EmptyState
            title="The incident could not load"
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
          <Skeleton lines={5} />
        )}
      </PanelShell>
    );
  }

  const create = async (fields: TestFields, candidateIds: readonly string[]) => {
    const created = await call<{ testId: string; pageId: string }>('createIncidentTest', {
      ...fields,
      pageId: page,
      candidateIds,
    });
    setSaved(created.pageId);
    setSavedIds((current) => new Set([...current, ...candidateIds]));
    setSelected(new Set());
  };

  const saveOne = (c: Candidate) => {
    const built = toAssertions([rowFromProposal(c.proposal, 1)]);
    if (!built.ok) return Promise.reject(new Error(built.error));
    return create(
      {
        title: clip(titleOf(c.proposal), MAX_TITLE),
        procedure: clip(c.excerpt, MAX_PROCEDURE),
        assertions: built.assertions,
      },
      [c.id],
    ).then(load);
  };

  const editingIds = editing ? editing.ids : [];
  const chosen = view.candidates.filter((c) => editingIds.includes(c.id));
  const drafts = view.tests.filter((t) => t.status === 'DRAFT').length;
  const approved = view.tests.filter((t) => t.status === 'APPROVED').length;
  const unsaved = visible.filter((c) => !savedAs.has(c.id));
  const toReview = unsaved.length;

  /** Saves every step still to review as its own draft, as Save draft does one at a time. */
  const saveAll = async () => {
    setSavingAll(true);
    setSaveAllError(null);
    let failed = 0;
    for (const c of unsaved) {
      const built = toAssertions([rowFromProposal(c.proposal, 1)]);
      if (!built.ok) {
        failed += 1;
        continue;
      }
      try {
        await create(
          {
            title: clip(titleOf(c.proposal), MAX_TITLE),
            procedure: clip(c.excerpt, MAX_PROCEDURE),
            assertions: built.assertions,
          },
          [c.id],
        );
      } catch (e) {
        failed += 1;
        setSaveAllError(messageOf(e));
      }
    }
    if (failed > 0) {
      setSaveAllError((current) =>
        `${String(failed)} step${failed === 1 ? '' : 's'} not saved. ${current ?? ''}`.trim(),
      );
    }
    setSavingAll(false);
    load();
  };

  return (
    <PanelShell
      context="panel"
      title="Recovery steps from this incident"
      meta={`${view.issueKey}: ${view.summary}`}
      actions={
        view.resolved && view.candidates.length > 0 ? (
          <RovoAsk
            label="Propose with Rovo"
            prompt={`Analyze incident ${view.issueKey} and propose regression tests${pageId ? ` for the runbook ${pageId}` : ''}.`}
          />
        ) : undefined
      }
    >
      {!view.resolved ? (
        <EmptyState title="Resolve this incident first">
          <p>BLACKOUT proposes tests from resolved incidents, once the recovery is known.</p>
        </EmptyState>
      ) : view.candidates.length === 0 ? (
        <EmptyState title="No recovery steps found">
          <p>
            Document them under a heading such as “Resolution” or “Recovery”, or in a comment that starts with
            “Recovery:”, then reload.
          </p>
        </EmptyState>
      ) : (
        <>
          <p className="bk-counts">
            <strong>{toReview}</strong> to review, <strong>{drafts}</strong> draft{drafts === 1 ? '' : 's'},{' '}
            <strong>{approved}</strong> approved. Only approved tests run.
          </p>
          <RunbookChoice value={page} onChange={setPage} linked={view.linkedPages} />
          {toReview > 1 && (
            <div className="bk-actions">
              <button
                type="button"
                className="bk-button--primary"
                disabled={pageId === undefined || savingAll}
                onClick={() => void saveAll()}
              >
                {savingAll ? 'Saving…' : `Save all ${String(toReview)} as drafts`}
              </button>
              <span className="bk-muted">Each step becomes its own draft. Use Edit first to change one.</span>
            </div>
          )}
          {saveAllError && (
            <p role="alert" className="bk-error">
              {saveAllError}
            </p>
          )}
          <div className="bk-reviews">
            {visible.map((c) => (
              <ReviewCard
                key={c.id}
                candidate={c}
                found={found?.get(c.id)?.found}
                canSave={pageId !== undefined}
                saved={savedAs.get(c.id)}
                selected={selected.has(c.id)}
                onSave={() => saveOne(c)}
                onEdit={() => {
                  setEditing({ ids: [c.id] });
                }}
                onDismiss={() => {
                  setDismissed((current) => new Set([...current, c.id]));
                }}
                onSelect={(on) => {
                  setSelected((current) => {
                    const next = new Set(current);
                    if (on) next.add(c.id);
                    else next.delete(c.id);
                    return next;
                  });
                }}
              />
            ))}
          </div>
          {dismissed.size > 0 && (
            <button
              type="button"
              className="bk-link"
              onClick={() => {
                setDismissed(new Set());
              }}
            >
              Show {dismissed.size} hidden step{dismissed.size === 1 ? '' : 's'}
            </button>
          )}
          {selected.size > 1 && (
            <div className="bk-actions">
              <button
                type="button"
                onClick={() => {
                  setEditing({ ids: [...selected] });
                }}
              >
                Draft one test from {selected.size} steps
              </button>
            </div>
          )}
        </>
      )}
      {editing && (
        <CreateTestForm
          key={editing.ids.join(',')}
          heading={`Draft from ${String(chosen.length)} step${chosen.length === 1 ? '' : 's'}`}
          previewPage={pageId}
          initial={{
            title: clip(
              chosen.length === 1 && chosen[0] ? titleOf(chosen[0].proposal) : `Recovery: ${view.summary}`,
              MAX_TITLE,
            ),
            procedure: clip(chosen.map((c) => c.excerpt).join(' '), MAX_PROCEDURE),
            rows: chosen.slice(0, MAX_CHECKS).map((c, i) => rowFromProposal(c.proposal, i + 1)),
          }}
          save={(fields) => create(fields, editingIds)}
          onCancel={() => {
            setEditing(null);
          }}
          onCreated={() => {
            setEditing(null);
            load();
          }}
        />
      )}
      {saved && (
        <p role="status" className="bk-notice">
          <StatusLight status="pending" />
          <span>
            Saved as a draft. Approve it on the{' '}
            <button type="button" className="bk-link" onClick={pageLink(saved)}>
              runbook page
            </button>{' '}
            from the BLACKOUT byline; it runs once approved.
          </span>
        </p>
      )}
      <LinkedTests view={view} />
      <p className="bk-footnote">
        To write a test by hand,{' '}
        {pageId ? (
          <button type="button" className="bk-link" onClick={pageLink(pageId)}>
            open the runbook
          </button>
        ) : (
          'open the runbook'
        )}{' '}
        and use the BLACKOUT byline.
      </p>
    </PanelShell>
  );
}
