import { z } from 'zod';
import { bylineProperties, type BylineProperties } from '../services/byline';
import { userAccess } from '../services/confluence';
import { authoringDeps } from '../services/runtime';

// Dynamic properties of the Confluence byline item. The page and the user come from the
// invocation; on any failure the static title from the manifest is kept.

const IdSchema = z.union([z.string(), z.number()]).transform(String);
const PayloadSchema = z.object({
  extension: z.object({ content: z.object({ id: IdSchema, type: z.string().optional() }) }),
});
const ContextSchema = z.object({ principal: z.object({ accountId: z.string().min(1) }) });

export async function handler(payload: unknown, context: unknown): Promise<BylineProperties> {
  const page = PayloadSchema.safeParse(payload);
  const user = ContextSchema.safeParse(context);
  if (!page.success || !user.success) return {};
  const { id, type } = page.data.extension.content;
  if (!/^\d{1,20}$/.test(id) || (type !== undefined && type !== 'page')) return {};
  try {
    return await bylineProperties(
      authoringDeps.store,
      authoringDeps.pages,
      userAccess(user.data.principal.accountId),
      id,
    );
  } catch (error) {
    console.warn('byline: static title shown', error instanceof Error ? error.name : 'unknown');
    return {};
  }
}
