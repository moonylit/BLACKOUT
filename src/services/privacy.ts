import { kvs, WhereConditions, Sort } from '@forge/kvs';
import { z } from 'zod';
import { RunbookSchema, StoredRevisionSchema, TestCaseSchema, TestRunSchema } from '../domain/records';
import { RemediationSchema } from '../domain/remediation';
import { nextStamp } from './runbookState';
import { mapLimit } from './confluence';
import { kvsStore } from './kvsStore';
import {
  minimalCase,
  minimalRemediation,
  minimalRevision,
  minimalRun,
  minimalRunbook,
  readMarker,
  markerKey,
  reportable,
  type Marker,
} from './privacyProjection';

export const WEEK = 7 * 24 * 60 * 60 * 1000;
const HOUR = 3600000;
const POSITION = 'privacy-position';
const LIMIT = 40;
const MAX_ATTEMPTS = 3;
const actors = ['test_case', 'test_revision', 'remediation'] as const;
const Phase = z.enum(['collect', 'report', 'erase']);
const Status = z.enum(['updated', 'closed']);
const Receipt = z.object({ key: z.string().regex(/^privacy:[a-f0-9]{64}$/), status: Status.optional() });
const Position = z.object({
  phase: Phase,
  table: z
    .number()
    .int()
    .min(0)
    .max(actors.length - 1),
  after: z.string().optional(),
  epoch: z.number(),
  next: z.number(),
  earliestDue: z.number().optional(),
  eraseNeeded: z.boolean().optional(),
  retryAt: z.number().optional(),
  failures: z.number().int().nonnegative(),
  receipt: z.object({ at: z.number(), results: z.array(Receipt).max(LIMIT) }).optional(),
});
type Position = z.infer<typeof Position>;
export interface ReportAccount {
  accountId: string;
  updatedAt: string;
}
type Reporter = (batch: ReportAccount[]) => Promise<unknown>;

async function page(name: string, after: string | undefined, limit: number) {
  let query = kvs.entity(name).query().index('by-key').sort(Sort.ASC).limit(limit);
  if (after !== undefined) query = query.where(WhereConditions.greaterThan(after));
  const result = await query.getMany();
  // Never carry a Forge cursor between invocations, or trust eventually consistent row values.
  return result.results.map((r) => r.key);
}

function account(id: string | undefined, stamp: string): ReportAccount | undefined {
  if (!reportable(id)) return undefined;
  const timestamp = z.iso.datetime({ offset: true }).parse(stamp);
  return { accountId: id, updatedAt: new Date(timestamp).toISOString() };
}
function changed(before: unknown, after: unknown): boolean {
  return JSON.stringify(before) !== JSON.stringify(after);
}

async function readActor(
  name: (typeof actors)[number],
  key: string,
  now: string,
): Promise<ReportAccount | undefined> {
  const raw: unknown = await kvs.entity(name).get(key);
  if (raw === undefined) return;
  if (name === 'test_case') {
    const head = TestCaseSchema.parse(raw);
    const clean = await minimalCase(head);
    if (changed(head, clean)) {
      clean.updatedAt = nextStamp(head.updatedAt, now);
      if (!(await kvsStore.replaceTestCase(clean, head.updatedAt))) throw Error('Concurrent test change');
    }
    return account(clean.createdBy, clean.createdAt);
  }
  if (name === 'test_revision') {
    const revision = StoredRevisionSchema.parse(raw);
    const clean = await minimalRevision(revision);
    // Approved revisions and runs are create-once. Only this serialized worker rewrites them.
    if (changed(revision, clean)) await kvs.entity(name).set(key, clean);
    return account(clean.approvedBy, clean.approvedAt ?? clean.createdAt);
  }
  const record = RemediationSchema.parse(raw);
  const clean = await minimalRemediation(record);
  if (changed(record, clean)) {
    clean.updatedAt = nextStamp(record.updatedAt, now);
    if (!(await kvsStore.replaceRemediation(clean, record.updatedAt))) throw Error('Concurrent claim change');
  }
  return account(clean.claimedBy, clean.claimedAt);
}

// A full collection pass precedes reporting. The oldest surviving reference may be
// in another table or on another page. Never use scan time as the retrieval time.
async function collectOrReport(state: Position, keys: string[], now: number) {
  const name = actors[state.table];
  if (!name) throw Error('Invalid privacy position');
  const candidates = new Map<string, ReportAccount>();
  const rows = await mapLimit(keys, 4, async (key) => {
    try {
      return await readActor(name, key, new Date(now).toISOString());
    } catch (error) {
      // A bad legacy record must not strand unrelated accounts behind it. Leave
      // it intact for repair and revisit it on the next inventory. Never log inputs.
      if (!(error instanceof z.ZodError)) throw error;
      console.error('Invalid privacy record requires review', name);
      return undefined;
    }
  });
  for (const row of rows) {
    if (!row || state.phase === 'erase') continue;
    const old = candidates.get(row.accountId);
    if (!old || row.updatedAt < old.updatedAt) candidates.set(row.accountId, row);
  }
  const batch: ReportAccount[] = [];
  for (const [id, row] of candidates) {
    const key = markerKey(id);
    const marker = await readMarker(key);
    if (marker.due !== undefined && marker.due > now)
      state.earliestDue = Math.min(state.earliestDue ?? marker.due, marker.due);
    const at = Date.parse(row.updatedAt);
    if (state.phase === 'collect') {
      const oldest = marker.epoch === state.epoch ? Math.min(marker.oldest ?? at, at) : at;
      if (marker.epoch !== state.epoch || marker.oldest !== oldest)
        await kvs.set(key, { ...marker, epoch: state.epoch, oldest });
    } else if (
      marker.epoch === state.epoch &&
      marker.oldest !== undefined &&
      (marker.due ?? 0) <= now &&
      !marker.closed
    ) {
      batch.push({ accountId: id, updatedAt: new Date(Math.min(marker.oldest, at)).toISOString() });
    }
  }
  return batch;
}

const ResponseSchema = z.array(z.object({ accountId: z.string(), status: Status })).max(LIMIT);
function receipt(batch: ReportAccount[], answer: unknown, at: number) {
  const changes = new Map<string, z.infer<typeof Status>>();
  for (const row of ResponseSchema.parse(answer)) {
    if (!batch.some((a) => a.accountId === row.accountId) || changes.has(row.accountId))
      throw Error('Invalid privacy response');
    changes.set(row.accountId, row.status);
  }
  return {
    at,
    results: batch.map(({ accountId }) => ({ key: markerKey(accountId), status: changes.get(accountId) })),
  };
}

// Persist the response before modifying individual markers. A lost acknowledgement
// or interruption while applying it must not force a second report of a closed user.
async function applyReceipt(state: Position) {
  const pending = state.receipt;
  if (!pending) return;
  for (const { key, status } of pending.results) {
    if (status) state.eraseNeeded = true;
    const old = await readMarker(key);
    const next: Marker =
      status === 'closed'
        ? { closed: true }
        : status === 'updated'
          ? { invalidThrough: pending.at, due: pending.at + WEEK }
          : { ...old, due: pending.at + WEEK };
    await kvs.set(key, next);
    if (next.due !== undefined) state.earliestDue = Math.min(state.earliestDue ?? next.due, next.due);
  }
  delete state.receipt;
  await kvs.set(POSITION, state);
}

// The installed native helper rejects non-2xx requests with a Response. Header
// access on errors is best-effort; success headers (Cycle-Period) are not exposed.
export function retryDelay(error: unknown, attempt: number): number {
  const fallback = Math.min(24, 2 ** Math.min(5, attempt)) * HOUR;
  if (typeof error !== 'object' || !error || !('headers' in error)) return fallback;
  const headers = error.headers;
  if (!headers || typeof headers !== 'object' || !('get' in headers) || typeof headers.get !== 'function')
    return fallback;
  const seconds = Number((headers as { get: (name: string) => unknown }).get('Retry-After'));
  return Number.isFinite(seconds) && seconds > 0 ? Math.max(fallback, seconds * 1000) : fallback;
}

// A single installation-scoped queue lane owns both the position and the markers.
// Each wake is bounded. Unfinished pages resume from the last committed key.
export async function privacySweep(report: Reporter, clock: () => number, budget = 15): Promise<void> {
  const raw: unknown = await kvs.get(POSITION);
  const started = clock();
  const state: Position =
    raw === undefined
      ? { phase: 'collect', epoch: started, table: 0, next: 0, failures: 0 }
      : Position.parse(raw);
  if (state.next > started) return;
  if (raw === undefined) await kvs.set(POSITION, state);
  await applyReceipt(state);
  for (let i = 0; i < budget && clock() - started < 150000; i++) {
    const name = actors[state.table];
    if (!name) throw Error('Invalid privacy position');
    const keys = await page(name, state.after, LIMIT);
    const batch = await collectOrReport(state, keys, clock());
    if (batch.length) {
      try {
        const response = await report(batch);
        state.receipt = receipt(batch, response, clock());
      } catch (error) {
        const retryAt = clock() + retryDelay(error, state.failures);
        // A later failed batch must never postpone an earlier erasure until
        // the service recovers. Clean every table, then retry from a fresh inventory.
        if (state.eraseNeeded) {
          state.phase = 'erase';
          state.table = 0;
          delete state.after;
          state.retryAt = retryAt;
          state.next = 0;
        } else state.next = retryAt;
        state.failures++;
        // Leave every account in a repeatedly rejected batch due for the next
        // inventory. Still respect the rate limit before attempting another batch.
        if (state.failures >= MAX_ATTEMPTS && state.phase === 'report') {
          state.after = keys.at(-1);
          state.failures = 0;
          console.error('Privacy batch still due after retry limit');
        }
        await kvs.set(POSITION, state);
        console.warn('Privacy report deferred');
        return;
      }
      state.failures = 0;
      state.next = 0;
      await kvs.set(POSITION, state);
      await applyReceipt(state);
    }
    // Even a short response may be truncated by the storage byte limit.
    const last = keys.at(-1);
    if (last !== undefined) state.after = last;
    else {
      delete state.after;
      state.table++;
      if (state.table === actors.length) {
        state.table = 0;
        if (state.phase === 'erase' || (state.phase === 'report' && !state.eraseNeeded)) {
          state.phase = 'collect';
          state.epoch = Math.max(state.epoch + 1, clock());
          // Re-inventory at least daily for new activity. An earlier due date
          // wins, including a sweep which finished just before a report fell due.
          state.next = state.retryAt ?? Math.min(clock() + 24 * HOUR, state.earliestDue ?? Infinity);
          delete state.retryAt;
          delete state.eraseNeeded;
          delete state.earliestDue;
          await kvs.set(POSITION, state);
          return;
        }
        state.phase = state.phase === 'collect' ? 'report' : 'erase';
      }
    }
    await kvs.set(POSITION, state);
  }
}

const Cleanup = z.object({
  table: z.enum(['runbook', 'test_run']),
  after: z.string().optional(),
  next: z.number(),
});
const CLEANUP = 'privacy-history';
// Independent progress so large run histories never hold up reporting. New writes
// already discard editor references, page titles and all evidence text.
export async function cleanHistory(clock: () => number, budget = 10): Promise<void> {
  const raw: unknown = await kvs.get(CLEANUP);
  const state = Cleanup.parse(raw ?? { table: 'runbook', next: 0 });
  const start = clock();
  if (start < state.next) return;
  for (let i = 0; i < budget && clock() - start < 60000; i++) {
    const keys = await page(state.table, state.after, 10);
    for (const key of keys) {
      const value: unknown = await kvs.entity(state.table).get(key);
      if (value === undefined) continue;
      if (state.table === 'runbook') {
        const parsed = RunbookSchema.safeParse(value);
        if (!parsed.success) {
          console.error('Invalid runbook requires privacy review');
          continue;
        }
        const book = parsed.data;
        const clean = minimalRunbook(book);
        if (clean.title !== book.title) {
          clean.updatedAt = nextStamp(book.updatedAt, new Date(clock()).toISOString());
          if (!(await kvsStore.replaceRunbook(clean, book.updatedAt))) throw Error('Concurrent page change');
        }
      } else {
        const parsed = TestRunSchema.safeParse(value);
        if (!parsed.success) {
          console.error('Invalid historical run requires privacy review');
          continue;
        }
        const run = parsed.data;
        const clean = minimalRun(run);
        if (changed(run, clean)) await kvs.entity('test_run').set(key, clean);
      }
    }
    const last = keys.at(-1);
    if (last !== undefined) state.after = last;
    else {
      delete state.after;
      if (state.table === 'runbook') state.table = 'test_run';
      else {
        state.table = 'runbook';
        state.next = clock() + WEEK;
      }
    }
    await kvs.set(CLEANUP, state);
    if (state.next > start) return;
  }
}
