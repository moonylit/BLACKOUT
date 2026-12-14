import type { ActionMatch, Assertion, CommandMatch, Scope } from './schemas';

// Plain-language rendering of a stored assertion, field by field, so an approver sees exactly
// what will be checked (M7). Every field that affects evaluation appears in the text.

const quote = (s: string): string => `"${s}"`;

function matchText(match: ActionMatch | CommandMatch): string {
  if (match.kind === 'action') {
    const aliases = match.aliases.length > 0 ? ` (or ${match.aliases.map(quote).join(', ')})` : '';
    return `the action ${quote(match.phrase)}${aliases}`;
  }
  const options = [
    match.allowExtraArgs ? 'extra arguments allowed' : 'exact arguments',
    match.allowProse ? 'may be written in prose' : 'must appear as a command',
  ];
  return `the command ${quote(match.command)} (${options.join('; ')})`;
}

function scopeText(scope: Scope | undefined): string {
  if (!scope) return '';
  const parts = [
    ...(scope.headings ? [`under ${scope.headings.map(quote).join(' › ')}`] : []),
    ...(scope.condition ? [`when ${quote(scope.condition)}`] : []),
  ];
  return ` [${parts.join(', ')}]`;
}

export function describeAssertion(assertion: Assertion): string {
  const scope = scopeText(assertion.scope);
  switch (assertion.kind) {
    case 'action':
    case 'command':
      return `${assertion.id}: the page instructs ${matchText(assertion)}${scope}`;
    case 'configKey':
      return `${assertion.id}: the page sets ${quote(assertion.key)}${
        assertion.value === undefined ? '' : ` to ${quote(assertion.value)}`
      }${scope}`;
    case 'threshold':
      return `${assertion.id}: ${quote(assertion.subject)} ${assertion.comparator} ${String(assertion.value)} ${assertion.unit}${scope}`;
    case 'absent':
      return `${assertion.id}: the page does not instruct ${matchText(assertion.match)}${scope}`;
    case 'order':
      return `${assertion.id}: ${assertion.before} comes before ${assertion.after}${scope}`;
  }
}
