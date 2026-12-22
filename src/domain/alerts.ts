import { z } from 'zod';
import { ProjectKeySchema } from './incidents';
import { TestIdSchema } from './records';

// Break alerts (D-038): a runbook can open its remediation ticket by itself, as the app, as soon
// as a published run shows a confirmed regression. An editor turns it on per runbook and confirms
// once that the test is shared with the Jira project. No account is stored here: the ticket's
// watchers are the people already recorded as having approved or created the failing test.

const IsoSchema = z.string().min(1).max(40);

/** Why the last automatic ticket could not be completed; shown to editors with what fixes it. */
export const AlertFailureSchema = z.object({
  at: IsoSchema,
  testId: TestIdSchema.optional(),
  reason: z.enum(['NO_PROJECT_ACCESS', 'CREATE_FAILED', 'WATCHERS_FAILED']),
});
export type AlertFailure = z.infer<typeof AlertFailureSchema>;

export const AlertSettingSchema = z.object({
  pageId: z.string().regex(/^\d{1,20}$/),
  projectKey: ProjectKeySchema,
  enabledAt: IsoSchema,
  /** The site's https origin when alerts were turned on, for the page link in the ticket. */
  siteUrl: z.url({ protocol: /^https$/ }).optional(),
  lastFailure: AlertFailureSchema.optional(),
});
export type AlertSetting = z.infer<typeof AlertSettingSchema>;

export const SetAlertsInputSchema = z.discriminatedUnion('enabled', [
  z.object({ enabled: z.literal(true), projectKey: ProjectKeySchema, shareWithProject: z.literal(true) }),
  z.object({ enabled: z.literal(false) }),
]);

/** What the byline dialog shows about a runbook's alerts. */
export interface AlertsView {
  readonly enabled: boolean;
  readonly projectKey?: string;
  readonly canChange: boolean;
  readonly lastFailure?: AlertFailure;
}
