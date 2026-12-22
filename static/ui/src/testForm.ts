// Model of the manual test editor. Each row keeps the id it was created with, so an order
// check keeps pointing at the same step when other rows are added or removed. The server
// validates everything again; this only rejects input that would otherwise be misread.

import type { Assertion } from '../../../src/domain/schemas';

export type Kind = 'action' | 'command' | 'configKey' | 'threshold' | 'absent' | 'order';

export interface Row {
  readonly id: string;
  readonly kind: Kind;
  readonly text: string;
  readonly extra: string;
  readonly comparator: string;
  readonly unit: string;
  readonly before: string;
  readonly after: string;
}

/** Kinds an order check may refer to (same rule as the server). */
export const ORDERABLE: ReadonlySet<Kind> = new Set(['action', 'command', 'configKey', 'threshold']);
export const MAX_ROWS = 10;

export function newRow(sequence: number): Row {
  return {
    id: `a${String(sequence)}`,
    kind: 'action',
    text: '',
    extra: '',
    comparator: '>=',
    unit: 'INR',
    before: '',
    after: '',
  };
}

/** Removes a row and clears every order reference to it, so no check silently retargets. */
export function removeRow(rows: readonly Row[], id: string): Row[] {
  return rows
    .filter((r) => r.id !== id)
    .map((r) => ({
      ...r,
      before: r.before === id ? '' : r.before,
      after: r.after === id ? '' : r.after,
    }));
}

/** Rows an order row may reference. */
export const orderTargets = (rows: readonly Row[], self: string): Row[] =>
  rows.filter((r) => r.id !== self && ORDERABLE.has(r.kind));

const list = (s: string): string[] =>
  s
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/** Strict decimal number: empty or partly numeric input is not a number. */
export function parseNumber(raw: string): number | undefined {
  const s = raw.trim().replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  const value = Number(s);
  return Number.isFinite(value) ? value : undefined;
}

/** A proposed check as an editable row: the incident panel prefills the editor with these. */
export function rowFromProposal(proposal: Assertion, sequence: number): Row {
  const row = newRow(sequence);
  switch (proposal.kind) {
    case 'command':
      return { ...row, kind: 'command', text: proposal.command };
    case 'absent':
      return {
        ...row,
        kind: 'absent',
        text: proposal.match.kind === 'action' ? proposal.match.phrase : proposal.match.command,
      };
    case 'action':
      return { ...row, kind: 'action', text: proposal.phrase, extra: proposal.aliases.join(', ') };
    default:
      return row;
  }
}

/**
 * An approved test's checks as editable rows, keeping their IDs so order checks still point at the
 * same steps; undefined when a check uses something the editor cannot show (a scope, a forbidden
 * command or command options), so editing could never silently drop it.
 */
export function rowsFromAssertions(assertions: readonly Assertion[]): Row[] | undefined {
  const rows: Row[] = [];
  for (const a of assertions) {
    if (a.scope) return undefined;
    const row = { ...newRow(1), id: a.id };
    switch (a.kind) {
      case 'action':
        rows.push({ ...row, kind: 'action', text: a.phrase, extra: a.aliases.join(', ') });
        break;
      case 'command':
        if (a.allowExtraArgs || a.allowProse) return undefined;
        rows.push({ ...row, kind: 'command', text: a.command });
        break;
      case 'configKey':
        rows.push({ ...row, kind: 'configKey', text: a.key, extra: a.value ?? '' });
        break;
      case 'threshold':
        rows.push({
          ...row,
          kind: 'threshold',
          text: a.subject,
          extra: String(a.value),
          comparator: a.comparator,
          unit: a.unit,
        });
        break;
      case 'absent':
        if (a.match.kind !== 'action') return undefined;
        rows.push({ ...row, kind: 'absent', text: a.match.phrase });
        break;
      case 'order':
        rows.push({ ...row, kind: 'order', before: a.before, after: a.after });
        break;
    }
  }
  return rows;
}

type Built = { ok: true; assertions: Record<string, unknown>[] } | { ok: false; error: string };

function build(row: Row, rows: readonly Row[]): Record<string, unknown> | string {
  const { id } = row;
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
    case 'threshold': {
      const value = parseNumber(row.extra);
      if (value === undefined) return `Check ${id}: enter the threshold value as a number.`;
      return { id, kind: 'threshold', subject: row.text, comparator: row.comparator, value, unit: row.unit };
    }
    case 'absent':
      return { id, kind: 'absent', match: { kind: 'action', phrase: row.text } };
    case 'order': {
      const targets = new Set(orderTargets(rows, id).map((r) => r.id));
      if (!targets.has(row.before) || !targets.has(row.after) || row.before === row.after) {
        return `Check ${id}: choose two different steps to order.`;
      }
      return { id, kind: 'order', before: row.before, after: row.after };
    }
  }
}

/** The assertions to submit, or the first problem to fix. */
export function toAssertions(rows: readonly Row[]): Built {
  const assertions: Record<string, unknown>[] = [];
  for (const row of rows) {
    const built = build(row, rows);
    if (typeof built === 'string') return { ok: false, error: built };
    assertions.push(built);
  }
  return { ok: true, assertions };
}
