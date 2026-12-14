import Resolver from '@forge/resolver';
import { z } from 'zod';
import type { AppInfo } from '../domain/appInfo';
import type { RunbookListItem } from '../domain/records';
import { EVALUATOR_VERSION } from '../engine/version';
import { approveTest, createDraft, pageState, retireTest } from '../services/authoring';
import { appSpaceProbe, mapLimit, userAccess } from '../services/confluence';
import { ServiceError, TransientError } from '../services/errors';
import { runPage } from '../services/runs';
import { authoringDeps, enqueueRun, runDeps } from '../services/runtime';

// Resolvers for the Custom UI. Thin adapters: identify the user and the page from the Forge
// context (never from the payload), call services, and map errors to safe messages.

const resolver = new Resolver();

const ContextSchema = z.object({
  accountId: z.string().min(1),
  extension: z.object({
    content: z.object({ id: z.union([z.string(), z.number()]).transform(String) }).optional(),
  }),
});

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

interface Request {
  readonly payload?: unknown;
  readonly context: unknown;
}

const MAX_LISTED_RUNBOOKS = 50;
/** Index pages read for the overview, so one request stays bounded. */
const MAX_LISTED_PAGES = 5;
/** Permission checks in flight at once for the overview (M8). */
const PERMISSION_CONCURRENCY = 5;

function identify(request: Request): { accountId: string; pageId?: string } {
  const parsed = ContextSchema.safeParse(request.context);
  if (!parsed.success) throw new ServiceError('FORBIDDEN', 'Sign in to use BLACKOUT.');
  const pageId = parsed.data.extension.content?.id;
  return { accountId: parsed.data.accountId, ...(pageId && /^\d+$/.test(pageId) ? { pageId } : {}) };
}

function requirePage(request: Request): { accountId: string; pageId: string } {
  const { accountId, pageId } = identify(request);
  if (!pageId) throw new ServiceError('INVALID', 'Open BLACKOUT from a Confluence page.');
  return { accountId, pageId };
}

async function handle<T>(operation: string, work: () => Promise<T>): Promise<Envelope<T>> {
  try {
    return { ok: true, data: await work() };
  } catch (error) {
    if (error instanceof ServiceError)
      return { ok: false, error: { code: error.code, message: error.message } };
    if (error instanceof TransientError) {
      return { ok: false, error: { code: 'UNAVAILABLE', message: 'BLACKOUT is busy. Try again shortly.' } };
    }
    console.error('ui: operation failed', operation, error instanceof Error ? error.name : 'unknown');
    return { ok: false, error: { code: 'INTERNAL', message: 'Something went wrong. Try again.' } };
  }
}

resolver.define('getAppInfo', (): AppInfo => ({ evaluatorVersion: EVALUATOR_VERSION }));

resolver.define('getPageState', (request: Request) =>
  handle('getPageState', () => {
    const { accountId, pageId } = requirePage(request);
    return pageState(authoringDeps, userAccess(accountId), pageId);
  }),
);

resolver.define('createTest', (request: Request) =>
  handle('createTest', async () => {
    const { accountId, pageId } = requirePage(request);
    const created = await createDraft(authoringDeps, userAccess(accountId), pageId, request.payload);
    return { testId: created.testId };
  }),
);

/**
 * Queues a run after a suite change. The change is already committed, so a failure here does not
 * fail the request: the hourly reconciliation runs the page instead (H4).
 */
async function queueTestChange(pageId: string): Promise<boolean> {
  try {
    await enqueueRun({ pageId, trigger: 'TEST_CHANGE' });
    return true;
  } catch (error) {
    console.warn(
      'ui: run not queued; reconciliation will run it',
      error instanceof Error ? error.name : 'unknown',
    );
    return false;
  }
}

resolver.define('approveTest', (request: Request) =>
  handle('approveTest', async () => {
    const { accountId } = identify(request);
    const approved = await approveTest(authoringDeps, userAccess(accountId), request.payload);
    return { ...approved, queued: await queueTestChange(approved.pageId) };
  }),
);

resolver.define('retireTest', (request: Request) =>
  handle('retireTest', async () => {
    const { accountId } = identify(request);
    const retired = await retireTest(authoringDeps, userAccess(accountId), request.payload);
    return { ...retired, queued: await queueTestChange(retired.pageId) };
  }),
);

resolver.define('runNow', (request: Request) =>
  handle('runNow', async () => {
    const { accountId, pageId } = requirePage(request);
    if (!(await userAccess(accountId).canView(pageId))) {
      throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
    }
    const outcome = await runPage(runDeps, pageId, 'RUN_NOW');
    if (outcome.kind === 'UNAVAILABLE') {
      const runbook = await authoringDeps.store.getRunbook(pageId);
      const space = runbook ? await appSpaceProbe(runbook.spaceId, pageId).catch(() => null) : null;
      console.warn('runNow: page unavailable', JSON.stringify({ pageId, observed: outcome.observed, space }));
    }
    return { kind: outcome.kind };
  }),
);

resolver.define('listRunbooks', (request: Request) =>
  handle('listRunbooks', async (): Promise<RunbookListItem[]> => {
    const { accountId } = identify(request);
    const access = userAccess(accountId);
    const listed: RunbookListItem[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_LISTED_PAGES && listed.length < MAX_LISTED_RUNBOOKS; page += 1) {
      const result = await authoringDeps.store.listRunbooks(cursor);
      const visible = await mapLimit(result.runbooks, PERMISSION_CONCURRENCY, (r) =>
        access.canView(r.pageId),
      );
      // Pages the user cannot view are omitted, not shown as restricted (D-020).
      for (const [i, { pageId, title, status, health }] of result.runbooks.entries()) {
        if (visible[i] && listed.length < MAX_LISTED_RUNBOOKS) listed.push({ pageId, title, status, health });
      }
      cursor = result.cursor;
      if (!cursor) break;
    }
    return listed;
  }),
);

export const handler = resolver.getDefinitions();
