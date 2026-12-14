import { z } from 'zod';
import { pageIdFrom } from '../domain/incidents';
import type { ChecksPreview } from '../domain/records';
import { AssertionListSchema, type Assertion } from '../domain/schemas';
import { normalise } from '../engine/adf';
import { evaluateTest } from '../engine/evaluate';
import type { PageAccess, PageReader } from './confluence';
import { ServiceError } from './errors';

// How checks evaluate on a page's current version, before or after they are saved (D-032,
// D-033). The same engine as a run, read as the app; nothing is stored, so a preview can never
// become a result or a regression. Only outcomes and reason codes are returned, never page text.

/** Evaluates checks on the page's current version, or undefined when it cannot be read. */
export async function evaluateChecks(
  pages: PageReader,
  pageId: string,
  assertions: readonly Assertion[],
): Promise<ChecksPreview | undefined> {
  const read = await pages.read(pageId).catch(() => undefined);
  if (!read?.ok || read.page.adf === null) return undefined;
  const evaluation = evaluateTest(normalise(read.page.adf), {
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
    checks: evaluation.assertions.map((a) => ({ id: a.id, outcome: a.outcome, reason: a.reason })),
  };
}

const PreviewInputSchema = z.object({ page: z.string().min(1).max(2000), assertions: AssertionListSchema });

/** A preview for the UI: the page must be one the user can view. */
export async function previewChecks(
  pages: PageReader,
  access: PageAccess,
  input: unknown,
): Promise<ChecksPreview | null> {
  const parsed = PreviewInputSchema.safeParse(input);
  const pageId = parsed.success ? pageIdFrom(parsed.data.page) : undefined;
  if (!parsed.success || !pageId)
    throw new ServiceError('INVALID', 'Choose a runbook and complete the checks.');
  if ((await access.viewedVersion(pageId)) === undefined) {
    throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  }
  return (await evaluateChecks(pages, pageId, parsed.data.assertions)) ?? null;
}
