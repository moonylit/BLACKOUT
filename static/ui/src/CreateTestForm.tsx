import { useState } from 'react';
import { call, messageOf } from './api';

// Minimal manual test editor (ARCHITECTURE §7.4): one row per assertion. Validation happens on
// the server; this form only shapes the payload.

type Kind = 'action' | 'command' | 'configKey' | 'threshold' | 'absent' | 'order';

interface Row {
  kind: Kind;
  text: string;
  extra: string;
  comparator: string;
  unit: string;
  before: string;
  after: string;
}

const EMPTY_ROW: Row = {
  kind: 'action',
  text: '',
  extra: '',
  comparator: '>=',
  unit: 'INR',
  before: '',
  after: '',
};

const LABELS: Record<Kind, [string, string]> = {
  action: ['Action phrase', 'Aliases (comma separated)'],
  command: ['Exact command', ''],
  configKey: ['Config key', 'Expected value (optional)'],
  threshold: ['Subject', 'Value'],
  absent: ['Forbidden action', ''],
  order: ['', ''],
};

function toAssertion(row: Row, index: number): Record<string, unknown> {
  const id = `a${String(index + 1)}`;
  const list = (s: string) =>
    s
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean);
  switch (row.kind) {
    case 'action':
      return { id, kind: 'action', phrase: row.text, aliases: list(row.extra) };
    case 'command':
      return { id, kind: 'command', command: row.text };
    case 'configKey':
      return {
        id,
        kind: 'configKey',
        key: row.text,
        ...(row.extra.trim() ? { value: row.extra.trim() } : {}),
      };
    case 'threshold':
      return {
        id,
        kind: 'threshold',
        subject: row.text,
        comparator: row.comparator,
        value: Number(row.extra),
        unit: row.unit,
      };
    case 'absent':
      return { id, kind: 'absent', match: { kind: 'action', phrase: row.text } };
    case 'order':
      return { id, kind: 'order', before: row.before, after: row.after };
  }
}

export function CreateTestForm({ onCreated }: { onCreated: () => void }) {
  const [title, setTitle] = useState('');
  const [procedure, setProcedure] = useState('');
  const [rows, setRows] = useState<Row[]>([{ ...EMPTY_ROW }]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const update = (index: number, patch: Partial<Row>) => {
    setRows((current) => current.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  };

  async function submit() {
    setBusy(true);
    setError(null);
    try {
      await call('createTest', { title, procedure, assertions: rows.map(toAssertion) });
      setTitle('');
      setProcedure('');
      setRows([{ ...EMPTY_ROW }]);
      onCreated();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  }

  const ids = rows.map((_, i) => `a${String(i + 1)}`);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      aria-label="New test"
    >
      <h3>New test (saved as a draft)</h3>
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
      {rows.map((row, index) => (
        <fieldset key={ids[index]}>
          <legend>Check {ids[index]}</legend>
          <select
            value={row.kind}
            onChange={(e) => {
              update(index, { kind: e.target.value as Kind });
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
                  update(index, { before: e.target.value });
                }}
              >
                <option value="">First…</option>
                {ids.slice(0, index).map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
              <select
                aria-label="After"
                value={row.after}
                onChange={(e) => {
                  update(index, { after: e.target.value });
                }}
              >
                <option value="">Then…</option>
                {ids.slice(0, index).map((id) => (
                  <option key={id}>{id}</option>
                ))}
              </select>
            </>
          ) : (
            <input
              aria-label={LABELS[row.kind][0]}
              placeholder={LABELS[row.kind][0]}
              value={row.text}
              onChange={(e) => {
                update(index, { text: e.target.value });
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
                update(index, { extra: e.target.value });
              }}
            />
          )}
          {row.kind === 'threshold' && (
            <>
              <select
                aria-label="Comparator"
                value={row.comparator}
                onChange={(e) => {
                  update(index, { comparator: e.target.value });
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
                  update(index, { unit: e.target.value });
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
                setRows((r) => r.filter((_, i) => i !== index));
              }}
            >
              Remove
            </button>
          )}
        </fieldset>
      ))}
      {rows.length < 10 && (
        <button
          type="button"
          onClick={() => {
            setRows((r) => [...r, { ...EMPTY_ROW }]);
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
