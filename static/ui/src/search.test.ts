import { expect, test } from 'vitest';
import { matchesQuery } from './search';

test('the search matches every word in any order, ignoring case', () => {
  expect(matchesQuery('', 'Payments runbook')).toBe(true);
  expect(matchesQuery('  ', 'Payments runbook')).toBe(true);
  expect(matchesQuery('RUNBOOK pay', 'Payments runbook')).toBe(true);
  expect(matchesQuery('ops-12', 'OPS-12', 'Queue backlog')).toBe(true);
  expect(matchesQuery('payments failover', 'Payments runbook')).toBe(false);
});
