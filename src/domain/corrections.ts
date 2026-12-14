import type { ReasonCode } from './schemas';

// Plain-language meaning of reason codes and the documentation change each one calls for. Shared
// by remediation tickets and the Rovo agent, so both give the same advice for the same failure.

const REASON: Readonly<Record<ReasonCode, string>> = {
  MATCHED: 'The runbook instructs this.',
  NOT_FOUND: 'The runbook no longer contains this step.',
  NO_CONTENT: 'The runbook has no content that could contain this step.',
  SCOPE_NOT_FOUND: 'The section this step must appear in is missing.',
  PROHIBITED_ONLY: 'The runbook mentions this step only to forbid it.',
  CONTRADICTION: 'The runbook both instructs and forbids this step.',
  HEDGED_ONLY: 'The runbook mentions this step only as optional or uncertain.',
  NON_INSTRUCTIONAL_ONLY: 'The runbook mentions this step without instructing it.',
  THRESHOLD_MISMATCH: 'The runbook states a different value for this limit.',
  THRESHOLD_CONFLICT: 'The runbook states conflicting values for this limit.',
  THRESHOLD_VALUE_MISSING: 'The runbook mentions this limit without a value.',
  COMPARATOR_MISMATCH: 'The runbook states a different comparison for this limit.',
  CONFIG_VALUE_MISMATCH: 'The runbook sets a different value for this configuration.',
  CONFIG_VALUE_CONFLICT: 'The runbook sets conflicting values for this configuration.',
  CONFIG_VALUE_MISSING: 'The runbook mentions this configuration without a value.',
  ORDER_OK: 'The steps appear in the required order.',
  ORDER_VIOLATED: 'The steps appear in the wrong order.',
  ORDER_STEP_MISSING: 'A step needed for the order check is missing.',
  ORDER_STEP_UNCERTAIN: 'A step needed for the order check could not be confirmed.',
  ABSENT_OK: 'The forbidden instruction is not present.',
  FORBIDDEN_PRESENT: 'The runbook now instructs something that must not be done.',
  FORBIDDEN_HEDGED: 'The runbook mentions a forbidden action as an option.',
  WORDING_DIFFERS: 'The step is present but worded differently from the requirement.',
  CONDITION_MISMATCH: 'The step applies under a different condition than required.',
  CONDITION_UNCERTAIN: 'The condition under which the step applies could not be confirmed.',
};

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

export const reasonText = (reason: ReasonCode): string => REASON[reason];

/** The documentation change for a failed check, followed by the check itself. */
export const correctionFor = (reason: ReasonCode | undefined, check: string): string =>
  `${(reason && CORRECTION[reason]) ?? DEFAULT_CORRECTION}: ${check}`;
