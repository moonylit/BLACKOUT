import type { TestRun } from '../domain/records';
import { normalise, type NormalisedDoc } from '../engine/adf';
import { EVALUATOR_VERSION } from '../engine/version';
import type { PageReader } from './confluence';

const HASH_CHARS = 64;

export const hashOf = (doc: NormalisedDoc): string => doc.contentHash.slice(0, HASH_CHARS);

/**
 * Whether `run` evaluated the content the page has at that version number now. A version number
 * alone is not identity: Confluence reuses numbers when a historical version is deleted. Anything
 * that cannot be established (another evaluator, an unreadable page) counts as not matching, so a
 * cached result is then withheld as pending rather than shown as current.
 */
export async function runMatchesPage(pages: PageReader, run: TestRun): Promise<boolean> {
  return (await verifiedDocument(pages, run)) !== undefined;
}

export async function verifiedDocument(pages: PageReader, run: TestRun): Promise<NormalisedDoc | undefined> {
  if (run.evaluatorVersion !== EVALUATOR_VERSION) return undefined;
  const read = await pages.read(run.pageId, run.pageVersion).catch(() => undefined);
  if (!read?.ok || read.page.adf === null) return undefined;
  const doc = normalise(read.page.adf);
  return hashOf(doc) === run.contentHash ? doc : undefined;
}
