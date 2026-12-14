import api, { route } from '@forge/api';
import { z } from 'zod';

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
  | { readonly ok: false; readonly status: number; readonly retryAfterSeconds?: number };

export interface PageReader {
  /** Reads the current version, or `version` when given, with its ADF body. */
  read(pageId: string, version?: number): Promise<PageRead>;
}

type Requester = Pick<ReturnType<typeof api.asApp>, 'requestConfluence'>;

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
  // Never evaluate a different page or version than the one asked for (H7).
  if (id !== pageId || (version !== undefined && v.number !== version))
    return { ok: false, status: BAD_RESPONSE };
  if (status === 'trashed' || status === 'deleted') return { ok: false, status: 404 };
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

/** Background and evaluation reads run as the app (ARCHITECTURE §9). */
export const appPages: PageReader = { read: (pageId, version) => readPage(api.asApp(), pageId, version) };

export interface PageAccess {
  readonly accountId: string;
  canView(pageId: string): Promise<boolean>;
  canEdit(pageId: string): Promise<boolean>;
}

const PermissionSchema = z.object({ hasPermission: z.boolean() });

/** Permission checks made as the signed-in user; results are cached for one request. */
export function userAccess(accountId: string): PageAccess {
  const cache = new Map<string, Promise<boolean>>();
  const cached = (key: string, check: () => Promise<boolean>): Promise<boolean> => {
    let hit = cache.get(key);
    if (!hit) {
      hit = check().catch(() => false);
      cache.set(key, hit);
    }
    return hit;
  };
  return {
    accountId,
    canView: (pageId) =>
      cached(`view:${pageId}`, async () => {
        const res = await api.asUser().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
        return res.ok;
      }),
    canEdit: (pageId) =>
      cached(`edit:${pageId}`, async () => {
        const res = await api
          .asUser()
          .requestConfluence(route`/wiki/rest/api/content/${pageId}/permission/check`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ subject: { type: 'user', identifier: accountId }, operation: 'update' }),
          });
        if (!res.ok) return false;
        const parsed = PermissionSchema.safeParse(await res.json());
        return parsed.success && parsed.data.hasPermission;
      }),
  };
}
