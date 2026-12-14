import { useState } from 'react';
import { call, messageOf } from './api';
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
}

const saveOnPage = async (fields: TestFields): Promise<void> => {
  await call('createTest', { ...fields });
};

export function CreateTestForm({ onCreated, initial, save = saveOnPage, heading }: Props) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [procedure, setProcedure] = useState(initial?.procedure ?? '');
  const [sequence, setSequence] = useState((initial?.rows.length ?? 1) + 1);
  const [rows, setRows] = useState<Row[]>(
    initial && initial.rows.length > 0 ? [...initial.rows] : [newRow(1)],
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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
    >
      <h3>{heading ?? 'New test (saved as a draft)'}</h3>
      <label>
        Title{' '}
        <input
          value={title}
          onChange={(e) => {
            setTitle(e.target.value);
          }}
          required
          maxLength={120}
        />
      </label>
      <label>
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
      {rows.map((row) => (
        <fieldset key={row.id}>
          <legend>Check {row.id}</legend>
          <select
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
              onClick={() => {
                setRows((r) => removeRow(r, row.id));
              }}
            >
              Remove
            </button>
          )}
        </fieldset>
      ))}
      {rows.length < MAX_ROWS && (
        <button
          type="button"
          onClick={() => {
            setRows((r) => [...r, newRow(sequence)]);
            setSequence((n) => n + 1);
          }}
        >
          Add check
        </button>
      )}
      <button type="submit" disabled={busy}>
        Save draft
      </button>
      {error && <p role="alert">{error}</p>}
    </form>
  );
}
