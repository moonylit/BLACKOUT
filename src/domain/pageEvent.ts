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
    subType: z.string().nullish(),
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

/**
 * Reduces a Confluence page event to the identifiers a run needs, or null if it is not one.
 * `selfGenerated` is deliberately ignored (D-028): app edits can arrive with it set to false,
 * and the app's own demo edits must be tested. Runs never write page content, so they cannot
 * cause events, and the run key makes repeated events for one version a no-op.
 */
export function toPageJob(payload: unknown): PageJob | null {
  const parsed = PageEventSchema.safeParse(payload);
  if (!parsed.success) return null;
  const { content } = parsed.data;
  return { pageId: content.id, pageVersion: content.version.number, live: content.subType === 'live' };
}

/** Field paths that made a payload unusable; values are never included. */
export function rejectionPaths(payload: unknown): string[] {
  const parsed = PageEventSchema.safeParse(payload);
  return parsed.success ? [] : parsed.error.issues.map((issue) => issue.path.join('.'));
}

/** Queue message for one run. Messages queued before `trigger` existed are page events. */
export const RunJobSchema = z.object({
  pageId: z.string().regex(/^\d+$/),
  trigger: z.enum(['EVENT', 'TEST_CHANGE', 'RECONCILE']).default('EVENT'),
  pageVersion: z.number().int().positive().optional(),
  live: z.boolean().optional(),
});

export type RunJob = z.infer<typeof RunJobSchema>;
