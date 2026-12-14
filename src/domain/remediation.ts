import { z } from 'zod';
import { IssueIdSchema, IssueKeySchema, ProjectKeySchema } from './incidents';
import { TestIdSchema } from './records';

// Remediation of a confirmed regression (ARCHITECTURE §7.3, D-022, D-031): one record per
// regression episode, keyed by sha256(pageId, testId, lastPassingVersion). The Jira ticket holds
// only BLACKOUT's own approved test definition, reason codes, versions and a link.

const VersionSchema = z.number().int().positive();
const IsoSchema = z.string().min(1).max(40);

export const RemediationSchema = z.object({
  dedupeKey: z.string().regex(/^[0-9a-f]{64}$/),
  pageId: z.string().regex(/^\d{1,20}$/),
  testId: TestIdSchema,
  /** CLAIMED while a ticket is being created; FAILED when creating it failed (retryable). */
  status: z.enum(['CLAIMED', 'OPEN', 'DONE', 'FAILED']),
  projectKey: ProjectKeySchema,
  /** The failing page version the ticket was created for. */
  pageVersion: VersionSchema,
  lastPassingVersion: VersionSchema,
  claimedAt: IsoSchema,
  /** Who started the latest attempt; only they may retry one that never finished. */
  claimedBy: z.string().min(1).max(128).optional(),
  /** Strictly increases on every write; every replacement is conditional on it. */
  updatedAt: IsoSchema,
  issueId: IssueIdSchema.optional(),
  issueKey: IssueKeySchema.optional(),
  /** The page version on which the test passed again (status DONE). */
  resolvedVersion: VersionSchema.optional(),
});
export type Remediation = z.infer<typeof RemediationSchema>;

/** Creating a ticket shares the test with the project's audience, so it must be confirmed. */
export const CreateRemediationInputSchema = z.object({
  testId: TestIdSchema,
  projectKey: ProjectKeySchema,
  shareWithProject: z.literal(true),
});
