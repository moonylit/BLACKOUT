import { z } from 'zod';

// Zod is the source of truth for the data model (ARCHITECTURE §5–6).

export const MAX_ASSERTIONS_PER_TEST = 10;
export const MAX_REFS_PER_ASSERTION = 3;
export const MAX_SNIPPET_CHARS = 300;
const MAX_ALIASES = 10;

export const OutcomeSchema = z.enum(['PASS', 'FAIL', 'REVIEW_REQUIRED']);
export type Outcome = z.infer<typeof OutcomeSchema>;

export const TransitionSchema = z.enum([
  'NEW',
  'STILL_PASSING',
  'REGRESSED',
  'FIXED',
  'STILL_FAILING',
  'NEEDS_REVIEW',
]);
export type Transition = z.infer<typeof TransitionSchema>;

export const ReasonCodeSchema = z.enum([
  'MATCHED',
  'NOT_FOUND',
  'NO_CONTENT',
  'SCOPE_NOT_FOUND',
  'PROHIBITED_ONLY',
  'CONTRADICTION',
  'HEDGED_ONLY',
  'NON_INSTRUCTIONAL_ONLY',
  'THRESHOLD_MISMATCH',
  'THRESHOLD_CONFLICT',
  'THRESHOLD_VALUE_MISSING',
  'COMPARATOR_MISMATCH',
  'CONFIG_VALUE_MISMATCH',
  'CONFIG_VALUE_CONFLICT',
  'CONFIG_VALUE_MISSING',
  'ORDER_OK',
  'ORDER_VIOLATED',
  'ORDER_STEP_MISSING',
  'ORDER_STEP_UNCERTAIN',
  'ABSENT_OK',
  'FORBIDDEN_PRESENT',
  'FORBIDDEN_HEDGED',
  'WORDING_DIFFERS',
  'CONDITION_MISMATCH',
  'CONDITION_UNCERTAIN',
]);
export type ReasonCode = z.infer<typeof ReasonCodeSchema>;

const nonBlank = (max: number) =>
  z
    .string()
    .max(max)
    .refine((s) => s.trim().length > 0, 'must not be blank');

// A phrase must keep at least one word that is not a stop word (checked again by the engine).
const phrase = nonBlank(120).refine(
  (s) => /[\p{L}\p{N}]{2,}/u.test(s.replace(/\b(the|a|an|to|of|and|or)\b/gi, '')),
  'must contain a meaningful word',
);

const AssertionIdSchema = z.string().regex(/^[a-z0-9-]{1,16}$/);

export const ScopeSchema = z
  .object({
    headings: z.array(nonBlank(120)).min(1).max(5).optional(),
    condition: phrase.optional(),
  })
  .refine(
    (s) => s.headings !== undefined || s.condition !== undefined,
    'scope needs headings or a condition',
  );
export type Scope = z.infer<typeof ScopeSchema>;

const base = { id: AssertionIdSchema, scope: ScopeSchema.optional() };

const CommandMatchSchema = z.object({
  kind: z.literal('command'),
  command: nonBlank(300),
  allowExtraArgs: z.boolean().default(false),
  allowProse: z.boolean().default(false),
});

const ActionMatchSchema = z.object({
  kind: z.literal('action'),
  phrase,
  aliases: z.array(phrase).max(MAX_ALIASES).default([]),
});

export const CommandAssertionSchema = CommandMatchSchema.extend(base);
export const ActionAssertionSchema = ActionMatchSchema.extend(base);

export const ConfigKeyAssertionSchema = z.object({
  ...base,
  kind: z.literal('configKey'),
  key: z.string().regex(/^[A-Za-z_][A-Za-z0-9_.-]{0,99}$/),
  value: nonBlank(100).optional(),
});

export const ComparatorSchema = z.enum(['>=', '>', '<=', '<', '=']);
export type Comparator = z.infer<typeof ComparatorSchema>;

export const UnitSchema = z.enum(['INR', 'USD', 'EUR', 'second', 'percent', 'count']);
export type Unit = z.infer<typeof UnitSchema>;

export const ThresholdAssertionSchema = z.object({
  ...base,
  kind: z.literal('threshold'),
  subject: phrase,
  comparator: ComparatorSchema,
  value: z.number(),
  unit: UnitSchema,
});

export const OrderAssertionSchema = z.object({
  ...base,
  kind: z.literal('order'),
  before: AssertionIdSchema,
  after: AssertionIdSchema,
});

export const AbsentAssertionSchema = z.object({
  ...base,
  kind: z.literal('absent'),
  match: z.discriminatedUnion('kind', [CommandMatchSchema, ActionMatchSchema]),
});

export const AssertionSchema = z.discriminatedUnion('kind', [
  CommandAssertionSchema,
  ActionAssertionSchema,
  ConfigKeyAssertionSchema,
  ThresholdAssertionSchema,
  OrderAssertionSchema,
  AbsentAssertionSchema,
]);
export type Assertion = z.infer<typeof AssertionSchema>;
export type CommandAssertion = z.infer<typeof CommandAssertionSchema>;
export type ActionAssertion = z.infer<typeof ActionAssertionSchema>;
export type ConfigKeyAssertion = z.infer<typeof ConfigKeyAssertionSchema>;
export type ThresholdAssertion = z.infer<typeof ThresholdAssertionSchema>;
export type OrderAssertion = z.infer<typeof OrderAssertionSchema>;
export type AbsentAssertion = z.infer<typeof AbsentAssertionSchema>;
export type CommandMatch = z.infer<typeof CommandMatchSchema>;
export type ActionMatch = z.infer<typeof ActionMatchSchema>;

const ORDERABLE: ReadonlySet<Assertion['kind']> = new Set(['command', 'action', 'configKey', 'threshold']);

export const AssertionListSchema = z
  .array(AssertionSchema)
  .min(1)
  .max(MAX_ASSERTIONS_PER_TEST)
  .superRefine((assertions, ctx) => {
    const byId = new Map<string, Assertion>();
    for (const a of assertions) {
      if (byId.has(a.id)) ctx.addIssue({ code: 'custom', message: `duplicate assertion id ${a.id}` });
      byId.set(a.id, a);
    }
    for (const a of assertions) {
      if (a.kind !== 'order') continue;
      for (const ref of [a.before, a.after]) {
        const target = byId.get(ref);
        if (!target || !ORDERABLE.has(target.kind)) {
          ctx.addIssue({ code: 'custom', message: `order ${a.id} references invalid step ${ref}` });
        }
      }
      if (a.before === a.after)
        ctx.addIssue({ code: 'custom', message: `order ${a.id} compares a step to itself` });
    }
  });

export const SourceRefSchema = z.object({
  issueKey: z.string().regex(/^[A-Z][A-Z0-9]+-\d+$/),
  issueId: z.string().regex(/^\d+$/),
  field: z.enum(['description', 'comment', 'resolution']),
  commentId: z.string().optional(),
  // Legacy records are readable until the privacy sweep removes copied quotations.
  excerpt: z.string().max(500).optional(),
  excerptHash: z.string().optional(),
});
export type SourceRef = z.infer<typeof SourceRefSchema>;

export const TestRevisionSchema = z.object({
  testId: z.string().min(1).max(64),
  revision: z.number().int().positive(),
  procedure: nonBlank(1000),
  assertions: AssertionListSchema,
  sources: z.array(SourceRefSchema).max(10),
  origin: z.enum(['EXTRACTED', 'ROVO', 'MANUAL']),
  approvedBy: z.string().optional(),
  approvedAt: z.string().optional(),
  authoredBy: z.string().optional(),
  publishedToPageAudience: z.boolean(),
});
export type TestRevision = z.infer<typeof TestRevisionSchema>;

export const BlockRefSchema = z.object({
  blockId: z.string(),
  section: z.string().max(MAX_SNIPPET_CHARS),
  snippet: z.string().max(MAX_SNIPPET_CHARS),
});
export type BlockRef = z.infer<typeof BlockRefSchema>;

export const MAX_DETAIL_CHARS = 200;
export const MAX_EXPLANATION_CHARS = 4000;

export const AssertionResultSchema = z.object({
  id: AssertionIdSchema,
  outcome: OutcomeSchema,
  reason: ReasonCodeSchema,
  detail: z.string().max(MAX_DETAIL_CHARS).optional(),
  matched: z.array(BlockRefSchema).max(MAX_REFS_PER_ASSERTION),
  negated: z.array(BlockRefSchema).max(MAX_REFS_PER_ASSERTION),
  matchCount: z.number().int().nonnegative(),
});
export type AssertionResult = z.infer<typeof AssertionResultSchema>;

export const AttributionSchema = z.discriminatedUnion('status', [
  z
    .strictObject({
      status: z.literal('VERIFIED'),
      version: z.number().int().positive(),
      authorId: z.string().optional(),
      authorRemoved: z.literal(true).optional(),
    })
    .refine((r) => (r.authorId !== undefined) !== (r.authorRemoved === true)),
  z.strictObject({
    status: z.literal('UNVERIFIED'),
    afterVersion: z.number().int().positive(),
    byVersion: z.number().int().positive(),
  }),
]);
export type Attribution = z.infer<typeof AttributionSchema>;

export const TestResultSchema = z.object({
  testId: z.string(),
  revision: z.number().int().positive(),
  outcome: OutcomeSchema,
  transition: TransitionSchema,
  method: z.enum(['DETERMINISTIC', 'SEMANTIC_CACHED']),
  assertions: z.array(AssertionResultSchema).max(MAX_ASSERTIONS_PER_TEST),
  explanation: z.string().max(MAX_EXPLANATION_CHARS),
  lastPassingVersion: z.number().int().positive().optional(),
  attribution: AttributionSchema.optional(),
});
export type TestResult = z.infer<typeof TestResultSchema>;
