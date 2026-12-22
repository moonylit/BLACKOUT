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

const KINDS: readonly (readonly [Kind, string])[] = [
  ['action', 'Action is instructed'],
  ['command', 'Command is instructed'],
  ['configKey', 'Config value'],
  ['threshold', 'Threshold'],
  ['absent', 'Action is not instructed'],
  ['order', 'Order of two checks'],
];
const COMPARATORS = ['>=', '>', '<=', '<', '='].map((c) => [c, c] as const);
const UNITS = ['INR', 'USD', 'EUR', 'second', 'percent', 'count'].map((u) => [u, u] as const);
/** Kinds whose text is typed exactly as the system reads it. */
const MONO_KINDS: ReadonlySet<Kind> = new Set<Kind>(['command', 'configKey']);

export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM';

export interface TestFields {
  readonly title: string;
  /** Defaults to HIGH on the server. */
  readonly severity?: Severity;
  readonly procedure: string;
  readonly assertions: Record<string, unknown>[];
}

const SEVERITIES = [
  ['CRITICAL', 'Critical'],
  ['HIGH', 'High'],
  ['MEDIUM', 'Medium'],
] as const;

interface Props {
  readonly onCreated: () => void;
  /** Prefilled values, for example from an incident's recovery steps. Remount to change them. */
  readonly initial?: {
    readonly title: string;
    readonly procedure: string;
    readonly rows: readonly Row[];
    readonly severity?: Severity;
  };
  /** Saves the draft; defaults to a manual test on the current page. Returns the test it saved. */
  readonly save?: (fields: TestFields) => Promise<unknown>;
  /**
   * Offers to approve the saved draft at once, with the publication confirmation: only for a test
   * with no source incidents, whose approval needs no second confirmation.
   */
  readonly canApprove?: boolean;
  /** The title and severity were published with an approved revision and cannot change here. */
  readonly titleLocked?: boolean;
  readonly submitLabel?: string;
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

/** The test a save returned, when it says. */
const savedTestId = (saved: unknown): string | undefined =>
  typeof saved === 'object' && saved !== null && 'testId' in saved && typeof saved.testId === 'string'
    ? saved.testId
    : undefined;

const saveOnPage = (fields: TestFields): Promise<{ testId: string }> =>
  call<{ testId: string }>('createTest', { ...fields });

interface SelectProps {
  readonly label: string;
  readonly value: string;
  readonly options: readonly (readonly [value: string, text: string])[];
  readonly onChange: (value: string) => void;
}

function SelectField({ label, value, options, onChange }: SelectProps) {
  return (
    <label className="bk-field">
      {label}
      <select
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
        }}
      >
        {options.map(([id, text]) => (
          <option key={id} value={id}>
            {text}
          </option>
        ))}
      </select>
    </label>
  );
}

interface CheckFieldsProps {
  readonly row: Row;
  readonly rows: readonly Row[];
  /** The preview of this check, once there is one. */
  readonly found: ChecksPreview['checks'][number] | undefined;
  readonly onChange: (patch: Partial<Omit<Row, 'id'>>) => void;
  readonly onRemove: () => void;
}

function CheckFields({ row, rows, found, onChange, onRemove }: CheckFieldsProps) {
  const [textLabel, extraLabel] = LABELS[row.kind];
  const targets = orderTargets(rows, row.id).map((t) => [t.id, `${t.id}: ${t.text || t.kind}`] as const);
  return (
    <fieldset className="bk-editor__row">
      <legend className="bk-editor__legend">
        <code>{row.id}</code>
        {found && (
          <StatusLight
            status={resultStatus({ outcome: found.outcome })}
            label={`Preview: ${matchLabel(found.reason).toLowerCase()}`}
          />
        )}
      </legend>
      <SelectField
        label="Kind of check"
        value={row.kind}
        options={KINDS}
        onChange={(kind) => {
          onChange({ kind: kind as Kind });
        }}
      />
      {row.kind === 'order' ? (
        <>
          <SelectField
            label="First"
            value={row.before}
            options={[['', 'Choose a check…'], ...targets]}
            onChange={(before) => {
              onChange({ before });
            }}
          />
          <SelectField
            label="Then"
            value={row.after}
            options={[['', 'Choose a check…'], ...targets]}
            onChange={(after) => {
              onChange({ after });
            }}
          />
        </>
      ) : (
        <label className="bk-field bk-field--wide">
          {textLabel}
          <input
            value={row.text}
            className={MONO_KINDS.has(row.kind) ? 'bk-mono' : undefined}
            onChange={(e) => {
              onChange({ text: e.target.value });
            }}
            required
          />
        </label>
      )}
      {row.kind === 'threshold' && (
        <SelectField
          label="Comparison"
          value={row.comparator}
          options={COMPARATORS}
          onChange={(comparator) => {
            onChange({ comparator });
          }}
        />
      )}
      {extraLabel && (
        <label className="bk-field">
          {extraLabel}
          <input
            value={row.extra}
            onChange={(e) => {
              onChange({ extra: e.target.value });
            }}
            required={row.kind === 'threshold'}
            inputMode={row.kind === 'threshold' ? 'decimal' : undefined}
          />
        </label>
      )}
      {row.kind === 'threshold' && (
        <SelectField
          label="Unit"
          value={row.unit}
          options={UNITS}
          onChange={(unit) => {
            onChange({ unit });
          }}
        />
      )}
      {rows.length > 1 && (
        <button type="button" className="bk-button--subtle bk-editor__remove" onClick={onRemove}>
          Remove check
        </button>
      )}
    </fieldset>
  );
}

export function CreateTestForm({
  onCreated,
  initial,
  save = saveOnPage,
  heading,
  previewPage,
  onCancel,
  canApprove = false,
  titleLocked = false,
  submitLabel,
}: Props) {
  const [title, setTitle] = useState(initial?.title ?? '');
  const [severity, setSeverity] = useState<Severity>(initial?.severity ?? 'HIGH');
  const [approveNow, setApproveNow] = useState(false);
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
      const saved = await save({ title, severity, procedure, assertions: built.assertions });
      const testId = savedTestId(saved);
      if (approveNow && testId) {
        try {
          await call('approveTest', { testId, publishToPageAudience: true });
        } catch (e) {
          // The draft is saved; approving it is still possible from its card.
          setError(`Saved as a draft, but not approved: ${messageOf(e)}`);
          onCreated();
          return;
        }
      }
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
        <span className="bk-muted">
          Saves a draft. An editor approves it on the runbook page before it runs.
        </span>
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
          readOnly={titleLocked}
        />
      </label>
      {titleLocked ? (
        <p className="bk-muted bk-flush">
          The title and severity stay as approved. To change them, write a new test and retire this one.
        </p>
      ) : (
        <SelectField
          label="Severity"
          value={severity}
          options={SEVERITIES}
          onChange={(value) => {
            setSeverity(value as Severity);
          }}
        />
      )}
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
      <div className="bk-editor__checks">
        <h4 className="bk-caption">Checks</h4>
        {rows.map((row) => (
          <CheckFields
            key={row.id}
            row={row}
            rows={rows}
            found={checkOf(row.id)}
            onChange={(patch) => {
              update(row.id, patch);
            }}
            onRemove={() => {
              setRows((r) => removeRow(r, row.id));
            }}
          />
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
      </div>
      {preview && (
        <p className="bk-muted bk-flush" role="status">
          Preview only: {preview.checks.filter((c) => c.outcome === 'PASS').length} of {preview.checks.length}{' '}
          checks found in v{preview.pageVersion}. This is not a test result; nothing runs until the test is
          approved.
        </p>
      )}
      {canApprove && (
        <label className="bk-confirm">
          <input
            type="checkbox"
            checked={approveNow}
            onChange={(e) => {
              setApproveNow(e.target.checked);
            }}
          />
          <span>
            Approve it now: publish this test&apos;s title, procedure and checks to everyone who can view this
            page
          </span>
        </label>
      )}
      {error && (
        <p role="alert" className="bk-error">
          {error}
        </p>
      )}
      <div className="bk-actions bk-editor__footer">
        <button type="submit" className="bk-button--primary" disabled={busy}>
          {busy ? 'Saving…' : approveNow ? 'Save and approve' : (submitLabel ?? 'Save draft')}
        </button>
        {onCancel && (
          <button type="button" className="bk-button--subtle" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </form>
  );
}
