import Resolver from '@forge/resolver';
import { z } from 'zod';
import type { AppInfo } from '../domain/appInfo';
import { ProjectInputSchema } from '../domain/incidents';
import type { RunbookListItem } from '../domain/records';
import { EVALUATOR_VERSION } from '../engine/version';
import { approveTest, createDraft, pageState, retireTest } from '../services/authoring';
import { appSpaceProbe, mapLimit, userAccess } from '../services/confluence';
import { ServiceError, TransientError } from '../services/errors';
import { createIncidentDraft, incidentView, type IncidentSource } from '../services/incidents';
import {
  createDemoIncidents,
  listResolvedIncidents,
  readIncident,
  remediationJira,
  userJira,
} from '../services/jira';
import { createRemediation, withRemediations } from '../services/remediation';
import { runPage } from '../services/runs';
import { authoringDeps, enqueueRun, runDeps } from '../services/runtime';

// Resolvers for the Custom UI. Thin adapters: identify the user and the page from the Forge
// context (never from the payload), call services, and map errors to safe messages.

const resolver = new Resolver();

const IdSchema = z.union([z.string(), z.number()]).transform(String);
const ContextSchema = z.object({
  accountId: z.string().min(1),
  siteUrl: z.string().optional(),
  extension: z.object({
    content: z.object({ id: IdSchema }).optional(),
    issue: z.object({ id: IdSchema }).optional(),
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

/** The incident is the issue the panel is open on: taken from the Forge context, never the payload. */
function requireIssue(request: Request): { accountId: string; issueId: string } {
  const parsed = ContextSchema.safeParse(request.context);
  if (!parsed.success) throw new ServiceError('FORBIDDEN', 'Sign in to use BLACKOUT.');
  const issueId = parsed.data.extension.issue?.id;
  if (!issueId || !/^\d+$/.test(issueId))
    throw new ServiceError('INVALID', 'Open BLACKOUT from a Jira incident.');
  return { accountId: parsed.data.accountId, issueId };
}

const asUser: IncidentSource = (issueIdOrKey) => readIncident(userJira(), issueIdOrKey);

function projectOf(request: Request): string {
  const parsed = ProjectInputSchema.safeParse(request.payload);
  if (!parsed.success) throw new ServiceError('INVALID', 'Enter a Jira project key, such as BLK.');
  return parsed.data.projectKey;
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
  handle('getPageState', async () => {
    const { accountId, pageId } = requirePage(request);
    const access = userAccess(accountId);
    return withRemediations(authoringDeps, access, await pageState(authoringDeps, access, pageId));
  }),
);

/** The site's base URL from the Forge context (https only), for links in Jira tickets. */
function siteOf(request: Request): string | undefined {
  const raw = ContextSchema.safeParse(request.context).data?.siteUrl;
  if (!raw) return undefined;
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

resolver.define('createRemediation', (request: Request) =>
  handle('createRemediation', () => {
    const { accountId, pageId } = requirePage(request);
    return createRemediation(
      authoringDeps,
      userAccess(accountId),
      remediationJira(userJira()),
      pageId,
      request.payload,
      siteOf(request),
    );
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

resolver.define('getIncident', (request: Request) =>
  handle('getIncident', () => {
    const { accountId, issueId } = requireIssue(request);
    return incidentView(authoringDeps, userAccess(accountId), asUser, issueId);
  }),
);

resolver.define('createIncidentTest', (request: Request) =>
  handle('createIncidentTest', async () => {
    const { accountId, issueId } = requireIssue(request);
    const created = await createIncidentDraft(
      authoringDeps,
      userAccess(accountId),
      asUser,
      issueId,
      request.payload,
      'EXTRACTED',
    );
    return { testId: created.testId, pageId: created.pageId };
  }),
);

resolver.define('listIncidents', (request: Request) =>
  handle('listIncidents', () => {
    identify(request);
    return listResolvedIncidents(userJira(), projectOf(request));
  }),
);

resolver.define('createDemoIncidents', (request: Request) =>
  handle('createDemoIncidents', () => {
    identify(request);
    return createDemoIncidents(userJira(), projectOf(request));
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
