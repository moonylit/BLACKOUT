import api, { route } from '@forge/api';
import { z } from 'zod';
import { isTransientStatus, TransientError } from './errors';

// Confluence REST access (ARCHITECTURE §3). Responses are parsed with Zod; page bodies are
// returned to the caller for evaluation and never logged or stored.

const PageSchema = z.object({
  id: z.string(),
  status: z.string(),
  title: z.string(),
  spaceId: z.string(),
  version: z.object({ number: z.number().int().positive(), authorId: z.string().optional() }),
  body: z.object({ atlas_doc_format: z.object({ value: z.string() }).optional() }).optional(),
});

export interface PageVersion {
  readonly pageId: string;
  readonly spaceId: string;
  readonly title: string;
  readonly version: number;
  readonly authorId?: string;
  /** Parsed ADF, or null when the body was missing or not valid JSON. */
  readonly adf: unknown;
}

export type PageRead =
  | { readonly ok: true; readonly page: PageVersion }
  | {
      readonly ok: false;
      readonly status: number;
      readonly retryAfterSeconds?: number;
      /** Confluence's page status when the page exists but is not current (diagnostics only). */
      readonly pageStatus?: string;
    };

export interface PageReader {
  /** Reads the current version, or `version` when given, with its ADF body. */
  read(pageId: string, version?: number): Promise<PageRead>;
}

type Requester = Pick<ReturnType<typeof api.asApp>, 'requestConfluence'>;
type ApiResponse = Awaited<ReturnType<Requester['requestConfluence']>>;

/** Confluence answered with something other than what was asked for; worth retrying. */
const BAD_RESPONSE = 502;

function parseAdf(raw: string | undefined): unknown {
  if (raw === undefined) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

async function readPage(requester: Requester, pageId: string, version?: number): Promise<PageRead> {
  const res = await requester.requestConfluence(
    version === undefined
      ? route`/wiki/api/v2/pages/${pageId}?body-format=atlas_doc_format`
      : route`/wiki/api/v2/pages/${pageId}?version=${String(version)}&body-format=atlas_doc_format`,
  );
  if (!res.ok) {
    const retryAfter = Number(res.headers.get('Retry-After'));
    return {
      ok: false,
      status: res.status,
      ...(Number.isFinite(retryAfter) && retryAfter > 0 ? { retryAfterSeconds: retryAfter } : {}),
    };
  }
  const parsed = PageSchema.safeParse(await res.json());
  if (!parsed.success) return { ok: false, status: BAD_RESPONSE };
  const { id, title, spaceId, version: v, body, status } = parsed.data;
  // Never evaluate a different page or version than the one asked for.
  if (id !== pageId || (version !== undefined && v.number !== version))
    return { ok: false, status: BAD_RESPONSE };
  if (status === 'trashed' || status === 'deleted') return { ok: false, status: 404, pageStatus: status };
  return {
    ok: true,
    page: {
      pageId: id,
      spaceId,
      title,
      version: v.number,
      ...(v.authorId ? { authorId: v.authorId } : {}),
      adf: parseAdf(body?.atlas_doc_format?.value),
    },
  };
}

const SpacePagesSchema = z.object({ results: z.array(z.object({ id: z.string() })) });

/**
 * Diagnostics for a page the app cannot read: whether the app can list pages of its space at all
 * (space or app-access block) or only misses this page (page restriction). Ids and counts only.
 */
export async function appSpaceProbe(
  spaceId: string,
  pageId: string,
): Promise<{ status: number; visible?: number; includesPage?: boolean }> {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/spaces/${spaceId}/pages?limit=250`);
  if (!res.ok) return { status: res.status };
  const parsed = SpacePagesSchema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) return { status: BAD_RESPONSE };
  return {
    status: res.status,
    visible: parsed.data.results.length,
    includesPage: parsed.data.results.some((p) => p.id === pageId),
  };
}

const SpacePageListSchema = z.object({
  results: z.array(
    z.object({
      id: z.string(),
      title: z.string().default(''),
      parentId: z.string().nullable().optional(),
    }),
  ),
  _links: z.object({ next: z.string().optional() }).optional(),
});

/** One page of a space as a listing shows it: title and parent only, never the body. */
export interface SpacePage {
  readonly pageId: string;
  readonly title: string;
  readonly parentId?: string;
}

export interface SpacePageList {
  readonly pages: readonly SpacePage[];
  /** The space has more pages than were read. */
  readonly truncated: boolean;
}

export interface SpacePageLister {
  /** Current pages of a space that the reader may view, at most `max`. */
  list(spaceId: string, max: number): Promise<SpacePageList>;
}

const SPACE_PAGE_BATCH = 250;

/** The `cursor` of a `_links.next` URL, which Confluence returns as a relative link. */
function nextCursor(next: string | undefined): string | undefined {
  if (!next) return undefined;
  try {
    return new URL(next, 'https://confluence.invalid').searchParams.get('cursor') ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Lists a space's current pages as the signed-in user, so Confluence shows only the pages they
 * may view. Titles are returned to the caller and never stored.
 */
export function spacePages(requester: () => Requester): SpacePageLister {
  return {
    async list(spaceId, max) {
      const pages: SpacePage[] = [];
      let cursor: string | undefined;
      do {
        const res = await requester().requestConfluence(
          cursor === undefined
            ? route`/wiki/api/v2/spaces/${spaceId}/pages?limit=${String(SPACE_PAGE_BATCH)}&status=current`
            : route`/wiki/api/v2/spaces/${spaceId}/pages?limit=${String(SPACE_PAGE_BATCH)}&status=current&cursor=${cursor}`,
        );
        if (!res.ok) {
          if (isTransientStatus(res.status)) throw new TransientError(res.status);
          // A space the user cannot see lists nothing for them.
          return { pages, truncated: false };
        }
        const parsed = SpacePageListSchema.safeParse(await res.json().catch(() => null));
        if (!parsed.success) throw new TransientError(BAD_RESPONSE);
        const room = max - pages.length;
        for (const p of parsed.data.results.slice(0, room)) {
          pages.push({ pageId: p.id, title: p.title, ...(p.parentId ? { parentId: p.parentId } : {}) });
        }
        cursor = nextCursor(parsed.data._links?.next);
        if (parsed.data.results.length > room) return { pages, truncated: true };
        if (pages.length >= max) return { pages, truncated: cursor !== undefined };
      } while (cursor !== undefined);
      return { pages, truncated: false };
    },
  };
}

/** Pages of a space as the signed-in user sees them. */
export const userSpacePages: SpacePageLister = spacePages(() => api.asUser());

/** Background and evaluation reads run as the app (ARCHITECTURE §9). */
export const appPages: PageReader = { read: (pageId, version) => readPage(api.asApp(), pageId, version) };

/**
 * Page text shown back to a person (the restore view, D-035) is read as that person, with the
 * same scope, so it is exactly what Confluence's page history shows them.
 */
export const userPages: PageReader = { read: (pageId, version) => readPage(api.asUser(), pageId, version) };

export interface CommentRef {
  readonly issueId: string;
  readonly commentId: string;
}

export interface PageAccess {
  readonly accountId: string;
  canView(pageId: string): Promise<boolean>;
  /** The current version the user can view, or undefined when they cannot view the page. */
  viewedVersion(pageId: string): Promise<number | undefined>;
  viewedTitle?(pageId: string): Promise<string | undefined>;
  canEdit(pageId: string): Promise<boolean>;
  /** Whether the user can browse every listed Jira issue (source-level access to incident drafts). */
  canBrowseIssues(issueIds: readonly string[]): Promise<boolean>;
  /** Whether the user can read every listed Jira comment: a restricted comment is hidden from them. */
  canReadComments(comments: readonly CommentRef[]): Promise<boolean>;
  /** The site's https origin, as Confluence reports it with a page the user can view; for links. */
  siteUrl?(pageId: string): Promise<string | undefined>;
}

const PermissionSchema = z.object({ hasPermission: z.boolean() });
const IssueIdentitySchema = z.object({ id: z.string() });
const CommentIdentitySchema = z.object({ id: z.string() });
/** Jira issue checks in flight at once for one request. */
const ISSUE_CHECK_CONCURRENCY = 5;
const ViewedPageSchema = z.object({
  id: z.string(),
  title: z.string().optional(),
  version: z.object({ number: z.number().int().positive() }),
  _links: z.object({ base: z.string().optional() }).optional(),
});

/** The https origin of a site base URL, or undefined. */
function httpsOrigin(base: string | undefined): string | undefined {
  if (!base) return undefined;
  try {
    const url = new URL(base);
    return url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Statuses that mean the user lacks access (or the page is hidden from them): a real denial. */
const DENIED = new Set([401, 403, 404]);
const PERMISSION_ATTEMPTS = 3;
const RETRY_BASE_MS = 250;
/** Longest wait between attempts; a longer Retry-After is reported instead of waited for. */
const MAX_RETRY_WAIT_MS = 2000;

export type Wait = (ms: number) => Promise<void>;
const realWait: Wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function retryAfterSeconds(res: ApiResponse): number | undefined {
  const value = Number(res.headers.get('Retry-After'));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * One permission check. 401/403/404 are a denial (false). 429, 5xx and network failures are
 * retried a bounded number of times and then thrown as `TransientError`, so callers fail closed
 * without reporting a platform problem as missing permission. Anything else is a bad response.
 */
async function checkPermission(
  request: () => Promise<ApiResponse>,
  granted: (res: ApiResponse) => Promise<boolean>,
  wait: Wait,
): Promise<boolean> {
  let failure = new TransientError(BAD_RESPONSE);
  for (let attempt = 0; attempt < PERMISSION_ATTEMPTS; attempt += 1) {
    if (attempt > 0) {
      const delay = failure.retryAfterSeconds
        ? failure.retryAfterSeconds * 1000
        : RETRY_BASE_MS * 2 ** (attempt - 1);
      if (delay > MAX_RETRY_WAIT_MS) break;
      await wait(delay);
    }
    let res: ApiResponse;
    try {
      res = await request();
    } catch {
      failure = new TransientError(503);
      continue;
    }
    if (DENIED.has(res.status)) return false;
    if (isTransientStatus(res.status)) {
      failure = new TransientError(res.status, retryAfterSeconds(res));
      continue;
    }
    if (!res.ok) throw new TransientError(BAD_RESPONSE);
    return granted(res);
  }
  throw failure;
}

/**
 * Permission checks made as the signed-in user. Answers are cached for one request; failures are
 * not, so a later call in the same request checks again.
 */
export function userAccess(accountId: string, wait: Wait = realWait): PageAccess {
  const cache = new Map<string, Promise<boolean>>();
  const cached = (key: string, check: () => Promise<boolean>): Promise<boolean> => {
    const hit = cache.get(key);
    if (hit) return hit;
    const pending = check();
    cache.set(key, pending);
    pending.catch(() => cache.delete(key));
    return pending;
  };
  const views = new Map<string, Promise<number | undefined>>();
  const sites = new Map<string, string>();
  const titles = new Map<string, string>();
  const viewed = (pageId: string): Promise<number | undefined> => {
    const hit = views.get(pageId);
    if (hit) return hit;
    let version: number | undefined;
    const pending = checkPermission(
      () => api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`),
      async (res) => {
        const parsed = ViewedPageSchema.safeParse(await res.json().catch(() => null));
        if (!parsed.success || parsed.data.id !== pageId) throw new TransientError(BAD_RESPONSE);
        version = parsed.data.version.number;
        if (parsed.data.title) titles.set(pageId, parsed.data.title);
        const site = httpsOrigin(parsed.data._links?.base);
        if (site) sites.set(pageId, site);
        return true;
      },
      wait,
    ).then((granted) => (granted ? version : undefined));
    views.set(pageId, pending);
    pending.catch(() => views.delete(pageId));
    return pending;
  };
  return {
    accountId,
    viewedVersion: (pageId) => viewed(pageId),
    viewedTitle: async (pageId) => ((await viewed(pageId)) === undefined ? undefined : titles.get(pageId)),
    canView: async (pageId) => (await viewed(pageId)) !== undefined,
    siteUrl: async (pageId) => ((await viewed(pageId)) === undefined ? undefined : sites.get(pageId)),
    canEdit: (pageId) =>
      cached(`edit:${pageId}`, () =>
        checkPermission(
          () =>
            api.asUser().requestConfluence(route`/wiki/rest/api/content/${pageId}/permission/check`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
              body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation: 'update' }),
            }),
          async (res) => {
            const parsed = PermissionSchema.safeParse(await res.json().catch(() => null));
            if (!parsed.success) throw new TransientError(BAD_RESPONSE);
            return parsed.data.hasPermission;
          },
          wait,
        ),
      ),
    // Browse permission on every source incident (D-009, D-019): Jira answers 404 for an issue the
    // user cannot see, so reading it as the user is the check.
    canBrowseIssues: async (issueIds) => {
      const granted = await mapLimit([...new Set(issueIds)], ISSUE_CHECK_CONCURRENCY, (issueId) =>
        cached(`issue:${issueId}`, () =>
          checkPermission(
            () => api.asUser().requestJira(route`/rest/api/3/issue/${issueId}?fields=summary`),
            async (res) => {
              const parsed = IssueIdentitySchema.safeParse(await res.json().catch(() => null));
              if (!parsed.success || parsed.data.id !== issueId) throw new TransientError(BAD_RESPONSE);
              return true;
            },
            wait,
          ),
        ),
      );
      return granted.every(Boolean);
    },
    // Jira answers 404 for a comment the user may not see, so reading it as the user is the check.
    canReadComments: async (comments) => {
      const unique = [...new Map(comments.map((c) => [`${c.issueId}:${c.commentId}`, c])).values()];
      const granted = await mapLimit(unique, ISSUE_CHECK_CONCURRENCY, (c) =>
        cached(`comment:${c.issueId}:${c.commentId}`, () =>
          checkPermission(
            () => api.asUser().requestJira(route`/rest/api/3/issue/${c.issueId}/comment/${c.commentId}`),
            async (res) => {
              const parsed = CommentIdentitySchema.safeParse(await res.json().catch(() => null));
              if (!parsed.success || parsed.data.id !== c.commentId) throw new TransientError(BAD_RESPONSE);
              return true;
            },
            wait,
          ),
        ),
      );
      return granted.every(Boolean);
    },
  };
}

/** Runs `work` over `items` with at most `limit` calls in flight, keeping input order. */
export async function mapLimit<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array<R>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await work(items[index] as T);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
