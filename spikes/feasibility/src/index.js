// Feasibility checks F1, F2, F4 and F5. Records metadata only: never page or issue text.
import api, { route } from '@forge/api';
import { Queue } from '@forge/events';
import { kvs, Filter, FilterConditions, WhereConditions } from '@forge/kvs';
import { timingSafeEqual } from 'node:crypto';

const queue = new Queue({ key: 'spike-queue' });
const CONSUMER_HOLD_MS = 2000;
const QUEUE_EVENTS = 5;
const ORDER_WIDTH = 10;

const json = (statusCode, body) => ({
  statusCode,
  headers: { 'Content-Type': ['application/json'] },
  body: JSON.stringify(body),
});

const order = (n) => String(n).padStart(ORDER_WIDTH, '0');
const errorCode = (e) => e?.code ?? e?.name ?? 'UNKNOWN';
const installOf = (context) => context?.installContext ?? null;

function authorized(request) {
  const expected = process.env.SPIKE_TOKEN;
  if (!expected) return false;
  const header = Object.entries(request.headers ?? {}).find(
    ([name]) => name.toLowerCase() === 'x-spike-token',
  );
  const given = Buffer.from(header?.[1]?.[0] ?? '');
  const wanted = Buffer.from(expected);
  return given.length === wanted.length && timingSafeEqual(given, wanted);
}

const param = (request, name) => request.queryParameters?.[name]?.[0];

async function listPrefix(prefix) {
  const out = [];
  let cursor;
  do {
    let q = kvs.query().where('key', WhereConditions.beginsWith(prefix)).limit(100);
    if (cursor) q = q.cursor(cursor);
    const page = await q.getMany();
    out.push(...page.results);
    cursor = page.nextCursor;
  } while (cursor);
  return out;
}

// ---------- Triggers (F1 + F2) ----------

export async function onPage(event, context) {
  const content = event.content ?? {};
  const record = {
    eventType: event.eventType,
    pageId: content.id,
    version: content.version?.number,
    subType: content.subType ?? null,
    status: content.status,
    updateTrigger: event.updateTrigger ?? null,
    selfGenerated: event.selfGenerated ?? null,
    latencyMs: event.eventCreatedDate ? Date.now() - Date.parse(event.eventCreatedDate) : null,
    installContext: installOf(context),
    at: new Date().toISOString(),
  };
  const short = String(event.eventType).split(':')[2];
  await kvs.set(`f2:${content.id}:${record.version}:${short}:${Date.now()}`, record);

  const jira = await kvs.get('f1:jira');
  const cross = {
    product: 'confluence',
    installContext: installOf(context),
    pageId: content.id,
    sawOtherProduct: Boolean(jira),
    otherInstallContext: jira?.installContext ?? null,
    crossCallStatus: null,
    at: record.at,
  };
  if (jira?.issueId) {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${jira.issueId}?fields=status`);
    cross.crossCallStatus = res.status;
  }
  await kvs.set('f1:confluence', cross);
  console.log('page event', JSON.stringify({ ...record, sawJira: cross.sawOtherProduct }));
}

export async function onIssue(event, context) {
  const confluence = await kvs.get('f1:confluence');
  const record = {
    product: 'jira',
    eventType: event.eventType,
    issueId: event.issue?.id,
    installContext: installOf(context),
    sawOtherProduct: Boolean(confluence),
    otherInstallContext: confluence?.installContext ?? null,
    crossCallStatus: null,
    at: new Date().toISOString(),
  };
  if (confluence?.pageId) {
    const res = await api
      .asApp()
      .requestConfluence(route`/wiki/api/v2/pages/${confluence.pageId}`);
    record.crossCallStatus = res.status;
  }
  await kvs.set('f1:jira', record);
  console.log('issue event', JSON.stringify(record));
}

// ---------- Consumer (F5 ordering) ----------

export async function onQueue(event) {
  const start = Date.now();
  await new Promise((resolve) => setTimeout(resolve, CONSUMER_HOLD_MS));
  const { run, seq } = event.body;
  await kvs.set(`f5:q:${run}:${event.eventId}`, {
    seq,
    start,
    end: Date.now(),
    retry: Boolean(event.retryContext),
  });
}

// ---------- Web trigger operations ----------

async function createPage(request) {
  const spaceId = param(request, 'spaceId');
  if (!/^\d+$/.test(spaceId ?? '')) return json(400, { error: 'spaceId required' });
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      spaceId,
      status: 'current',
      ...(param(request, 'live') === '1' ? { subtype: 'live' } : {}),
      title: `BLACKOUT feasibility ${Date.now()}`,
      body: { representation: 'storage', value: '<p>feasibility check</p>' },
    }),
  });
  const data = res.ok ? await res.json() : null;
  return json(200, { status: res.status, pageId: data?.id, version: data?.version?.number });
}

async function editPage(request) {
  const pageId = param(request, 'pageId');
  if (!/^\d+$/.test(pageId ?? '')) return json(400, { error: 'pageId required' });
  const get = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
  if (!get.ok) return json(200, { getStatus: get.status });
  const page = await get.json();
  const next = page.version.number + 1;
  const put = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      id: pageId,
      status: 'current',
      title: page.title,
      body: { representation: 'storage', value: `<p>feasibility edit ${next}</p>` },
      version: { number: next, message: 'feasibility check' },
    }),
  });
  return json(200, { putStatus: put.status, version: next });
}

function countNodes(node, counts) {
  if (!node || typeof node !== 'object') return;
  if (node.type) counts[node.type] = (counts[node.type] ?? 0) + 1;
  for (const child of node.content ?? []) countNodes(child, counts);
}

async function readAdf(request) {
  const pageId = param(request, 'pageId');
  const version = param(request, 'version');
  if (!/^\d+$/.test(pageId ?? '') || !/^\d+$/.test(version ?? '')) {
    return json(400, { error: 'pageId and version required' });
  }
  const res = await api
    .asApp()
    .requestConfluence(
      route`/wiki/api/v2/pages/${pageId}?version=${version}&body-format=atlas_doc_format`,
    );
  if (!res.ok) return json(200, { status: res.status });
  const page = await res.json();
  const counts = {};
  const raw = page.body?.atlas_doc_format?.value;
  if (raw) countNodes(JSON.parse(raw), counts);
  return json(200, {
    status: res.status,
    returnedVersion: page.version?.number,
    adfBytes: raw?.length ?? 0,
    nodeTypes: counts,
  });
}

async function attempt(fn) {
  try {
    await fn();
    return 'OK';
  } catch (e) {
    return `REJECTED:${errorCode(e)}`;
  }
}

async function entityChecks() {
  const runbooks = kvs.entity('spike_runbook');
  const key = `rb-${Date.now()}`;
  const advance = (n) =>
    kvs
      .transact()
      .set(
        key,
        { pageId: key, runOrder: order(n) },
        {
          entityName: 'spike_runbook',
          conditions: new Filter().and('runOrder', FilterConditions.lessThan(order(n))),
        },
      )
      .execute();

  const results = {};
  results.conditionalOnAbsentKey = await attempt(() => advance(3));
  results.seed = await attempt(() => runbooks.set(key, { pageId: key, runOrder: order(5) }));
  results.staleRejected = await attempt(() => advance(4));
  results.newerAccepted = await attempt(() => advance(7));
  results.finalRunOrder = (await runbooks.get(key))?.runOrder ?? null;

  const claims = kvs.entity('spike_claim');
  const claimKey = `claim-${Date.now()}`;
  const claim = (owner) => claims.set(claimKey, { owner }, { keyPolicy: 'FAIL_IF_EXISTS' });
  results.claimFirst = await attempt(() => claim('a'));
  results.claimSecond = await attempt(() => claim('b'));
  results.claimOwner = (await claims.get(claimKey))?.owner ?? null;
  return json(200, results);
}

async function queueCheck() {
  const run = String(Date.now());
  const concurrency = { key: `page-${run}`, limit: 1 };
  const events = Array.from({ length: QUEUE_EVENTS }, (_, i) => ({
    body: { run, seq: i },
    concurrency,
  }));
  events.push({ body: { run, seq: 0, duplicate: true }, concurrency });
  const { jobId } = await queue.push(events);
  return json(200, { run, jobId, pushed: events.length });
}

async function queueResults(request) {
  const run = param(request, 'run');
  if (!/^\d+$/.test(run ?? '')) return json(400, { error: 'run required' });
  const rows = (await listPrefix(`f5:q:${run}:`)).map((r) => r.value).sort((a, b) => a.start - b.start);
  let overlaps = 0;
  for (let i = 1; i < rows.length; i += 1) if (rows[i].start < rows[i - 1].end) overlaps += 1;
  return json(200, { processed: rows.length, overlaps, order: rows.map((r) => r.seq) });
}

async function crossProductRead(request) {
  const issueKey = param(request, 'issue');
  const pageId = param(request, 'pageId');
  const out = {};
  if (/^[A-Z][A-Z0-9]+-\d+$/.test(issueKey ?? '')) {
    out.jiraStatus = (await api.asApp().requestJira(route`/rest/api/3/issue/${issueKey}?fields=status`)).status;
  }
  if (/^\d+$/.test(pageId ?? '')) {
    out.confluenceStatus = (await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`)).status;
  }
  return json(200, out);
}

async function spaceId(request) {
  const key = param(request, 'key');
  if (!/^[A-Z0-9]+$/.test(key ?? '')) return json(400, { error: 'key required' });
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces?keys=${key}`);
  const data = res.ok ? await res.json() : null;
  return json(200, { status: res.status, spaceId: data?.results?.[0]?.id ?? null });
}

async function createIssue(request) {
  const project = param(request, 'project');
  if (!/^[A-Z][A-Z0-9]+$/.test(project ?? '')) return json(400, { error: 'project required' });
  const meta = await api.asApp().requestJira(route`/rest/api/3/issue/createmeta/${project}/issuetypes`);
  if (!meta.ok) return json(200, { metaStatus: meta.status });
  const types = ((await meta.json()).issueTypes ?? []).filter((t) => !t.subtask);
  const type = types.find((t) => t.name === 'Task') ?? types[0];
  if (!type) return json(200, { error: 'no issue type' });
  const res = await api.asApp().requestJira(route`/rest/api/3/issue`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      fields: { project: { key: project }, issuetype: { id: type.id }, summary: 'BLACKOUT feasibility check' },
    }),
  });
  const data = res.ok ? await res.json() : null;
  return json(200, { status: res.status, issueKey: data?.key ?? null });
}

async function results() {
  const f1 = { confluence: await kvs.get('f1:confluence'), jira: await kvs.get('f1:jira') };
  const f2 = (await listPrefix('f2:')).map((r) => r.value);
  return json(200, { f1, f2 });
}

const OPS = {
  info: async (_req, context) => json(200, { installContext: installOf(context) }),
  'f1-cross': crossProductRead,
  'f2-create-page': createPage,
  'f2-edit': editPage,
  'f4-read': readAdf,
  'f5-entity': entityChecks,
  'f5-queue': queueCheck,
  'f5-queue-results': queueResults,
  space: spaceId,
  'f1-create-issue': createIssue,
  results,
};

export async function spike(request, context) {
  if (!authorized(request)) return json(401, { error: 'unauthorized' });
  const op = OPS[param(request, 'op')];
  if (!op) return json(404, { error: 'unknown op', ops: Object.keys(OPS) });
  try {
    return await op(request, context);
  } catch (e) {
    console.error('spike op failed', errorCode(e));
    return json(500, { error: errorCode(e) });
  }
}
