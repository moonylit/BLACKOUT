import { z } from 'zod';
import { TestIdSchema, type RestorePassage, type RestoreView } from '../domain/records';
import { normalise, type Block, type NormalisedDoc } from '../engine/adf';
import { evaluateTest } from '../engine/evaluate';
import type { PageAccess, PageReader } from './confluence';
import { ServiceError } from './errors';
import type { Store } from './store';

// The restore view of a failing test (D-035): the exact text that satisfied each failed check on
// the last page version where the test passed. The version is read live from the page's own
// history and evaluated again with the same test revision; nothing is stored, and nothing is
// written back to the page.

/** Passages returned for one test, across its failed checks. */
export const MAX_RESTORE_PASSAGES = 12;
/** Characters of one passage; longer blocks are cut and marked. */
export const MAX_PASSAGE_CHARS = 2000;
const SECTION_SEPARATOR = ' › ';

const RestoreInputSchema = z.object({ testId: TestIdSchema });

function passageOf(block: Block, current: ReadonlySet<string> | undefined): RestorePassage {
  const truncated = block.text.length > MAX_PASSAGE_CHARS;
  return {
    section: block.sectionPath.join(SECTION_SEPARATOR),
    kind: block.kind,
    text: truncated ? `${block.text.slice(0, MAX_PASSAGE_CHARS - 1)}…` : block.text,
    truncated,
    ...(current ? { presentNow: current.has(block.text) } : {}),
  };
}

/**
 * For each failed check, the blocks of `passing` that its evaluation matched, in page order and
 * at most `MAX_RESTORE_PASSAGES` in all. A check with nothing to restore (for example one that
 * passes when text is absent) gets an empty list.
 */
export function restorePassages(
  passing: NormalisedDoc,
  matchedBlockIds: ReadonlyMap<string, readonly string[]>,
  failedChecks: readonly string[],
  current: NormalisedDoc | undefined,
): { id: string; passages: RestorePassage[] }[] {
  const blocks = new Map(passing.blocks.map((b) => [b.blockId, b]));
  const now = current ? new Set(current.blocks.map((b) => b.text)) : undefined;
  let budget = MAX_RESTORE_PASSAGES;
  return failedChecks.map((id) => {
    const found = [...new Set(matchedBlockIds.get(id) ?? [])]
      .map((blockId) => blocks.get(blockId))
      .filter((b): b is Block => b !== undefined)
      .sort((a, b) => a.order - b.order);
    const kept = found.slice(0, Math.max(0, budget));
    budget -= kept.length;
    return { id, passages: kept.map((b) => passageOf(b, now)) };
  });
}

/**
 * The restore view for one failing test of the page. The user must be able to view the page;
 * both versions are read with `pages`, which production wires to the signed-in user, so the
 * text shown is exactly what Confluence's own page history shows them.
 */
export async function restoreView(
  store: Store,
  pages: PageReader,
  access: PageAccess,
  pageId: string,
  input: unknown,
): Promise<RestoreView> {
  const parsed = RestoreInputSchema.safeParse(input);
  if (!parsed.success) throw new ServiceError('INVALID', 'Choose a failing test.');
  if ((await access.viewedVersion(pageId)) === undefined) {
    throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  }
  const runbook = await store.getRunbook(pageId);
  const run = runbook?.latestRunKey ? await store.getRun(runbook.latestRunKey) : undefined;
  const result = run?.results.find((r) => r.testId === parsed.data.testId);
  if (!runbook || !run || run.epoch !== runbook.epoch || !result || result.outcome === 'PASS') {
    throw new ServiceError('NOT_FOUND', 'This test is not failing in the latest results.');
  }
  const lastPassingVersion = result.lastPassingVersion;
  if (lastPassingVersion === undefined) {
    throw new ServiceError('NOT_FOUND', 'This test has not passed on any version of this page yet.');
  }
  const revision = await store.getRevision(result.testId, result.revision);
  if (!revision) throw new ServiceError('NOT_FOUND', 'This test is no longer available.');

  const [then, now] = await Promise.all([
    pages.read(pageId, lastPassingVersion).catch(() => undefined),
    pages.read(pageId).catch(() => undefined),
  ]);
  const currentVersion = now?.ok ? now.page.version : run.pageVersion;
  const base = { pageId, lastPassingVersion, currentVersion };
  if (!then?.ok || then.page.adf === null) return { status: 'UNREADABLE', ...base };

  const passing = normalise(then.page.adf);
  const evaluation = evaluateTest(passing, revision);
  if (evaluation.outcome !== 'PASS') return { status: 'NOT_REPRODUCED', ...base };

  const matched = new Map(evaluation.assertions.map((a) => [a.id, a.matched.map((m) => m.blockId)]));
  const failed = result.assertions.filter((a) => a.outcome !== 'PASS').map((a) => a.id);
  const current = now?.ok && now.page.adf !== null ? normalise(now.page.adf) : undefined;
  return { status: 'READY', ...base, checks: restorePassages(passing, matched, failed, current) };
}
