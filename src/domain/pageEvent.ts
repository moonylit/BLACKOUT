import { z } from 'zod';

// Events that mean "a page has a new version worth testing" (ARCHITECTURE §2, D-024).
export const PAGE_VERSION_EVENTS = [
  'avi:confluence:updated:page',
  'avi:confluence:snapshotted:page',
  'avi:confluence:published:page',
] as const;

const PageEventSchema = z.object({
  eventType: z.enum(PAGE_VERSION_EVENTS),
  content: z.object({
    id: z.string().regex(/^\d+$/),
    type: z.literal('page'),
    subType: z.string().optional(),
    status: z.literal('current'),
    version: z.object({ number: z.number().int().positive() }),
  }),
});

export const PageJobSchema = z.object({
  pageId: z.string().regex(/^\d+$/),
  pageVersion: z.number().int().positive(),
  live: z.boolean(),
});

export type PageJob = z.infer<typeof PageJobSchema>;

/** Reduces a Confluence page event to the identifiers a run needs, or null if it is not one. */
export function toPageJob(payload: unknown): PageJob | null {
  const parsed = PageEventSchema.safeParse(payload);
  if (!parsed.success) return null;
  const { content } = parsed.data;
  return { pageId: content.id, pageVersion: content.version.number, live: content.subType === 'live' };
}
