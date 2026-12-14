import api, { route } from '@forge/api';
import { z } from 'zod';

// Demo pages created and edited by the app (D-011). Only pages whose title carries the demo
// prefix are ever edited, so existing content is never touched.

export const DEMO_TITLE_PREFIX = 'BLACKOUT demo:';

const CreatedSchema = z.object({ id: z.string(), version: z.object({ number: z.number() }) });
const CurrentSchema = z.object({ title: z.string(), version: z.object({ number: z.number() }) });

const JSON_HEADERS = { 'Content-Type': 'application/json', Accept: 'application/json' };

/** Space of an existing page; looking a space up by key would need one more scope. */
export async function spaceIdOfPage(pageId: string): Promise<string | null> {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
  if (!res.ok) return null;
  const parsed = z.object({ spaceId: z.string() }).safeParse(await res.json());
  return parsed.success ? parsed.data.spaceId : null;
}

export async function createDemoPage(
  spaceId: string,
  title: string,
  adf: unknown,
): Promise<{ status: number; pageId?: string; version?: number }> {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages`, {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      spaceId,
      status: 'current',
      title: `${DEMO_TITLE_PREFIX} ${title}`,
      body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
    }),
  });
  if (!res.ok) return { status: res.status };
  const parsed = CreatedSchema.safeParse(await res.json());
  return parsed.success
    ? { status: res.status, pageId: parsed.data.id, version: parsed.data.version.number }
    : { status: 502 };
}

/** Publishes a new version of a demo page; refuses any page without the demo title prefix. */
export async function updateDemoPage(
  pageId: string,
  adf: unknown,
  message: string,
): Promise<{ status: number; version?: number }> {
  const get = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
  if (!get.ok) return { status: get.status };
  const current = CurrentSchema.safeParse(await get.json());
  if (!current.success) return { status: 502 };
  if (!current.data.title.startsWith(DEMO_TITLE_PREFIX)) return { status: 403 };
  const version = current.data.version.number + 1;
  const put = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`, {
    method: 'PUT',
    headers: JSON_HEADERS,
    body: JSON.stringify({
      id: pageId,
      status: 'current',
      title: current.data.title,
      body: { representation: 'atlas_doc_format', value: JSON.stringify(adf) },
      version: { number: version, message },
    }),
  });
  return put.ok ? { status: put.status, version } : { status: put.status };
}

export async function isDemoPage(pageId: string): Promise<boolean> {
  const res = await api.asApp().requestConfluence(route`/wiki/api/v2/pages/${pageId}`);
  if (!res.ok) return false;
  const current = CurrentSchema.safeParse(await res.json());
  return current.success && current.data.title.startsWith(DEMO_TITLE_PREFIX);
}
