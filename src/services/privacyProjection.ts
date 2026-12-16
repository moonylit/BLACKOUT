import { createHash } from 'node:crypto';
import { kvs } from '@forge/kvs';
import { z } from 'zod';
import type { Runbook, StoredRevision, TestCase, TestRun } from '../domain/records';
import type { Remediation } from '../domain/remediation';
import type { SourceRef } from '../domain/schemas';

// Installation-local pseudonymous suppression and cadence metadata. No directory of
// raw IDs. These keys are still sensitive and are never returned to callers or logged.
export const markerKey = (id: string) => 'privacy:' + createHash('sha256').update(id).digest('hex');
export const MarkerSchema = z.object({
  epoch: z.number().optional(),
  oldest: z.number().optional(),
  due: z.number().optional(),
  closed: z.boolean().optional(),
  invalidThrough: z.number().optional(),
});
export type Marker = z.infer<typeof MarkerSchema>;
export async function readMarker(key: string): Promise<Marker> {
  const raw: unknown = await kvs.get(key);
  return raw === undefined ? {} : MarkerSchema.parse(raw);
}
export function reportable(id: string | undefined): id is string {
  return !!id && id !== 'unknown' && /^[a-zA-Z0-9:-]{1,128}$/.test(id);
}
export async function retainActor(id: string | undefined, at: string): Promise<boolean> {
  if (!reportable(id)) return false;
  const marker = await readMarker(markerKey(id));
  return !marker.closed && (marker.invalidThrough === undefined || Date.parse(at) > marker.invalidThrough);
}

// The calling user's existing metadata read supplies the current title. The persisted
// fallback is deliberately independent of the source document, even on reconciliation.
export const minimalRunbook = (r: Runbook): Runbook => ({ ...r, title: 'Page ' + r.pageId });

// Quote text and its digest are only useful during live proposal validation. Keep
// every reference necessary to recheck issue and comment permissions.
function reference(source: SourceRef): SourceRef {
  const copy = { ...source };
  delete copy.excerpt;
  delete copy.excerptHash;
  return copy;
}

export async function minimalCase(head: TestCase): Promise<TestCase> {
  const copy = structuredClone(head);
  if (!(await retainActor(head.createdBy, head.createdAt))) delete copy.createdBy;
  if (copy.draft) {
    delete copy.draft.authoredBy; // duplicate of the head's creator
    copy.draft.sources = copy.draft.sources.map(reference);
  }
  return copy;
}
export async function minimalRevision(revision: StoredRevision): Promise<StoredRevision> {
  const copy = { ...revision, sources: revision.sources.map(reference) };
  delete copy.authoredBy; // the creator is recorded once, on the test
  if (!(await retainActor(copy.approvedBy, copy.approvedAt ?? copy.createdAt))) delete copy.approvedBy;
  return copy;
}
export async function minimalRemediation(record: Remediation): Promise<Remediation> {
  const copy = { ...record };
  if (copy.status !== 'CLAIMED' || !(await retainActor(copy.claimedBy, copy.claimedAt)))
    delete copy.claimedBy;
  return copy;
}

// History needs outcomes, versions and reasons, not editor identities, quoted
// page blocks or free-form evaluator detail. Use this projection on EVERY write.
export function minimalRun(run: TestRun): TestRun {
  const copy = structuredClone(run);
  delete copy.pageVersionAuthor;
  for (const result of copy.results) {
    if (result.attribution?.status === 'VERIFIED') {
      delete result.attribution.authorId;
      result.attribution.authorRemoved = true;
    }
    result.explanation = result.outcome;
    for (const a of result.assertions) {
      delete a.detail;
      a.matched = [];
      a.negated = [];
    }
  }
  return copy;
}
