import { describe, expect, test } from 'vitest';
import { clauseBounds, findPhrase, lightStem, normalizeText, phraseStems, tokenize } from './text';

describe('normalizeText', () => {
  test('normalises unicode, NBSP, zero-width characters and smart quotes', () => {
    expect(normalizeText('Don’t drain “the” queue​')).toBe('Don\'t drain "the" queue');
    expect(normalizeText('Café')).toBe('Café');
  });

  test('collapses spaces but keeps line breaks', () => {
    expect(normalizeText('  a \t b\r\n\n  c  ')).toBe('a b\nc');
  });
});

describe('lightStem', () => {
  test('reduces common inflections to the same stem', () => {
    const same = [
      ['drain', 'draining', 'drained', 'drains'],
      ['queue', 'queues'],
      ['restart', 'restarting', 'restarted'],
      ['flush', 'flushes', 'flushing'],
      ['stop', 'stopped', 'stopping'],
      ['second', 'seconds', 's', 'sec', 'secs'],
    ];
    for (const words of same) expect(new Set(words.map(lightStem)).size).toBe(1);
  });

  test('leaves short words and double-s words alone', () => {
    expect(lightStem('is')).toBe('is');
    expect(lightStem('process')).toBe('process');
  });
});

describe('tokenize and findPhrase', () => {
  test('finds a phrase through inflections and stop words', () => {
    const tokens = tokenize('first, drain all of the payments queues.');
    expect(findPhrase(tokens, phraseStems('drain the payment queue'))).toHaveLength(1);
  });

  test('tolerates a small gap but not a large one', () => {
    expect(
      findPhrase(tokenize('drain the eu payment queue'), phraseStems('drain payment queue')),
    ).toHaveLength(1);
    expect(
      findPhrase(
        tokenize('drain logs, then check the dashboards for the payment queue'),
        phraseStems('drain payment queue'),
      ),
    ).toHaveLength(0);
  });

  test('does not match across sentences', () => {
    expect(
      findPhrase(tokenize('drain the cache. payment queue is fine'), phraseStems('drain payment queue')),
    ).toHaveLength(0);
  });

  test('reports offsets of the matched span', () => {
    const text = 'please drain the payment queue now';
    const [match] = findPhrase(tokenize(text), phraseStems('drain the payment queue'));
    expect(text.slice(match?.start, match?.end)).toBe('drain the payment queue');
  });
});

describe('clauseBounds', () => {
  test('splits on sentence ends, line breaks and contrastive conjunctions', () => {
    const text = 'Drain the queue, but never restart the database. Then wait';
    const restart = text.indexOf('restart');
    const [start, end] = clauseBounds(text, restart, restart + 7);
    expect(text.slice(start, end).trim()).toBe('never restart the database');
  });

  test('keeps a dotted command inside one clause', () => {
    const text = 'run deploy/payments.v2 now';
    expect(clauseBounds(text, 4, 22)).toEqual([0, text.length]);
  });

  test('does not split after common abbreviations', () => {
    const text = 'refund approval at rs. 10,000, e.g. for chargebacks';
    expect(clauseBounds(text, 0, 6)).toEqual([0, text.length]);
  });
});
