import { describe, expect, test } from 'vitest';
import { doc, li, ol, p, type Node } from '../../test/fixtures/adf';
import { normalise } from './adf';
import {
  bindEvidence,
  compareCondition,
  conditionSpans,
  governingConditions,
  parseCondition,
} from './condition';

const wanted = parseCondition('if replication lag > 30 s');
const compare = (text: string) => compareCondition(wanted, parseCondition(text));

function bindingOf(node: Node, phrase: string) {
  const blocks = normalise(doc(node)).blocks;
  const block = blocks.find((b) => b.prose.includes(phrase));
  if (!block) throw new Error(`no block with "${phrase}"`);
  const start = block.prose.indexOf(phrase);
  return bindEvidence(wanted, governingConditions(block, start, start + phrase.length));
}

describe('parseCondition', () => {
  test('reads the subject, comparator and quantity', () => {
    expect(wanted).toMatchObject({
      subject: ['replication', 'lag'],
      comparator: '>',
      quantity: { value: 30, unit: 'second' },
      compound: false,
      ambiguous: false,
    });
  });

  test('turns "unless" into the complementary comparison', () => {
    expect(parseCondition('unless replication lag <= 30 s')).toMatchObject({
      comparator: '>',
      negated: false,
    });
  });

  test('reads a reversed comparison', () => {
    expect(parseCondition('if 30 s < replication lag').comparator).toBe('>');
  });
});

describe('compareCondition', () => {
  test('matches the same comparison in other words and units', () => {
    expect(compare('if replication lag exceeds 30 seconds')).toBe('MATCH');
    expect(compare('if replication lag > 0.5 min')).toBe('MATCH');
  });

  test('a different value or direction is a mismatch', () => {
    expect(compare('if replication lag > 60 s')).toBe('MISMATCH');
    expect(compare('if replication lag < 30 s')).toBe('MISMATCH');
  });

  test('a boundary change, a missing value or a compound condition is uncertain', () => {
    expect(compare('if replication lag >= 30 s')).toBe('UNCERTAIN');
    expect(compare('if replication lag is high')).toBe('UNCERTAIN');
    expect(compare('if replication lag > 30 s and the primary is down')).toBe('UNCERTAIN');
  });

  test('another subject is unrelated', () => {
    expect(compare('if cpu usage > 90 %')).toBe('UNRELATED');
  });
});

describe('governing conditions', () => {
  test('binds leading, trailing and lead-in conditions', () => {
    expect(bindingOf(p('If replication lag > 30 s, promote the replica.'), 'promote')).toBe('MATCH');
    expect(bindingOf(p('Promote the replica if replication lag > 30 s.'), 'promote')).toBe('MATCH');
    expect(bindingOf(ol(li('If replication lag > 30 s:', ol(li('Promote the replica.')))), 'promote')).toBe(
      'MATCH',
    );
  });

  test('"otherwise" negates the previous condition', () => {
    const page = p('If replication lag > 30 s, page the team. Otherwise, promote the replica.');
    expect(bindingOf(page, 'promote')).toBe('MISMATCH');
  });

  test('a sentence without a condition has none', () => {
    expect(bindingOf(p('If replication lag > 30 s, page the team. Promote the replica.'), 'promote')).toBe(
      'UNRELATED',
    );
  });

  test('condition spans cover the premise, not the instruction', () => {
    const text = 'if you promote the replica, update the connection string.';
    expect(conditionSpans(text).map((s) => text.slice(s.start, s.end))).toEqual([
      'if you promote the replica',
    ]);
  });
});
