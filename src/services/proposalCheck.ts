import { doc, p } from '../domain/adfNodes';
import type { Assertion } from '../domain/schemas';
import { normalise, type Block } from '../engine/adf';
import { findConfig, findThreshold } from '../engine/matchers';
import { ServiceError } from './errors';

// Extra rules for checks a model proposes (D-032). Checks a person writes are not restricted:
// they see and edit every field before saving.

function grounded(assertion: Assertion, source: readonly Block[]): string | undefined {
  if (assertion.kind === 'threshold' && findThreshold(source, assertion).length === 0) {
    return assertion.subject;
  }
  if (assertion.kind === 'configKey' && findConfig(source, assertion.key).length === 0) return assertion.key;
  return undefined;
}

/**
 * Rejects a threshold subject or config key that the chosen recovery steps do not use (the engine
 * would look for wording the runbook has no reason to contain), and ordering of anything but
 * actions and commands.
 */
export function checkProposal(assertions: readonly Assertion[], excerpts: readonly string[]): void {
  const source = normalise(doc(...excerpts.map((excerpt) => p(excerpt)))).blocks;
  for (const assertion of assertions) {
    const unknown = grounded(assertion, source);
    if (unknown !== undefined) {
      throw new ServiceError(
        'INVALID',
        `Check ${assertion.id}: "${unknown}" is not in the chosen recovery steps. Use words used in the quoted step, such as the noun next to the value.`,
      );
    }
    if (assertion.kind !== 'order') continue;
    const linked = assertions.filter((a) => a.id === assertion.before || a.id === assertion.after);
    if (linked.some((a) => a.kind !== 'action' && a.kind !== 'command')) {
      throw new ServiceError(
        'INVALID',
        `Check ${assertion.id}: order only actions and commands, and only when the incident states the order. Remove it.`,
      );
    }
  }
}
