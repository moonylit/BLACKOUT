import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  contextFromStatus,
  formatIST,
  formatStatusLine,
  parseContext,
  parseUsage,
  sumTranscript,
  warnings,
} from './lib.mjs';

test('parseUsage reads session and weekly limits', () => {
  const text = [
    'Current session: 28% used · 3h 28m of 5h · resets Dec 13, 10pm (Asia/Kolkata)',
    'Current week (all models): 6% used · day 1 of 7 · resets Dec 19, 11:30pm (Asia/Kolkata)',
  ].join('\n');

  const usage = parseUsage(text);

  assert.deepEqual(usage.fiveHour, { used: 28, resets: 'Dec 13, 10pm (Asia/Kolkata)' });
  assert.deepEqual(usage.weekly, { used: 6, resets: 'Dec 19, 11:30pm (Asia/Kolkata)' });
  assert.equal(usage.extra, null);
});

test('parseUsage returns null metrics for unrecognised output', () => {
  assert.deepEqual(parseUsage('nothing here'), { fiveHour: null, weekly: null, extra: null });
});

test('parseContext reads model, used, window and percentage', () => {
  const text = '**Model:** claude-sonnet-5-5  \n**Tokens:** 111.6k / 1m (11%)';

  assert.deepEqual(parseContext(text), {
    model: 'claude-sonnet-5-5',
    used: 111600,
    size: 1000000,
    percent: 11,
  });
});

test('parseContext returns null when the token line is missing', () => {
  assert.equal(parseContext('error'), null);
});

test('sumTranscript counts each message once and skips bad lines', () => {
  const line = (id, output) =>
    JSON.stringify({
      type: 'assistant',
      message: {
        id,
        usage: {
          input_tokens: 2,
          cache_creation_input_tokens: 10,
          cache_read_input_tokens: 100,
          output_tokens: output,
        },
      },
    });

  const totals = sumTranscript([line('a', 1), line('a', 5), line('b', 7), 'not json', ''].join('\n'));

  assert.deepEqual(totals, { input: 4, cacheWrite: 20, cacheRead: 200, output: 12, requests: 2 });
});

test('formatIST converts epoch seconds to India time', () => {
  assert.equal(formatIST(1797179400), '13 Dec, 10:00 pm IST');
  assert.equal(formatIST(undefined), 'unavailable');
});

test('warnings fire at the 70, 80 and 85 percent thresholds', () => {
  assert.deepEqual(warnings({ context: 69, fiveHour: 79, weekly: null }), []);
  assert.match(warnings({ context: 70 })[0], /70%/);
  assert.match(warnings({ context: 85 })[0], /compaction/);
  assert.match(warnings({ fiveHour: 80 })[0], /5-hour/);
  assert.match(warnings({ weekly: 100 })[1], /paid usage/);
});

test('contextFromStatus sums current usage', () => {
  const data = {
    context_window: {
      context_window_size: 1000000,
      used_percentage: 12,
      current_usage: {
        input_tokens: 1,
        cache_creation_input_tokens: 2,
        cache_read_input_tokens: 3,
      },
    },
  };

  assert.deepEqual(contextFromStatus(data), { used: 6, size: 1000000, percent: 12 });
});

test('formatStatusLine marks missing metrics as unavailable', () => {
  const line = formatStatusLine({ model: { display_name: 'Sonnet' } });

  assert.match(line, /Sonnet/);
  assert.match(line, /ctx unavailable/);
  assert.match(line, /5h unavailable/);
});

test('formatStatusLine shows usage, reset time and warnings', () => {
  const line = formatStatusLine({
    model: { display_name: 'Sonnet' },
    context_window: {
      context_window_size: 1000000,
      used_percentage: 86,
      current_usage: { input_tokens: 860000 },
    },
    rate_limits: { five_hour: { used_percentage: 41.4, resets_at: 1797179400 } },
  });

  assert.match(line, /ctx 860k\/1000k 86% \(140k left\)/);
  assert.match(line, /5h 41% used, 59% left, resets 13 Dec, 10:00 pm IST/);
  assert.match(line, /compaction/);
});

test('parseUsage passes through an extra usage line and tolerates a missing reset', () => {
  const usage = parseUsage('Current session: 90% used\nExtra usage: $1.00 spent');

  assert.deepEqual(usage.fiveHour, { used: 90, resets: null });
  assert.equal(usage.extra, 'Extra usage: $1.00 spent');
});

test('formatStatusLine shows a spend limit only when Claude Code reports one', () => {
  const line = formatStatusLine({ rate_limits: { spend_limit: { used_percentage: 10 } } });

  assert.match(line, /model unavailable/);
  assert.match(line, /paid 10% used, 90% left, resets unavailable/);
});
