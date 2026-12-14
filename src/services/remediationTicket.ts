import { doc, h, li, link, p, ul, type Node } from '../demo/adf';
import { describeAssertion } from '../domain/assertionText';
import type { StoredRevision } from '../domain/records';
import type { ReasonCode, TestResult } from '../domain/schemas';

// The content of a remediation ticket (D-031). It is built only from BLACKOUT's own approved test
// definition (published to the page audience on approval), reason codes, version numbers and a
// link. Page snippets, assertion details, explanations, incident keys and editors never appear:
// whoever follows the link is checked by Confluence itself.

const MAX_SUMMARY_CHARS = 255;

/** What to change in the runbook, by why the check failed. */
const CORRECTION: Partial<Record<ReasonCode, string>> = {
  NOT_FOUND: 'Add this step back to the runbook',
  NO_CONTENT: 'Restore the runbook content that holds this step',
  SCOPE_NOT_FOUND: 'Restore the section this step belongs to, with the step',
  PROHIBITED_ONLY: 'The runbook now forbids this step; state it as an instruction again',
  CONTRADICTION: 'Remove the instruction that contradicts this step',
  HEDGED_ONLY: 'State this step as a clear instruction, not an option',
  NON_INSTRUCTIONAL_ONLY: 'State this step as an instruction',
  THRESHOLD_MISMATCH: 'Set this limit back to the required value',
  THRESHOLD_CONFLICT: 'Keep one correct value for this limit',
  THRESHOLD_VALUE_MISSING: 'State the required value of this limit',
  COMPARATOR_MISMATCH: 'Restore the required comparison for this limit',
  CONFIG_VALUE_MISMATCH: 'Set this configuration back to the required value',
  CONFIG_VALUE_CONFLICT: 'Keep one correct value for this configuration',
  CONFIG_VALUE_MISSING: 'State the required value of this configuration',
  ORDER_VIOLATED: 'Put these steps back in the required order',
  ORDER_STEP_MISSING: 'Restore the missing step so the order holds',
  FORBIDDEN_PRESENT: 'Remove this instruction from the runbook',
  WORDING_DIFFERS: 'Restore the required wording of this step',
  CONDITION_MISMATCH: 'Restore the condition under which this step applies',
};
const DEFAULT_CORRECTION = 'Restore this requirement in the runbook';

export interface TicketInput {
  readonly title: string;
  readonly revision: StoredRevision;
  readonly result: TestResult;
  readonly pageId: string;
  readonly pageVersion: number;
  readonly evaluatorVersion: string;
  /** The site's base URL, from the Forge context; without it the page is named but not linked. */
  readonly siteUrl?: string;
}

export interface Ticket {
  readonly summary: string;
  readonly description: Node;
}

function attributionText(result: TestResult): string | undefined {
  const a = result.attribution;
  if (!a) return undefined;
  return a.status === 'VERIFIED'
    ? `The requirement stopped being met in page version ${String(a.version)} (verified).`
    : `The requirement stopped being met after version ${String(a.afterVersion)}, by version ${String(a.byVersion)} (not verified).`;
}

function pageLink(input: TicketInput): Node {
  const label = `Confluence page ${input.pageId}, version ${String(input.pageVersion)}`;
  if (!input.siteUrl) return p(label);
  const href = `${input.siteUrl}/wiki/pages/viewpage.action?pageId=${input.pageId}&pageVersion=${String(input.pageVersion)}`;
  return p(link(label, href));
}

export function remediationTicket(input: TicketInput): Ticket {
  const { result, revision } = input;
  const failed = result.assertions
    .filter((a) => a.outcome === 'FAIL')
    .flatMap((a) => {
      const assertion = revision.assertions.find((x) => x.id === a.id);
      return assertion ? [{ text: describeAssertion(assertion), reason: a.reason }] : [];
    });
  const attribution = attributionText(result);
  const evidence = [
    `Page version ${String(input.pageVersion)} checked by BLACKOUT evaluator ${input.evaluatorVersion}: FAIL.`,
    ...(result.lastPassingVersion === undefined
      ? []
      : [`Last passed on page version ${String(result.lastPassingVersion)}.`]),
    ...(attribution ? [attribution] : []),
    ...failed.map((f) => `Failed check, reason ${f.reason}: ${f.text}`),
  ];
  return {
    summary: `Runbook regression: ${input.title}`.slice(0, MAX_SUMMARY_CHARS),
    description: doc(
      p(
        'BLACKOUT found that a runbook no longer meets an approved recovery requirement. ' +
          'This ticket contains no page text and no incident content.',
      ),
      h(3, 'Failed requirement'),
      p(input.title),
      p(revision.procedure),
      h(3, 'Verified evidence'),
      ul(...evidence.map((line) => li(line))),
      h(3, 'Runbook'),
      pageLink(input),
      h(3, 'Recommended correction'),
      // ADF lists cannot be empty.
      failed.length > 0
        ? ul(...failed.map((f) => li(`${CORRECTION[f.reason] ?? DEFAULT_CORRECTION}: ${f.text}`)))
        : p(`${DEFAULT_CORRECTION}: ${revision.procedure}`),
      p(
        'BLACKOUT marks this regression resolved when the runbook passes again. ' +
          'It does not close this ticket.',
      ),
    ),
  };
}
