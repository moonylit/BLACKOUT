import { createHash } from 'node:crypto';
import {
  CreateIncidentTestInputSchema,
  pageIdFrom,
  type IncidentLink,
  type IncidentView,
  type LinkedTestView,
} from '../domain/incidents';
import type { TestCase } from '../domain/records';
import type { SourceRef } from '../domain/schemas';
import { canSeeSources, saveDraft, type AuthoringDeps } from './authoring';
import { mapLimit, type PageAccess } from './confluence';
import { isTransientStatus, ServiceError, TransientError } from './errors';
import { extractCandidates } from './extraction';
import type { Incident, IncidentRead } from './jira';
import { checkProposal } from './proposalCheck';

// Incident → draft tests (ARCHITECTURE §7.4). The incident is read as the user every time, so
// Jira decides who may use it; sources are recomputed here from that read, never taken from the
// caller, so a draft always cites text that is really in the incident.

/** Reads an incident as the signed-in user. */
export type IncidentSource = (issueIdOrKey: string) => Promise<IncidentRead>;

const LINK_CHECK_CONCURRENCY = 5;

async function loadIncident(source: IncidentSource, issueIdOrKey: string): Promise<Incident> {
  const read = await source(issueIdOrKey);
  if (read.ok) return read.incident;
  if (isTransientStatus(read.status)) throw new TransientError(read.status, read.retryAfterSeconds);
  throw new ServiceError('FORBIDDEN', 'You cannot view this incident in Jira.');
}

/** A linked test the user may see, or undefined (D-019, D-020). */
async function linkedView(
  deps: AuthoringDeps,
  access: PageAccess,
  link: IncidentLink,
): Promise<LinkedTestView | undefined> {
  const head = await deps.store.getTestCase(link.testId);
  if (!head || !(await access.canView(head.pageId))) return undefined;
  // A title is published only once a revision was approved; until then it is incident content.
  const published = head.revision > 0;
  const draftVisible =
    head.status === 'DRAFT' &&
    head.draft !== undefined &&
    (await access.canEdit(head.pageId)) &&
    (await canSeeSources(access, head.draft));
  if (!published && !draftVisible) return undefined;
  const runbook = await deps.store.getRunbook(head.pageId);
  return {
    testId: head.testId,
    pageId: head.pageId,
    title: head.title,
    pageTitle: (await access.viewedTitle?.(head.pageId)) ?? runbook?.title ?? `Page ${head.pageId}`,
    status: head.status,
  };
}

/** What the incident panel shows: the incident, its recovery steps and the tests made from it. */
export async function incidentView(
  deps: AuthoringDeps,
  access: PageAccess,
  source: IncidentSource,
  issueId: string,
): Promise<IncidentView> {
  const incident = await loadIncident(source, issueId);
  const links = await deps.store.listIncidentLinks(incident.issueId);
  const tests = await mapLimit(links, LINK_CHECK_CONCURRENCY, (link) => linkedView(deps, access, link));
  return {
    issueId: incident.issueId,
    issueKey: incident.issueKey,
    summary: incident.summary,
    status: incident.status,
    resolved: incident.resolved,
    // Only a resolved incident documents a recovery that worked.
    candidates: incident.resolved ? extractCandidates(incident) : [],
    tests: tests.filter((t): t is LinkedTestView => t !== undefined),
  };
}

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');

/**
 * Saves a draft test built from the incident's recovery steps on the chosen runbook page. The
 * caller names the steps by candidate ID; their excerpts become the draft's sources.
 */
export async function createIncidentDraft(
  deps: AuthoringDeps,
  access: PageAccess,
  source: IncidentSource,
  issueId: string,
  input: unknown,
  origin: 'EXTRACTED' | 'ROVO',
): Promise<TestCase> {
  const parsed = CreateIncidentTestInputSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError('INVALID', 'The test is not valid. Check every field.');
  const pageId = pageIdFrom(parsed.data.pageId);
  if (!pageId) throw new ServiceError('INVALID', 'Choose the runbook: a Confluence page link or page ID.');
  const incident = await loadIncident(source, issueId);
  if (!incident.resolved) {
    throw new ServiceError('INVALID', 'Resolve the incident before making tests from its recovery.');
  }
  const wanted = new Set(parsed.data.candidateIds);
  const chosen = extractCandidates(incident).filter((c) => wanted.has(c.id));
  if (chosen.length !== wanted.size) {
    throw new ServiceError(
      'CONFLICT',
      'The incident changed. Reload it and choose its recovery steps again.',
    );
  }
  if (origin === 'ROVO') {
    checkProposal(
      parsed.data.assertions,
      chosen.map((c) => c.excerpt),
    );
  }
  const sources: SourceRef[] = chosen.map((c) => ({
    issueKey: incident.issueKey,
    issueId: incident.issueId,
    field: c.field,
    ...(c.commentId ? { commentId: c.commentId } : {}),
    excerpt: c.excerpt,
    excerptHash: sha256(c.excerpt),
  }));
  return saveDraft(deps, access, pageId, parsed.data, {
    sources,
    origin,
    links: [{ issueId: incident.issueId }],
  });
}
