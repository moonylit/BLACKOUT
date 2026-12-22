import { useEffect, useState } from 'react';
import type { PageSuggestions as Suggestions } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { EmptyState, Skeleton } from './ui/EmptyState';
import { EvidenceQuote } from './ui/EvidenceQuote';
import { StatusLight } from './ui/StatusLight';

// Tests suggested from this runbook page's own steps (D-038). The editor picks steps and saves
// them as drafts; each draft is approved with the usual confirmations before it runs.

interface Props {
  readonly onSaved: () => void;
  readonly onClose: () => void;
}

export function PageSuggestions({ onSaved, onClose }: Props) {
  const [result, setResult] = useState<Suggestions | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  /** Steps saved by an earlier attempt that then failed part-way; never saved twice. */
  const [savedIds, setSavedIds] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    call<Suggestions>('suggestPageTests')
      .then((found) => {
        setResult(found);
        setChosen(new Set(found.steps.filter((s) => !s.covered).map((s) => s.id)));
      })
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, []);

  async function save() {
    if (!result) return;
    setSaving(true);
    setSaveError(null);
    const done = new Set(savedIds);
    try {
      for (const step of result.steps.filter((s) => chosen.has(s.id) && !done.has(s.id))) {
        await call('createTest', { ...step.test, severity: 'HIGH' });
        done.add(step.id);
      }
      onSaved();
    } catch (e) {
      // Keep the panel open so the error is read; the saved drafts appear when it closes.
      setSavedIds(done);
      setSaveError(`${done.size > 0 ? `${String(done.size)} saved, then: ` : ''}${messageOf(e)}`);
    } finally {
      setSaving(false);
    }
  }

  const toggle = (id: string, on: boolean) => {
    setChosen((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  };

  const remaining = [...chosen].filter((id) => !savedIds.has(id)).length;
  return (
    <section className="bk-form bk-form--inset" aria-labelledby="bk-suggest">
      <h3 id="bk-suggest" className="bk-caption">
        Suggested from this page{result ? ` (version ${String(result.pageVersion)})` : ''}
      </h3>
      {error && (
        <p role="status" className="bk-muted">
          {error}
        </p>
      )}
      {!result && !error && <Skeleton lines={3} />}
      {result && result.steps.length === 0 && (
        <EmptyState title="No steps found">
          <p>
            BLACKOUT looks for steps under headings such as Recovery, Rollback, Failover or Procedure, or for
            a numbered list. Write a test by hand instead.
          </p>
        </EmptyState>
      )}
      {result && result.steps.length > 0 && (
        <>
          <p className="bk-plain">
            Each step you keep becomes a draft that checks the page still gives it. Drafts run only after
            someone approves them here.
          </p>
          <ul className="bk-checks">
            {result.steps.map((s) => (
              <li key={s.id} className="bk-check">
                <div className="bk-check__head">
                  {s.covered ? (
                    <StatusLight status="pass" label="Already tested" />
                  ) : savedIds.has(s.id) ? (
                    <StatusLight status="pending" label="Saved as draft" />
                  ) : (
                    <label className="bk-confirm">
                      <input
                        type="checkbox"
                        checked={chosen.has(s.id)}
                        onChange={(e) => {
                          toggle(s.id, e.target.checked);
                        }}
                      />
                      <span>Keep</span>
                    </label>
                  )}
                  <span className="bk-check__title">{s.test.title}</span>
                </div>
                <EvidenceQuote text={s.excerpt} />
              </li>
            ))}
          </ul>
        </>
      )}
      {saveError && (
        <p role="alert" className="bk-muted">
          {saveError}
        </p>
      )}
      <div className="bk-actions">
        {result && result.steps.length > 0 && (
          <button type="button" disabled={saving || remaining === 0} onClick={() => void save()}>
            {saving ? 'Saving…' : `Save ${String(remaining)} as draft${remaining === 1 ? '' : 's'}`}
          </button>
        )}
        <button
          type="button"
          className="bk-button--subtle"
          onClick={savedIds.size > 0 ? onSaved : onClose}
          disabled={saving}
        >
          Close
        </button>
      </div>
    </section>
  );
}
