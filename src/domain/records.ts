import { z } from 'zod';
import {
  AssertionListSchema,
  SourceRefSchema,
  TestResultSchema,
  TestRevisionSchema,
  type Assertion,
} from './schemas';

// Stored records (ARCHITECTURE §5) and resolver payloads. Every value read from storage or sent by
// the UI is parsed with these schemas. Custom entity strings must be non-empty, so optional
// fields are omitted rather than stored as "".

const PageIdSchema = z.string().regex(/^\d{1,20}$/);
/** New tests get `t` IDs; `tc-` IDs are named fixtures and records kept from early builds. */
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

/** Approved tests per page; one run stores a result for each. */
export const MAX_SUITE_TESTS = 100;
/** Tests per page that are not retired, drafts included. */
export const MAX_OPEN_TESTS_PER_PAGE = 200;

/** One approved test in the suite: the test and the revision that runs. */
export const SuiteMemberSchema = z.object({
  testId: TestIdSchema,
  revision: z.number().int().positive(),
});
export type SuiteMember = z.infer<typeof SuiteMemberSchema>;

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
  /** Strictly increases on every write; every runbook write is conditional on it. */
  updatedAt: IsoSchema,
  /** The authoritative suite, read directly. Absent on runbooks stored before it existed. */
  suite: z.array(SuiteMemberSchema).max(MAX_SUITE_TESTS).optional(),
  /** The published run; absent until the first run of the current epoch. */
  latestRunKey: z.string().min(1).max(200).optional(),
  /** When `status` was observed; older observations never replace newer ones. */
  statusAt: IsoSchema.optional(),
  /** Increases when the page's version history was rewritten; runs never compare across it. */
  epoch: z.number().int().nonnegative().default(0),
});
export type Runbook = z.infer<typeof RunbookSchema>;

export const SeveritySchema = z.enum(['CRITICAL', 'HIGH', 'MEDIUM']);

export const DraftSchema = z.object({
  procedure: z.string().trim().min(1).max(1000),
  assertions: AssertionListSchema,
  sources: z.array(SourceRefSchema).max(10),
  origin: z.enum(['EXTRACTED', 'ROVO', 'MANUAL']),
  authoredBy: AccountIdSchema.optional(),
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
  createdBy: AccountIdSchema.optional(),
  createdAt: IsoSchema,
  updatedAt: IsoSchema,
});
export type TestCase = z.infer<typeof TestCaseSchema>;

export const StoredRevisionSchema = TestRevisionSchema.extend({
  pageId: PageIdSchema,
  createdAt: IsoSchema,
});
export type StoredRevision = z.infer<typeof StoredRevisionSchema>;

/**
 * What started a run. Runs stored by early development builds may carry the retired trigger
 * "DEMO", which was a run someone requested; it is read as RUN_NOW so stored records still parse.
 */
export const RunTriggerSchema = z
  .enum(['EVENT', 'RUN_NOW', 'TEST_CHANGE', 'RECONCILE'])
  .or(z.literal('DEMO').transform((): 'RUN_NOW' => 'RUN_NOW'));
export type RunTrigger = z.infer<typeof RunTriggerSchema>;

export const TestRunSchema = z.object({
  runKey: z.string().min(1).max(200),
  pageId: PageIdSchema,
  /** Absent on runs stored before epochs existed; their content identity is not comparable. */
  epoch: z.number().int().nonnegative().optional(),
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
/** A validated test: what every way of authoring produces. */
export type TestFields = z.infer<typeof CreateTestInputSchema>;

/** Approval publishes the test to everyone who can view the page, so it must be confirmed (D-019). */
export const ApproveTestInputSchema = z.object({
  testId: TestIdSchema,
  publishToPageAudience: z.literal(true),
  /** Required as well when the draft was derived from incidents. */
  publishIncidentContent: z.literal(true).optional(),
});

export const TestIdInputSchema = z.object({ testId: TestIdSchema });
/** An edit of a test: a draft's new content, or the next revision of an approved test. */
export const ReviseTestInputSchema = CreateTestInputSchema.extend({ testId: TestIdSchema });

// ---------- views returned to the UI ----------

export interface TestView {
  readonly testId: string;
  readonly title: string;
  readonly severity: z.infer<typeof SeveritySchema>;
  readonly status: TestCase['status'];
  readonly revision: number;
  readonly procedure?: string;
  readonly assertions?: StoredRevision['assertions'];
  /**
   * Only for users who can edit the page and, for incident-derived drafts, browse every source
   * incident (D-019). Source excerpts are never returned.
   */
  readonly draft?: Pick<Draft, 'procedure' | 'assertions' | 'createdAt'> & { readonly sourceCount: number };
  /** Keys of the source incidents the user can browse; incidents they cannot see are left out. */
  readonly sources?: readonly string[];
  /** When the running revision was approved. Who approved it is not shown (privacy, D-041). */
  readonly approvedAt?: string;
}

/** The Jira ticket of a regression, as the page view shows it. */
export interface RemediationView {
  readonly status: 'PENDING' | 'UNCONFIRMED' | 'OPEN' | 'RESOLVED';
  /** Only when the user can browse the ticket in Jira. */
  readonly issueKey?: string;
  /** The failing page version the ticket was created for: it ties the ticket to its regression. */
  readonly pageVersion?: number;
  /** The page version on which the test passed again. */
  readonly resolvedVersion?: number;
}

/** A result as the page view shows it: never the editor's identity (attribution is by version). */
export type ResultView = Omit<TestRun['results'][number], 'attribution'> & {
  readonly attribution?:
    | { readonly status: 'VERIFIED'; readonly version: number }
    | { readonly status: 'UNVERIFIED'; readonly afterVersion: number; readonly byVersion: number };
  readonly remediation?: RemediationView;
};

export interface PageState {
  readonly pageId: string;
  readonly canEdit: boolean;
  readonly runbook?: Pick<Runbook, 'status' | 'health' | 'title'>;
  readonly latestRun?: Pick<
    TestRun,
    'pageVersion' | 'trigger' | 'finishedAt' | 'summary' | 'warnings' | 'evaluatorVersion'
  > & {
    readonly results: readonly ResultView[];
    /**
     * True only when the run is for the page version the user is viewing, in the current epoch,
     * suite and evaluator; otherwise evidence is withheld.
     */
    readonly current: boolean;
  };
  readonly tests: readonly TestView[];
  readonly evaluatorVersion: string;
}

/**
 * A page that looks like a runbook but has no BLACKOUT tests, in a space that already has
 * BLACKOUT runbooks. `reason` says which rule matched: its title, or a "Runbooks" page above it.
 */
export interface UnprotectedRunbook {
  readonly pageId: string;
  readonly title: string;
  readonly reason: 'TITLE' | 'UNDER_RUNBOOKS';
}

export interface CoverageGaps {
  /** Spaces looked through: those of the runbooks the user can view. */
  readonly spaces: number;
  readonly pages: readonly UnprotectedRunbook[];
  /** Some spaces had more pages than were read, or more matches than are listed. */
  readonly truncated: boolean;
}

/** A test BLACKOUT suggests from a step of the runbook page itself (D-041). */
export interface PageStepSuggestion {
  readonly id: string;
  /** The step as the page states it now, shown to the editor reading the page. Never stored. */
  readonly excerpt: string;
  /** A ready test: title, one-sentence procedure and one check, all editable before approval. */
  readonly test: {
    readonly title: string;
    readonly procedure: string;
    readonly assertions: readonly Assertion[];
  };
  /** An approved test, or a draft the user can see, already checks this step. */
  readonly covered: boolean;
}

export interface PageSuggestions {
  readonly pageVersion: number;
  readonly steps: readonly PageStepSuggestion[];
}

export interface RunbookListItem {
  readonly pageId: string;
  readonly title: string;
  readonly status: Runbook['status'];
  readonly health: Health;
  /** On a runbook without approved tests: drafts this user could approve there, when any. */
  readonly drafts?: number;
}

/** One page version in a runbook's history: the latest run of that version, without evidence. */
export interface RunSummaryView {
  readonly pageVersion: number;
  readonly finishedAt: string;
  readonly trigger: RunTrigger;
  readonly summary: TestRun['summary'];
  /** Failing tests that never passed before: requirements the page has not met yet. */
  readonly gaps: number;
  readonly regressed: readonly string[];
  readonly fixed: readonly string[];
  readonly failing: readonly string[];
}

/** Remediation records of a page by status; keys are never included here. */
export interface RemediationCounts {
  readonly open: number;
  readonly pending: number;
  readonly resolved: number;
}

export interface RunHistory {
  readonly pageId: string;
  /** Oldest first, at most the latest ten page versions of the current history. */
  readonly versions: readonly RunSummaryView[];
  readonly remediations: RemediationCounts;
}

/** The page view plus its history, for the byline and the full report. */
export interface PageReport {
  readonly state: PageState;
  readonly history: RunHistory;
}

/** How a check evaluates on the page's current version: a preview, never stored. */
export interface ChecksPreview {
  readonly pageVersion: number;
  readonly outcome: TestRun['results'][number]['outcome'];
  readonly checks: readonly {
    readonly id: string;
    readonly outcome: TestRun['results'][number]['outcome'];
    readonly reason: TestRun['results'][number]['assertions'][number]['reason'];
    /** An approved test on the page already checks the same text (when asked for). */
    readonly covered?: boolean;
  }[];
}

/** One block of the last passing version, as the restore view shows it. */
export interface RestorePassage {
  /** Headings the block sits under, joined with " › "; empty at the top of the page. */
  readonly section: string;
  readonly kind: 'paragraph' | 'listItem' | 'codeBlock' | 'panel' | 'tableCell' | 'heading';
  /** The block's exact text in that version, cut only when longer than the limit. */
  readonly text: string;
  readonly truncated: boolean;
  /** Whether the same text is still on the current version; absent when it could not be read. */
  readonly presentNow?: boolean;
}

/**
 * What a failing test's last passing version said (D-035): read live from the page's version
 * history as the user, evaluated again, never stored.
 */
export type RestoreView =
  | {
      readonly status: 'READY';
      readonly pageId: string;
      readonly lastPassingVersion: number;
      readonly currentVersion: number;
      readonly checks: readonly { readonly id: string; readonly passages: readonly RestorePassage[] }[];
    }
  | {
      /** The last passing version no longer passes this test (the test or evaluator changed). */
      readonly status: 'NOT_REPRODUCED';
      readonly pageId: string;
      readonly lastPassingVersion: number;
      readonly currentVersion: number;
    }
  | {
      /** The version could not be read, for example because it was deleted from the history. */
      readonly status: 'UNREADABLE';
      readonly pageId: string;
      readonly lastPassingVersion: number;
      readonly currentVersion: number;
    };
