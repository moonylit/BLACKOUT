import { createHash } from 'node:crypto';
import {
  checkKey,
  confluencePageLinks,
  coversProposal,
  linksIn,
  CreateIncidentTestInputSchema,
  pageIdFrom,
  type Candidate,
  type IncidentLink,
  type IncidentListItem,
  type IncidentView,
  type LinkedTestView,
} from '../domain/incidents';
import type { TestCase } from '../domain/records';
import type { Assertion, SourceRef } from '../domain/schemas';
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

/** A test made from this incident, with the checks and source references the user may see. */
interface LinkedTest {
  readonly view: LinkedTestView;
  readonly checks: readonly Assertion[];
  /** Where in the incident its steps came from: no quoted text is stored, only the place. */
  readonly sources: readonly SourceRef[];
}

/** A linked test the user may see, with the checks they may see; undefined when hidden (D-019, D-020). */
async function linkedView(
  deps: AuthoringDeps,
  access: PageAccess,
  link: IncidentLink,
): Promise<LinkedTest | undefined> {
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
  const approved =
    head.status === 'APPROVED' ? await deps.store.getRevision(head.testId, head.revision) : undefined;
  return {
    view: {
      testId: head.testId,
      pageId: head.pageId,
      title: head.title,
      pageTitle: (await access.viewedTitle?.(head.pageId)) ?? runbook?.title ?? `Page ${head.pageId}`,
      status: head.status,
    },
    checks: [...(approved?.assertions ?? []), ...(draftVisible && head.draft ? head.draft.assertions : [])],
    sources: [...(approved?.sources ?? []), ...(draftVisible && head.draft ? head.draft.sources : [])],
  };
}

/**
 * Steps already in a visible draft or approved test; approved wins over draft. A step counts when
 * a test has its proposed check, or the check after an edit that shortened its phrase, taken from
 * the same place in this incident (description, or the same comment).
 */
function savedStepsOf(
  issueId: string,
  candidates: readonly Candidate[],
  linked: readonly LinkedTest[],
): IncidentView['savedSteps'] {
  const status = new Map<string, 'DRAFT' | 'APPROVED'>();
  const mark = (id: string, found: 'DRAFT' | 'APPROVED') => {
    if (status.get(id) !== 'APPROVED') status.set(id, found);
  };
  for (const { view, checks, sources } of linked) {
    if (view.status === 'RETIRED') continue;
    for (const c of candidates) {
      const key = checkKey(c.proposal);
      if (key !== undefined && checks.some((check) => checkKey(check) === key)) {
        mark(c.id, view.status);
        continue;
      }
      const fromHere = sources.some(
        (s) => s.issueId === issueId && s.field === c.field && (s.commentId ?? '') === (c.commentId ?? ''),
      );
      if (fromHere && checks.some((check) => coversProposal(check, c.proposal))) mark(c.id, view.status);
    }
  }
  return candidates.flatMap((c) => {
    const found = status.get(c.id);
    return found ? [{ id: c.id, status: found }] : [];
  });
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
  const linked = (
    await mapLimit(links, LINK_CHECK_CONCURRENCY, (link) => linkedView(deps, access, link))
  ).filter((l) => l !== undefined);
  // Only a resolved incident documents a recovery that worked.
  const candidates = incident.resolved ? extractCandidates(incident) : [];
  return {
    issueId: incident.issueId,
    issueKey: incident.issueKey,
    summary: incident.summary,
    status: incident.status,
    resolved: incident.resolved,
    candidates,
    tests: linked.map((l) => l.view),
    savedSteps: savedStepsOf(incident.issueId, candidates, linked),
    linkedPages: await linkedPagesOf(access, incident),
  };
}

const MAX_LINKED_PAGES = 5;

/**
 * Confluence pages the incident links to that the user can view on this site, so the panel can
 * offer them as the runbook. Only IDs and the titles the user sees are returned; a link that
 * cannot be checked is left out.
 */
async function linkedPagesOf(
  access: PageAccess,
  incident: Incident,
): Promise<{ pageId: string; title: string }[]> {
  const links = [incident.description, ...incident.comments.map((c) => c.body)].flatMap(linksIn);
  const pages = confluencePageLinks(links).slice(0, MAX_LINKED_PAGES);
  const checked = await mapLimit(pages, LINK_CHECK_CONCURRENCY, async ({ pageId, origin }) => {
    try {
      if (!(await access.canView(pageId))) return undefined;
      // A link to another site with the same page ID is not this page.
      const site = await access.siteUrl?.(pageId);
      if (origin && site && origin !== site) return undefined;
      return { pageId, title: (await access.viewedTitle?.(pageId)) ?? `Page ${pageId}` };
    } catch {
      return undefined;
    }
  });
  return checked.filter((p) => p !== undefined);
}

/**
 * Marks the listed incidents that already have tests, counting only tests the incident panel
 * would show this user (D-019, D-020). A count that cannot be read is left off, never guessed.
 */
export async function withTestMarks(
  deps: AuthoringDeps,
  access: PageAccess,
  items: readonly IncidentListItem[],
): Promise<IncidentListItem[]> {
  return mapLimit(items, LINK_CHECK_CONCURRENCY, async (item) => {
    if (!item.issueId) return item;
    try {
      const links = await deps.store.listIncidentLinks(item.issueId);
      const seen = new Set<string>();
      let approved = 0;
      let drafts = 0;
      for (const link of links) {
        if (seen.has(link.testId)) continue;
        seen.add(link.testId);
        const linked = await linkedView(deps, access, link);
        if (linked?.view.status === 'APPROVED') approved += 1;
        else if (linked?.view.status === 'DRAFT') drafts += 1;
      }
      return approved + drafts > 0 ? { ...item, tests: { approved, drafts } } : item;
    } catch {
      return item;
    }
  });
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
