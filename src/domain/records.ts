import { z } from 'zod';
import { AssertionListSchema, SourceRefSchema, TestResultSchema, TestRevisionSchema } from './schemas';

// Stored records (ARCHITECTURE §5) and resolver payloads. Every value read from storage or sent by
// the UI is parsed with these schemas. Custom entity strings must be non-empty, so optional
// fields are omitted rather than stored as "".

const PageIdSchema = z.string().regex(/^\d{1,20}$/);
export const TestIdSchema = z.string().regex(/^t[a-z0-9]{6,40}$|^tc-[a-z0-9-]{1,40}$/);
const AccountIdSchema = z.string().min(1).max(128);
const IsoSchema = z.string().min(1).max(40);

export const RunbookStatusSchema = z.enum(['ACTIVE', 'ORPHANED', 'INACCESSIBLE', 'UNSUPPORTED_LIVE_DOC']);
export const HealthSchema = z.object({
  pass: z.number().int().nonnegative(),
  fail: z.number().int().nonnegative(),
  review: z.number().int().nonnegative(),
  total: z.number().int().nonnegative(),
});
export type Health = z.infer<typeof HealthSchema>;

/** Sorts before every real run order, so the first conditional update succeeds (F5: a record must exist). */
export const NO_RUN_ORDER = '0';

export const RunbookSchema = z.object({
  pageId: PageIdSchema,
  spaceId: z.string().min(1).max(40),
  title: z.string().min(1).max(255),
  suiteRevision: z.string().min(1).max(64),
  suiteSeq: z.number().int().nonnegative(),
  latestRunOrder: z.string().min(1).max(64),
  health: HealthSchema,
  status: RunbookStatusSchema,
  createdAt: IsoSchema,
  updatedAt: IsoSchema,
});
export type Runbook = z.infer<typeof RunbookSchema>;

export const SeveritySchema = z.enum(['CRITICAL', 'HIGH', 'MEDIUM']);

export const DraftSchema = z.object({
  procedure: z.string().trim().min(1).max(1000),
  assertions: AssertionListSchema,
  sources: z.array(SourceRefSchema).max(10),
  origin: z.enum(['EXTRACTED', 'ROVO', 'MANUAL']),
  authoredBy: AccountIdSchema,
  createdAt: IsoSchema,
});
export type Draft = z.infer<typeof DraftSchema>;

export const TestCaseSchema = z.object({
  testId: TestIdSchema,
  pageId: PageIdSchema,
  title: z.string().trim().min(1).max(120),
  severity: SeveritySchema,
  status: z.enum(['DRAFT', 'APPROVED', 'RETIRED']),
  /** Latest approved revision; 0 while the test has never been approved. */
  revision: z.number().int().nonnegative(),
  draft: DraftSchema.optional(),
  createdBy: AccountIdSchema,
  createdAt: IsoSchema,
  updatedAt: IsoSchema,
});
export type TestCase = z.infer<typeof TestCaseSchema>;

export const StoredRevisionSchema = TestRevisionSchema.extend({
  pageId: PageIdSchema,
  createdAt: IsoSchema,
});
export type StoredRevision = z.infer<typeof StoredRevisionSchema>;

export const RunTriggerSchema = z.enum(['EVENT', 'RUN_NOW', 'TEST_CHANGE', 'DEMO']);
export type RunTrigger = z.infer<typeof RunTriggerSchema>;

export const TestRunSchema = z.object({
  runKey: z.string().min(1).max(200),
  pageId: PageIdSchema,
  pageVersion: z.number().int().positive(),
  pageVersionAuthor: z.string().min(1).max(128).optional(),
  suiteRevision: z.string().min(1).max(64),
  suiteSeq: z.number().int().nonnegative(),
  evaluatorVersion: z.string().min(1).max(20),
  runOrder: z.string().min(1).max(64),
  trigger: RunTriggerSchema,
  startedAt: IsoSchema,
  finishedAt: IsoSchema,
  contentHash: z.string().min(1).max(64),
  warnings: z.array(z.string()).max(10),
  results: z.array(TestResultSchema).max(100),
  summary: HealthSchema.extend({
    regressions: z.number().int().nonnegative(),
    fixed: z.number().int().nonnegative(),
  }),
});
export type TestRun = z.infer<typeof TestRunSchema>;

// ---------- resolver payloads ----------

export const CreateTestInputSchema = z.object({
  title: z.string().trim().min(1).max(120),
  severity: SeveritySchema.default('HIGH'),
  procedure: z.string().trim().min(1).max(1000),
  assertions: AssertionListSchema,
});
export type CreateTestInput = z.input<typeof CreateTestInputSchema>;

/** Approval publishes the test to everyone who can view the page, so it must be confirmed (D-019). */
export const ApproveTestInputSchema = z.object({
  testId: TestIdSchema,
  publishToPageAudience: z.literal(true),
});

export const TestIdInputSchema = z.object({ testId: TestIdSchema });

// ---------- views returned to the UI ----------

export interface TestView {
  readonly testId: string;
  readonly title: string;
  readonly severity: z.infer<typeof SeveritySchema>;
  readonly status: TestCase['status'];
  readonly revision: number;
  readonly procedure?: string;
  readonly assertions?: StoredRevision['assertions'];
  /** Only for users who can edit the page (drafts are restricted, D-019). */
  readonly draft?: Pick<Draft, 'procedure' | 'assertions' | 'createdAt'>;
}

export interface PageState {
  readonly pageId: string;
  readonly canEdit: boolean;
  readonly runbook?: Pick<Runbook, 'status' | 'health' | 'title'>;
  readonly latestRun?: Pick<
    TestRun,
    'pageVersion' | 'trigger' | 'finishedAt' | 'summary' | 'results' | 'warnings' | 'evaluatorVersion'
  >;
  readonly tests: readonly TestView[];
  readonly evaluatorVersion: string;
}

export interface RunbookListItem {
  readonly pageId: string;
  readonly title: string;
  readonly status: Runbook['status'];
  readonly health: Health;
}
