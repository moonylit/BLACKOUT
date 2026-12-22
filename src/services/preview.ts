import { z } from 'zod';
import { pageIdFrom } from '../domain/incidents';
import type { ChecksPreview } from '../domain/records';
import { AssertionListSchema, type Assertion, type TestRevision } from '../domain/schemas';
import { normalise, type NormalisedDoc } from '../engine/adf';
import { evaluateSuite, evaluateTest } from '../engine/evaluate';
import type { PageAccess, PageReader } from './confluence';
import { ServiceError } from './errors';
import type { Store } from './store';
import { suiteMembers } from './suite';

// How checks evaluate on a page's current version, before or after they are saved (D-032,
// D-033). The same engine as a run, read as the app; nothing is stored, so a preview can never
// become a result or a regression. Only outcomes and reason codes are returned, never page text.

const asTest = (assertions: readonly Assertion[]): TestRevision => ({
  testId: 'preview',
  revision: 1,
  procedure: 'preview',
  assertions: [...assertions],
  sources: [],
  origin: 'MANUAL',
  authoredBy: 'preview',
  publishedToPageAudience: false,
});

/** The page's approved tests as they run now; none when the page has no runbook. */
export async function approvedRevisions(store: Store, pageId: string): Promise<TestRevision[]> {
  const runbook = await store.getRunbook(pageId);
  if (!runbook) return [];
  const members = await suiteMembers(store, runbook);
  const revisions = await Promise.all(members.map((m) => store.getRevision(m.testId, m.revision)));
  return revisions.filter((r): r is NonNullable<typeof r> => r !== undefined);
}

/**
 * For each check, whether an approved test already checks the same text: the check passes on the
 * page, and a passing check of an approved test matched one of the same blocks. So a step written
 * as an action and approved as a config value, or saved with a shorter phrase, still counts.
 */
export function coveredByApproved(
  doc: NormalisedDoc,
  approved: readonly TestRevision[],
  assertions: readonly Assertion[],
): boolean[] {
  if (approved.length === 0 || assertions.length === 0) return assertions.map(() => false);
  const blocks = new Set(
    evaluateSuite(doc, approved).flatMap((t) =>
      t.assertions.filter((a) => a.outcome === 'PASS').flatMap((a) => a.matched.map((m) => m.blockId)),
    ),
  );
  // Each check on its own, so one check's outcome never depends on another's.
  return assertions.map((a) => {
    const [result] = evaluateTest(doc, asTest([a])).assertions;
    return result?.outcome === 'PASS' && result.matched.some((m) => blocks.has(m.blockId));
  });
}

/**
 * Evaluates checks on the page's current version, or undefined when it cannot be read. With the
 * page's approved tests, each check also says whether one of them already covers it.
 */
export async function evaluateChecks(
  pages: PageReader,
  pageId: string,
  assertions: readonly Assertion[],
  approved?: readonly TestRevision[],
): Promise<ChecksPreview | undefined> {
  const read = await pages.read(pageId).catch(() => undefined);
  if (!read?.ok || read.page.adf === null) return undefined;
  const doc = normalise(read.page.adf);
  const covered = approved ? coveredByApproved(doc, approved, assertions) : undefined;
  const evaluation = evaluateTest(doc, {
    testId: 'preview',
    revision: 1,
    procedure: 'preview',
    assertions: [...assertions],
    sources: [],
    origin: 'MANUAL',
    authoredBy: 'preview',
    publishedToPageAudience: false,
  });
  return {
    pageVersion: read.page.version,
    outcome: evaluation.outcome,
    checks: evaluation.assertions.map((a, i) => ({
      id: a.id,
      outcome: a.outcome,
      reason: a.reason,
      ...(covered ? { covered: covered[i] ?? false } : {}),
    })),
  };
}

const PreviewInputSchema = z.object({ page: z.string().min(1).max(2000), assertions: AssertionListSchema });

/** A preview for the UI: the page must be one the user can view. */
export async function previewChecks(
  pages: PageReader,
  access: PageAccess,
  input: unknown,
  /** With the store, each check also says whether an approved test on the page covers it. */
  store?: Store,
): Promise<ChecksPreview | null> {
  const parsed = PreviewInputSchema.safeParse(input);
  const pageId = parsed.success ? pageIdFrom(parsed.data.page) : undefined;
  if (!parsed.success || !pageId)
    throw new ServiceError('INVALID', 'Choose a runbook and complete the checks.');
  if ((await access.viewedVersion(pageId)) === undefined) {
    throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  }
  const approved = store ? await approvedRevisions(store, pageId) : undefined;
  return (await evaluateChecks(pages, pageId, parsed.data.assertions, approved)) ?? null;
}
