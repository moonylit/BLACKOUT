import api from '@forge/api';
import Resolver from '@forge/resolver';
import { z } from 'zod';
import type { AppInfo } from '../domain/appInfo';
import { ProjectInputSchema } from '../domain/incidents';
import type { PageReport, RunbookListItem } from '../domain/records';
import { EVALUATOR_VERSION } from '../engine/version';
import { alertsView, setAlerts } from '../services/alerts';
import {
  approveTest,
  createDraft,
  discardEdit,
  pageState,
  retireTest,
  reviseTest,
} from '../services/authoring';
import { appSpaceProbe, userAccess, userPages, userSpacePages } from '../services/confluence';
import { coverageGaps } from '../services/coverage';
import { ServiceError, TransientError } from '../services/errors';
import { runHistory } from '../services/history';
import { createIncidentDraft, incidentView, withTestMarks, type IncidentSource } from '../services/incidents';
import { visibleRunbooks } from '../services/insight';
import { listResolvedIncidents, readIncident, remediationJira, userJira } from '../services/jira';
import { previewChecks } from '../services/preview';
import { suggestPageTests } from '../services/pageSuggestions';
import { createRemediation, withRemediations } from '../services/remediation';
import { restoreView } from '../services/restore';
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
  if (!parsed.success) throw new ServiceError('INVALID', 'Enter a Jira project key.');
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

const PageIdInputSchema = z.object({ pageId: z.string().regex(/^\d{1,20}$/) });

/** A page chosen in the UI (global page): only a well-formed ID, checked as the user below. */
function pageFromPayload(request: Request): string {
  const parsed = PageIdInputSchema.safeParse(request.payload);
  if (!parsed.success) throw new ServiceError('INVALID', 'Choose a runbook.');
  return parsed.data.pageId;
}

/**
 * The page view and its history. `pageState` refuses pages the user cannot view; the history is
 * best effort, so a failure to read it never hides the page view.
 */
async function reportOf(accountId: string, pageId: string): Promise<PageReport> {
  const access = userAccess(accountId);
  const state = await withRemediations(authoringDeps, access, await pageState(authoringDeps, access, pageId));
  const history = await runHistory(authoringDeps.store, access, pageId).catch(() => ({
    pageId,
    versions: [],
    remediations: { open: 0, pending: 0, resolved: 0 },
  }));
  return { state, history };
}

resolver.define('getPageState', (request: Request) =>
  handle('getPageState', () => {
    const { accountId, pageId } = requirePage(request);
    return reportOf(accountId, pageId);
  }),
);

resolver.define('getRunbookReport', (request: Request) =>
  handle('getRunbookReport', () => reportOf(identify(request).accountId, pageFromPayload(request))),
);

resolver.define('getRunHistory', (request: Request) =>
  handle('getRunHistory', () =>
    runHistory(authoringDeps.store, userAccess(identify(request).accountId), pageFromPayload(request)),
  ),
);

resolver.define('previewChecks', (request: Request) =>
  handle('previewChecks', () =>
    previewChecks(
      authoringDeps.pages,
      userAccess(identify(request).accountId),
      request.payload,
      authoringDeps.store,
    ),
  ),
);

resolver.define('getRestoreView', (request: Request) =>
  handle('getRestoreView', () => {
    const { accountId, pageId } = identify(request);
    const target = pageId ?? pageFromPayload(request);
    return restoreView(authoringDeps.store, userPages, userAccess(accountId), target, request.payload);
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

// From the byline the page is the one open; from the full report it is the one chosen there.
// Either way the service requires edit rights on that page and the test to belong to it.
resolver.define('createRemediation', (request: Request) =>
  handle('createRemediation', () => {
    const { accountId, pageId } = identify(request);
    return createRemediation(
      authoringDeps,
      userAccess(accountId),
      remediationJira(userJira()),
      pageId ?? pageFromPayload(request),
      request.payload,
      siteOf(request),
    );
  }),
);

resolver.define('getAlerts', (request: Request) =>
  handle('getAlerts', () => {
    const { accountId, pageId } = identify(request);
    return alertsView(authoringDeps, userAccess(accountId), pageId ?? pageFromPayload(request));
  }),
);

resolver.define('setAlerts', (request: Request) =>
  handle('setAlerts', () => {
    const { accountId, pageId } = identify(request);
    return setAlerts(
      authoringDeps,
      userAccess(accountId),
      remediationJira(userJira()),
      remediationJira(api.asApp()),
      pageId ?? pageFromPayload(request),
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
 * fail the request: the hourly reconciliation runs the page instead.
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

resolver.define('reviseTest', (request: Request) =>
  handle('reviseTest', () =>
    reviseTest(authoringDeps, userAccess(identify(request).accountId), request.payload),
  ),
);

resolver.define('discardEdit', (request: Request) =>
  handle('discardEdit', () =>
    discardEdit(authoringDeps, userAccess(identify(request).accountId), request.payload),
  ),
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
  handle('listIncidents', async () => {
    const { accountId } = identify(request);
    const incidents = await listResolvedIncidents(userJira(), projectOf(request));
    return withTestMarks(authoringDeps, userAccess(accountId), incidents);
  }),
);

resolver.define('listRunbooks', (request: Request) =>
  handle('listRunbooks', (): Promise<RunbookListItem[]> => {
    const { accountId } = identify(request);
    return visibleRunbooks(authoringDeps.store, userAccess(accountId));
  }),
);

resolver.define('suggestPageTests', (request: Request) =>
  handle('suggestPageTests', () => {
    const { accountId, pageId } = requirePage(request);
    return suggestPageTests(authoringDeps, userAccess(accountId), userPages, pageId);
  }),
);

resolver.define('listCoverageGaps', (request: Request) =>
  handle('listCoverageGaps', () => {
    const { accountId } = identify(request);
    return coverageGaps(authoringDeps.store, userAccess(accountId), userSpacePages);
  }),
);

export const handler = resolver.getDefinitions();
