import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { PAYMENTS_TESTS, PAYMENTS_VERSIONS } from '../demo/paymentsRunbook';
import { approveTest, createDraft } from '../services/authoring';
import type { PageAccess } from '../services/confluence';
import { createDemoPage, isDemoPage, spaceIdForKey, updateDemoPage } from '../services/demoPages';
import { ServiceError } from '../services/errors';
import { runPage } from '../services/runs';
import { authoringDeps, enqueueRun, runDeps } from '../services/runtime';

// Development-only web trigger (D-025) that drives the real workflow without a browser:
// demo page versions, seeding the demo tests, Run now and a status summary. It is disabled
// unless BLACKOUT_DEV_TOKEN is set, which is done only in the development environment, and it
// only edits pages titled as BLACKOUT demo pages. Responses carry IDs, outcomes and reason
// codes only: no page text and no account IDs.

interface WebRequest {
  readonly headers?: Record<string, string[] | undefined>;
  readonly queryParameters?: Record<string, string[] | undefined>;
}

interface WebResponse {
  readonly statusCode: number;
  readonly headers: Record<string, string[]>;
  readonly body: string;
}

const HARNESS_ACCOUNT = 'blackout-dev-harness';
const TOKEN_HEADER = 'x-blackout-dev-token';

/** The harness acts for the developer who holds the token; it is not a Confluence user. */
const harnessAccess: PageAccess = {
  accountId: HARNESS_ACCOUNT,
  canView: () => Promise.resolve(true),
  canEdit: () => Promise.resolve(true),
};

const json = (statusCode: number, body: unknown): WebResponse => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body),
});

function authorized(request: WebRequest): boolean {
  const expected = process.env.BLACKOUT_DEV_TOKEN;
  if (!expected) return false;
  const header = Object.entries(request.headers ?? {}).find(([name]) => name.toLowerCase() === TOKEN_HEADER);
  const given = Buffer.from(header?.[1]?.[0] ?? '');
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

const param = (request: WebRequest, name: string): string | undefined => request.queryParameters?.[name]?.[0];
const PageIdSchema = z.string().regex(/^\d{1,20}$/);
const VariantSchema = z.enum(['v1', 'v2', 'v3', 'v4']);

function pageParam(request: WebRequest): string {
  const parsed = PageIdSchema.safeParse(param(request, 'pageId'));
  if (!parsed.success) throw new ServiceError('INVALID', 'pageId required');
  return parsed.data;
}

async function requireDemoPage(pageId: string): Promise<void> {
  if (!(await isDemoPage(pageId))) throw new ServiceError('FORBIDDEN', 'not a BLACKOUT demo page');
}

async function createPage(request: WebRequest): Promise<WebResponse> {
  const key = z
    .string()
    .regex(/^[A-Z][A-Z0-9]{1,20}$/)
    .safeParse(param(request, 'spaceKey'));
  if (!key.success) return json(400, { error: 'spaceKey required' });
  const spaceId = await spaceIdForKey(key.data);
  if (!spaceId) return json(404, { error: 'space not found' });
  const variant = VariantSchema.parse(param(request, 'variant') ?? 'v1');
  return json(
    200,
    await createDemoPage(spaceId, `Payments recovery ${String(Date.now())}`, PAYMENTS_VERSIONS[variant]),
  );
}

async function setPage(request: WebRequest): Promise<WebResponse> {
  const pageId = pageParam(request);
  const variant = VariantSchema.safeParse(param(request, 'variant'));
  if (!variant.success) return json(400, { error: 'variant must be v1..v4' });
  return json(200, await updateDemoPage(pageId, PAYMENTS_VERSIONS[variant.data], `demo ${variant.data}`));
}

async function seedTests(request: WebRequest): Promise<WebResponse> {
  const pageId = pageParam(request);
  await requireDemoPage(pageId);
  const created: string[] = [];
  for (const test of PAYMENTS_TESTS) {
    const draft = await createDraft(authoringDeps, harnessAccess, pageId, {
      title: test.title,
      procedure: test.procedure,
      assertions: test.assertions,
    });
    await approveTest(authoringDeps, harnessAccess, { testId: draft.testId, publishToPageAudience: true });
    created.push(draft.testId);
  }
  await enqueueRun({ pageId, trigger: 'TEST_CHANGE' });
  return json(200, { created });
}

async function run(request: WebRequest): Promise<WebResponse> {
  const pageId = pageParam(request);
  const outcome = await runPage(runDeps, pageId, 'RUN_NOW');
  return json(200, { kind: outcome.kind });
}

async function status(request: WebRequest): Promise<WebResponse> {
  const pageId = pageParam(request);
  const { store } = runDeps;
  const [runbook, latest, heads] = await Promise.all([
    store.getRunbook(pageId),
    store.latestRun(pageId),
    store.listTestCases(pageId),
  ]);
  const titles = new Map(heads.map((h) => [h.testId, h.title]));
  return json(200, {
    runbook: runbook && {
      status: runbook.status,
      health: runbook.health,
      suiteSeq: runbook.suiteSeq,
      latestRunOrder: runbook.latestRunOrder,
    },
    tests: heads.map((h) => ({ testId: h.testId, title: h.title, status: h.status, revision: h.revision })),
    latestRun: latest && {
      pageVersion: latest.pageVersion,
      trigger: latest.trigger,
      runOrder: latest.runOrder,
      finishedAt: latest.finishedAt,
      summary: latest.summary,
      warnings: latest.warnings,
      results: latest.results.map((r) => ({
        title: titles.get(r.testId),
        outcome: r.outcome,
        transition: r.transition,
        lastPassingVersion: r.lastPassingVersion,
        attribution: r.attribution && {
          status: r.attribution.status,
          ...(r.attribution.status === 'VERIFIED'
            ? { version: r.attribution.version }
            : { afterVersion: r.attribution.afterVersion, byVersion: r.attribution.byVersion }),
        },
        reasons: r.assertions.map((a) => `${a.id}:${a.reason}`),
      })),
    },
  });
}

const OPS: Readonly<Record<string, (request: WebRequest) => Promise<WebResponse>>> = {
  'create-page': createPage,
  'set-page': setPage,
  'seed-tests': seedTests,
  run,
  status,
};

export async function handler(request: WebRequest): Promise<WebResponse> {
  if (!authorized(request)) return json(404, { error: 'not found' });
  const op = OPS[param(request, 'op') ?? ''];
  if (!op) return json(404, { error: 'unknown op', ops: Object.keys(OPS) });
  try {
    return await op(request);
  } catch (error) {
    if (error instanceof ServiceError) return json(400, { error: error.code });
    console.error('dev-harness: op failed', error instanceof Error ? error.name : 'unknown');
    return json(500, { error: 'failed' });
  }
}
