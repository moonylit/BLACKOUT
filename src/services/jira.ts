import api, { route } from '@forge/api';
import { z } from 'zod';
import type { IncidentListItem } from '../domain/incidents';
import { DEMO_INCIDENTS, DEMO_LABEL } from '../demo/incidents';
import { isTransientStatus, ServiceError, TransientError } from './errors';
import type { IncidentText } from './extraction';
import type { RemediationJira } from './remediation';

// Jira REST access (ARCHITECTURE §3), always as the signed-in user so Jira's own permissions
// decide what BLACKOUT may read. Incident text is returned for extraction only: never stored
// whole, never logged.

export type JiraRequester = Pick<ReturnType<typeof api.asUser>, 'requestJira'>;
type ApiResponse = Awaited<ReturnType<JiraRequester['requestJira']>>;

/** Jira answered with something other than what was asked for; worth retrying. */
const BAD_RESPONSE = 502;
const MAX_COMMENTS = 50;
const MAX_LISTED_INCIDENTS = 20;

export interface Incident extends IncidentText {
  readonly issueId: string;
  readonly issueKey: string;
  readonly summary: string;
  readonly status: string;
  /** Resolved: a resolution is set or the status is in the Done category. */
  readonly resolved: boolean;
}

export type IncidentRead =
  | { readonly ok: true; readonly incident: Incident }
  | { readonly ok: false; readonly status: number; readonly retryAfterSeconds?: number };

const IssueSchema = z.object({
  id: z.string().regex(/^\d+$/),
  key: z.string().min(1),
  fields: z.object({
    summary: z.string().default(''),
    status: z
      .object({ name: z.string(), statusCategory: z.object({ key: z.string() }).optional() })
      .optional(),
    resolution: z.object({ name: z.string() }).nullable().optional(),
    description: z.unknown().optional(),
    comment: z
      .object({ comments: z.array(z.object({ id: z.string(), body: z.unknown().optional() })) })
      .optional(),
  }),
});

const SearchSchema = z.object({
  issues: z
    .array(
      z.object({
        id: z.string().regex(/^\d+$/).optional(),
        key: z.string(),
        fields: z.object({
          summary: z.string().default(''),
          resolutiondate: z.string().nullable().optional(),
          labels: z.array(z.string()).optional(),
        }),
      }),
    )
    .default([]),
});

function retryAfterSeconds(res: ApiResponse): number | undefined {
  const value = Number(res.headers.get('Retry-After'));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

const ErrorBodySchema = z.object({
  errorMessages: z.array(z.string()).optional(),
  errors: z.record(z.string(), z.string()).optional(),
});
const MAX_LOGGED_ERRORS = 3;
const MAX_LOGGED_ERROR_CHARS = 200;

/** Jira's own explanation of a refusal (field names and reasons), never what was sent. */
async function rejection(res: ApiResponse): Promise<string[]> {
  const body = ErrorBodySchema.safeParse(await res.json().catch(() => null));
  if (!body.success) return [];
  const fields = Object.entries(body.data.errors ?? {}).map(([field, reason]) => `${field}: ${reason}`);
  return [...(body.data.errorMessages ?? []), ...fields]
    .slice(0, MAX_LOGGED_ERRORS)
    .map((message) => message.slice(0, MAX_LOGGED_ERROR_CHARS));
}

/** 429 and 5xx are worth retrying; other refusals are logged and reported to the user. */
async function failed(res: ApiResponse, request: string): Promise<never> {
  if (isTransientStatus(res.status)) throw new TransientError(res.status, retryAfterSeconds(res));
  console.warn(
    'jira: request refused',
    JSON.stringify({ request, status: res.status, errors: await rejection(res) }),
  );
  if (res.status === 401 || res.status === 403 || res.status === 404) {
    throw new ServiceError(
      'FORBIDDEN',
      'Jira refused this for your account. Check the project and your permissions.',
    );
  }
  throw new ServiceError(
    'INVALID',
    `Jira rejected the request (HTTP ${String(res.status)}). Check the project key.`,
  );
}

async function json<T>(res: ApiResponse, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new TransientError(BAD_RESPONSE);
  return parsed.data;
}

/** Reads one incident with its description and comments. */
export async function readIncident(requester: JiraRequester, issueIdOrKey: string): Promise<IncidentRead> {
  const res = await requester.requestJira(
    route`/rest/api/3/issue/${issueIdOrKey}?fields=summary,status,resolution,description,comment`,
  );
  if (!res.ok) {
    const retry = retryAfterSeconds(res);
    return { ok: false, status: res.status, ...(retry ? { retryAfterSeconds: retry } : {}) };
  }
  const issue = await json(res, IssueSchema);
  if (issue.id !== issueIdOrKey && issue.key !== issueIdOrKey) throw new TransientError(BAD_RESPONSE);
  const { fields } = issue;
  return {
    ok: true,
    incident: {
      issueId: issue.id,
      issueKey: issue.key,
      summary: fields.summary.slice(0, 255),
      status: fields.status?.name ?? 'Unknown',
      resolved: Boolean(fields.resolution) || fields.status?.statusCategory?.key === 'done',
      description: fields.description ?? null,
      comments: (fields.comment?.comments ?? [])
        .slice(0, MAX_COMMENTS)
        .map((c) => ({ id: c.id, body: c.body ?? null })),
    },
  };
}

async function search(
  requester: JiraRequester,
  jql: string,
  fields: string,
): Promise<z.infer<typeof SearchSchema>> {
  const res = await requester.requestJira(
    route`/rest/api/3/search/jql?jql=${jql}&fields=${fields}&maxResults=${String(MAX_LISTED_INCIDENTS * 2)}`,
  );
  if (!res.ok) await failed(res, 'search');
  return json(res, SearchSchema);
}

/** The project's most recently resolved incidents. `projectKey` must already be validated. */
export async function listResolvedIncidents(
  requester: JiraRequester,
  projectKey: string,
): Promise<IncidentListItem[]> {
  const found = await search(
    requester,
    `project = "${projectKey}" AND statusCategory = Done ORDER BY resolutiondate DESC`,
    'summary,resolutiondate',
  );
  return found.issues.slice(0, MAX_LISTED_INCIDENTS).map((i) => ({
    issueKey: i.key,
    summary: i.fields.summary.slice(0, 255),
    ...(i.fields.resolutiondate ? { resolvedAt: i.fields.resolutiondate } : {}),
  }));
}

// ---------- demo incidents (D-011) ----------

const IssueTypesSchema = z.object({
  issueTypes: z.array(z.object({ id: z.string(), name: z.string(), subtask: z.boolean().optional() })),
});
const CreatedSchema = z.object({ id: z.string(), key: z.string() });
const TransitionsSchema = z.object({
  transitions: z.array(
    z.object({ id: z.string(), to: z.object({ statusCategory: z.object({ key: z.string() }).optional() }) }),
  ),
});

/** Preferred issue types for an incident, in order; otherwise the first standard type. */
const INCIDENT_TYPES = ['incident', 'bug', 'task'];
/** Preferred issue types for a remediation ticket. */
const REMEDIATION_TYPES = ['task', 'bug'];

/**
 * An issue type the user may create in the project. Jira lists only the types the user can
 * create, so an empty list (or a refusal) means no create permission there.
 */
async function issueTypeFor(
  requester: JiraRequester,
  projectKey: string,
  preferred: readonly string[],
): Promise<string> {
  const res = await requester.requestJira(route`/rest/api/3/issue/createmeta/${projectKey}/issuetypes`);
  if (!res.ok) await failed(res, 'issue types');
  const types = (await json(res, IssueTypesSchema)).issueTypes.filter((t) => t.subtask !== true);
  const byName = (name: string) => types.find((t) => t.name.toLowerCase() === name);
  const chosen = preferred.map(byName).find((t) => t !== undefined) ?? types[0];
  if (!chosen) {
    throw new ServiceError('FORBIDDEN', `You cannot create issues in the Jira project ${projectKey}.`);
  }
  return chosen.id;
}

const post = (requester: JiraRequester, path: ReturnType<typeof route>, body: unknown) =>
  requester.requestJira(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify(body),
  });

/** Moves an issue to a Done-category status; false when its workflow offers none. */
async function resolve(requester: JiraRequester, issueId: string): Promise<boolean> {
  const res = await requester.requestJira(route`/rest/api/3/issue/${issueId}/transitions`);
  if (!res.ok) return false;
  const done = (await json(res, TransitionsSchema)).transitions.find(
    (t) => t.to.statusCategory?.key === 'done',
  );
  if (!done) return false;
  return (
    await post(requester, route`/rest/api/3/issue/${issueId}/transitions`, { transition: { id: done.id } })
  ).ok;
}

export interface DemoIncidentResult {
  readonly created: readonly string[];
  readonly existing: number;
  /** Created but left open because the workflow has no transition to a Done status. */
  readonly unresolved: readonly string[];
}

/**
 * Creates the demo incidents that do not exist yet in the project, as the user, and resolves
 * them. Each carries `blackout-demo` and `blackout-demo-<slug>`, so a repeat creates nothing.
 */
export async function createDemoIncidents(
  requester: JiraRequester,
  projectKey: string,
): Promise<DemoIncidentResult> {
  const existing = await search(
    requester,
    `project = "${projectKey}" AND labels = "${DEMO_LABEL}"`,
    'labels',
  );
  const present = new Set(existing.issues.flatMap((i) => i.fields.labels ?? []));
  const missing = DEMO_INCIDENTS.filter((d) => !present.has(`${DEMO_LABEL}-${d.slug}`));
  if (missing.length === 0) return { created: [], existing: DEMO_INCIDENTS.length, unresolved: [] };
  const issueType = await issueTypeFor(requester, projectKey, INCIDENT_TYPES);
  const created: string[] = [];
  const unresolved: string[] = [];
  for (const demo of missing) {
    const res = await post(requester, route`/rest/api/3/issue`, {
      fields: {
        project: { key: projectKey },
        issuetype: { id: issueType },
        summary: demo.summary,
        description: demo.description,
        labels: [DEMO_LABEL, `${DEMO_LABEL}-${demo.slug}`],
      },
    });
    if (!res.ok) await failed(res, 'create issue');
    const issue = await json(res, CreatedSchema);
    created.push(issue.key);
    for (const body of demo.comments) {
      const comment = await post(requester, route`/rest/api/3/issue/${issue.id}/comment`, { body });
      if (!comment.ok) await failed(comment, 'add comment');
    }
    if (!(await resolve(requester, issue.id))) unresolved.push(issue.key);
  }
  return { created, existing: DEMO_INCIDENTS.length - missing.length, unresolved };
}

/** Remediation tickets (ARCHITECTURE §7.3), created as the user so Jira enforces the project's permissions. */
export function remediationJira(requester: JiraRequester): RemediationJira {
  return {
    issueTypeFor: (projectKey) => issueTypeFor(requester, projectKey, REMEDIATION_TYPES),
    async createIssue(issue) {
      const res = await post(requester, route`/rest/api/3/issue`, {
        fields: {
          project: { key: issue.projectKey },
          issuetype: { id: issue.issueTypeId },
          summary: issue.summary,
          description: issue.description,
          labels: issue.labels,
        },
      });
      if (!res.ok) await failed(res, 'create remediation');
      return json(res, CreatedSchema);
    },
    async findByLabel(label) {
      const found = (await search(requester, `labels = "${label}"`, 'summary')).issues[0];
      return found?.id ? { id: found.id, key: found.key } : undefined;
    },
  };
}

/** The signed-in user's Jira access. */
export const userJira = (): JiraRequester => api.asUser();
