import { useEffect, useRef, useState } from 'react';
import type { ChecksPreview } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { StatusLight } from './ui/StatusLight';
import { matchLabel, resultStatus } from './ui/status';
import { MAX_ROWS, newRow, orderTargets, removeRow, toAssertions, type Kind, type Row } from './testForm';

// Minimal manual test editor (ARCHITECTURE §7.4): one row per assertion. The row model lives in
// testForm.ts; the server validates the payload again.

const LABELS: Record<Kind, [string, string]> = {
  action: ['Action phrase', 'Aliases (comma separated)'],
  command: ['Exact command', ''],
  configKey: ['Config key', 'Expected value (optional)'],
  threshold: ['Subject', 'Value'],
  absent: ['Forbidden action', ''],
  order: ['', ''],
};

export interface TestFields {
  readonly title: string;
  readonly procedure: string;
  readonly assertions: Record<string, unknown>[];
}

interface Props {
  readonly onCreated: () => void;
  /** Prefilled values, for example from an incident's recovery steps. Remount to change them. */
  readonly initial?: { readonly title: string; readonly procedure: string; readonly rows: readonly Row[] };
  /** Saves the draft; defaults to a manual test on the current page. */
  readonly save?: (fields: TestFields) => Promise<void>;
  readonly heading?: string;
  /** The runbook to preview the checks on (page ID or link); no preview without one. */
  readonly previewPage?: string | undefined;
  readonly onCancel?: () => void;
}

const PREVIEW_DELAY_MS = 600;

/** How the checks evaluate on the runbook's current version, refreshed as they are edited. */
function usePreview(rows: readonly Row[], page: string | undefined): ChecksPreview | null {
  const [preview, setPreview] = useState<ChecksPreview | null>(null);
  const latest = useRef(0);
  useEffect(() => {
    const built = toAssertions(rows);
    const request = (latest.current += 1);
    if (!page || !built.ok) {
      setPreview(null);
      return undefined;
    }
    const timer = setTimeout(() => {
      call<ChecksPreview | null>('previewChecks', { page, assertions: built.assertions })
        .then((result) => {
          if (request === latest.current) setPreview(result);
        })
        .catch(() => {
          if (request === latest.current) setPreview(null);
        });
    }, PREVIEW_DELAY_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [rows, page]);
  return preview;
}

const saveOnPage = async (fields: TestFields): Promise<void> => {
  await call('createTest', { ...fields });
};

export function CreateTestForm({
  onCreated,
  initial,
  save = saveOnPage,
  heading,
  previewPage,
  onCancel,
}: Props) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [procedure, setProcedure] = useState(initial?.procedure ?? '');
  const [sequence, setSequence] = useState((initial?.rows.length ?? 1) + 1);
  const [rows, setRows] = useState<Row[]>(
    initial && initial.rows.length > 0 ? [...initial.rows] : [newRow(1)],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const preview = usePreview(rows, previewPage);
  const checkOf = (id: string) => preview?.checks.find((c) => c.id === id);

  const update = (id: string, patch: Partial<Omit<Row, 'id'>>) => {
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  };

  async function submit() {
    const built = toAssertions(rows);
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await save({ title, procedure, assertions: built.assertions });
      setTitle('');
      setProcedure('');
      setRows([newRow(1)]);
      setSequence(2);
      onCreated();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label="New test"
      className="bk-form bk-editor"
    >
      <div className="bk-editor__head">
        <h3 className="bk-editor__title">{heading ?? 'New test'}</h3>
        <span className="bk-muted">Saved as a draft. Only approved tests run.</span>
      </div>
      <label className="bk-field">
        Title
        <input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
          }}
          required
          maxLength={120}
        />
      </label>
      <label className="bk-field">
        Required procedure
        <textarea
          value={procedure}
          onChange={(e) => {
            setProcedure(e.target.value);
          }}
          required
          maxLength={1000}
        />
      </label>
      <p className="bk-caption">Checks</p>
      {rows.map((row) => (
        <fieldset key={row.id} className="bk-editor__row">
          <legend className="bk-editor__legend">
            <code>{row.id}</code>
            {checkOf(row.id) && (
              <StatusLight
                status={resultStatus({ outcome: checkOf(row.id)?.outcome ?? 'FAIL' })}
                label={matchLabel(checkOf(row.id)?.reason ?? 'NOT_FOUND')}
              />
            )}
          </legend>
          <select
            aria-label="Kind of check"
            value={row.kind}
            onChange={(e) => {
              update(row.id, { kind: e.target.value as Kind });
            }}
          >
            <option value="action">Action is instructed</option>
            <option value="command">Command is instructed</option>
            <option value="configKey">Config value</option>
            <option value="threshold">Threshold</option>
            <option value="absent">Action is not instructed</option>
            <option value="order">Order of two checks</option>
          </select>
          {row.kind === 'order' ? (
            <>
              <select
                aria-label="Before"
                value={row.before}
                onChange={(e) => {
                  update(row.id, { before: e.target.value });
                }}
              >
                <option value="">First…</option>
                {orderTargets(rows, row.id).map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.id}: {target.text || target.kind}
                  </option>
                ))}
              </select>
              <select
                aria-label="After"
                value={row.after}
                onChange={(e) => {
                  update(row.id, { after: e.target.value });
                }}
              >
                <option value="">Then…</option>
                {orderTargets(rows, row.id).map((target) => (
                  <option key={target.id} value={target.id}>
                    {target.id}: {target.text || target.kind}
                  </option>
                ))}
              </select>
            </>
          ) : (
            <input
              aria-label={LABELS[row.kind][0]}
              placeholder={LABELS[row.kind][0]}
              value={row.text}
              onChange={(e) => {
                update(row.id, { text: e.target.value });
              }}
              required
            />
          )}
          {LABELS[row.kind][1] && (
            <input
              aria-label={LABELS[row.kind][1]}
              placeholder={LABELS[row.kind][1]}
              value={row.extra}
              onChange={(e) => {
                update(row.id, { extra: e.target.value });
              }}
              required={row.kind === 'threshold'}
              inputMode={row.kind === 'threshold' ? 'decimal' : undefined}
            />
          )}
          {row.kind === 'threshold' && (
            <>
              <select
                aria-label="Comparator"
                value={row.comparator}
                onChange={(e) => {
                  update(row.id, { comparator: e.target.value });
                }}
              >
                {['>=', '>', '<=', '<', '='].map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </select>
              <select
                aria-label="Unit"
                value={row.unit}
                onChange={(e) => {
                  update(row.id, { unit: e.target.value });
                }}
              >
                {['INR', 'USD', 'EUR', 'second', 'percent', 'count'].map((u) => (
                  <option key={u}>{u}</option>
                ))}
              </select>
            </>
          )}
          {rows.length > 1 && (
            <button
              type="button"
              className="bk-button--subtle bk-editor__remove"
              onClick={() => {
                setRows((r) => removeRow(r, row.id));
              }}
            >
              Remove
            </button>
          )}
        </fieldset>
      ))}
      {preview && (
        <p className="bk-muted" role="status">
          Preview on v{preview.pageVersion}: {preview.checks.filter((c) => c.outcome === 'PASS').length} of{' '}
          {preview.checks.length} checks found. Nothing is saved or run until the test is approved.
        </p>
      )}
      <div className="bk-actions">
        {rows.length < MAX_ROWS && (
          <button
            className="bk-button--subtle"
            type="button"
            onClick={() => {
              setRows((r) => [...r, newRow(sequence)]);
              setSequence((n) => n + 1);
            }}
          >
            Add check
          </button>
        )}
        <button type="submit" className="bk-button--primary" disabled={busy}>
          {busy ? 'Saving…' : 'Save draft'}
        </button>
        {onCancel && (
          <button type="button" className="bk-button--subtle" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
    </form>
  );
}
