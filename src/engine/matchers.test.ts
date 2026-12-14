import { describe, expect, test } from 'vitest';
import type { ActionMatch, CommandMatch, ThresholdAssertion } from '../domain/schemas';
import { code, codeBlock, doc, expand, h, li, ol, p, table, type Node } from '../../test/fixtures/adf';
import { normalise } from './adf';
import {
  findAction,
  findCommand,
  findConfig,
  findThreshold,
  happensBefore,
  inScope,
  type Hit,
} from './matchers';

const blocks = (...content: Node[]) => normalise(doc(...content)).blocks;
const cmd = (command: string, extra: Partial<CommandMatch> = {}): CommandMatch => ({
  kind: 'command',
  command,
  allowExtraArgs: false,
  allowProse: false,
  ...extra,
});
const action = (phrase: string, aliases: string[] = []): ActionMatch => ({ kind: 'action', phrase, aliases });
const threshold = (extra: Partial<ThresholdAssertion> = {}): ThresholdAssertion => ({
  id: 't',
  kind: 'threshold',
  subject: 'refund approval',
  comparator: '>=',
  value: 10000,
  unit: 'INR',
  ...extra,
});
const texts = (hits: readonly Hit[]) => hits.map((x) => x.block.text.slice(x.start, x.end));

describe('findCommand', () => {
  const restart = cmd('kubectl rollout restart deploy/payments');

  test('matches code blocks and inline code, case-sensitively', () => {
    const found = findCommand(
      blocks(
        codeBlock('kubectl rollout restart deploy/payments'),
        p('Then run ', code('kubectl rollout restart deploy/payments'), '.'),
        codeBlock('KUBECTL ROLLOUT RESTART DEPLOY/PAYMENTS'),
      ),
      restart,
    );
    expect(found).toHaveLength(2);
    expect(found.every((x) => x.polarity === 'AFFIRMATIVE')).toBe(true);
  });

  test('strips prompts, sudo, chained commands and trailing comments', () => {
    const found = findCommand(
      blocks(
        codeBlock(
          '$ sudo kubectl rollout restart deploy/payments\n' +
            'kubectl get pods && kubectl rollout restart deploy/payments | tee out.txt\n' +
            'kubectl rollout restart deploy/payments  # restarts every pod',
        ),
      ),
      restart,
    );
    expect(texts(found)).toEqual([
      'kubectl rollout restart deploy/payments',
      'kubectl rollout restart deploy/payments',
      'kubectl rollout restart deploy/payments',
    ]);
  });

  test('extra arguments make an approximate match unless allowed; changed ones do not match', () => {
    const page = blocks(
      codeBlock('kubectl -n prod rollout restart deploy/payments'),
      codeBlock('kubectl rollout restart deploy/orders'),
    );
    expect(findCommand(page, restart).map((x) => x.approximate)).toEqual([true]);
    expect(findCommand(page, { ...restart, allowExtraArgs: true }).map((x) => x.approximate)).toEqual([
      false,
    ]);
  });

  test('extra positional words stay approximate even when extra arguments are allowed', () => {
    const page = blocks(codeBlock('kubectl delete rollout restart deploy/payments'));
    expect(findCommand(page, { ...restart, allowExtraArgs: true }).map((x) => x.approximate)).toEqual([true]);
  });

  test('separators and comments inside quotes do not split a command', () => {
    const page = blocks(codeBlock('echo "done; kubectl rollout restart deploy/payments # later"'));
    expect(findCommand(page, { ...restart, allowExtraArgs: true })).toHaveLength(0);
  });

  test('plain prose only counts when allowed', () => {
    const page = blocks(p('Run kubectl rollout restart deploy/payments on the bastion.'));
    expect(findCommand(page, restart)).toHaveLength(0);
    expect(texts(findCommand(page, { ...restart, allowProse: true }))).toEqual([
      'kubectl rollout restart deploy/payments',
    ]);
  });

  test('a commented-out command is found but not instructional', () => {
    const [hit] = findCommand(blocks(codeBlock('# kubectl rollout restart deploy/payments')), restart);
    expect(hit?.polarity).toBe('NON_INSTRUCTIONAL');
  });
});

describe('findAction', () => {
  test('matches stemmed phrases and approved aliases, not code blocks or headings', () => {
    const found = findAction(
      blocks(
        h(2, 'Drain the payment queue'),
        p('Drain the payment queue.'),
        p('Flushing the payments queue clears stuck refunds.'),
        codeBlock('drain payment queue'),
      ),
      action('drain the payment queue', ['flush the payment queue']),
    );
    expect(texts(found)).toEqual(['Drain the payment queue', 'Flushing the payments queue']);
  });

  test('does not match across sentences', () => {
    expect(
      findAction(blocks(p('Drain it. The payment queue is shared.')), action('drain payment queue')),
    ).toEqual([]);
  });
});

describe('findConfig', () => {
  test('reads the value after =, :, "to" or "is"', () => {
    const found = findConfig(
      blocks(
        codeBlock('PAYMENT_RETRY_LIMIT=3'),
        p('Set ', code('PAYMENT_RETRY_LIMIT'), ' to 5.'),
        p('PAYMENT_RETRY_LIMIT: "7"'),
        p('Check PAYMENT_RETRY_LIMIT in the dashboard'),
      ),
      'PAYMENT_RETRY_LIMIT',
    );
    expect(found.map((x) => x.value)).toEqual(['3', '5', '7', null]);
  });

  test('keys are exact and case-sensitive', () => {
    expect(
      findConfig(blocks(p('payment_retry_limit=3 and PAYMENT_RETRY_LIMIT_MAX=4')), 'PAYMENT_RETRY_LIMIT'),
    ).toEqual([]);
  });
});

describe('findThreshold', () => {
  test('reads values and comparators in the subject clause', () => {
    const found = findThreshold(
      blocks(
        p('Refund approval is required for amounts of ₹10,000 or more.'),
        p('Refund approval: above ₹1 lakh needs a director.'),
        p('Refund approval matters. Escalate at ₹5,000.'),
      ),
      threshold(),
    );
    expect(found.map((x) => x.readings)).toEqual([
      [{ value: 10000, comparator: '>=' }],
      [{ value: 100000, comparator: '>' }],
      [],
    ]);
  });

  test('ignores quantities in other units', () => {
    const [hit] = findThreshold(blocks(p('Refund approval takes 30 s for $10,000.')), threshold());
    expect(hit?.readings).toEqual([]);
  });

  test('converts durations to seconds', () => {
    const [hit] = findThreshold(
      blocks(p('Fail over when replication lag exceeds 2 min.')),
      threshold({ subject: 'replication lag', comparator: '>', value: 120, unit: 'second' }),
    );
    expect(hit?.readings).toEqual([{ value: 120, comparator: '>' }]);
  });
});

describe('inScope', () => {
  const page = blocks(
    h(2, 'Recovery'),
    h(3, 'Payments'),
    p('Drain the queue.'),
    h(2, 'Rollback'),
    p('Drain the queue.'),
    ol(li('If replication lag > 30 s:', ol(li('Promote the replica')))),
    expand('Old procedure', p('Restart the primary')),
  );

  test('heading scope matches an in-order subsequence of the section path', () => {
    expect(inScope(page, { headings: ['Recovery', 'Payments'] })?.map((b) => b.text)).toEqual([
      'Drain the queue.',
    ]);
    expect(inScope(page, { headings: ['Payments', 'Recovery'] })).toBeNull();
  });

  test('a condition scope does not filter blocks: the evaluator binds each match to its condition', () => {
    expect(inScope(page, { condition: 'if replication lag > 30 s' })).toBe(page);
  });

  test('heading scope matches whole headings, ignoring numbering', () => {
    const numbered = blocks(h(2, '2. Recovery'), p('Drain the queue.'), h(2, 'Recovery checks'), p('Check.'));
    expect(inScope(numbered, { headings: ['Recovery'] })?.map((b) => b.text)).toEqual(['Drain the queue.']);
  });

  test('no scope keeps every block', () => {
    expect(inScope(page, undefined)).toBe(page);
  });

  test('table cells are matched individually', () => {
    expect(
      findAction(blocks(table(['Step', 'Drain the payment queue'])), action('drain payment queue')),
    ).toHaveLength(1);
  });
});

describe('happensBefore', () => {
  const pair = (text: string): [Hit, Hit] => {
    const page = blocks(p(text));
    const [drain] = findAction(page, action('drain the queue'));
    const [restart] = findAction(page, action('restart payments'));
    if (!drain || !restart) throw new Error('missing step');
    return [drain, restart];
  };

  test.each([
    ['Drain the queue, then restart payments.', true],
    ['Restart payments, then drain the queue.', false],
    ['Restart payments after you drain the queue.', true],
    ['Restart payments once you drain the queue.', true],
    ['Before you restart payments, drain the queue.', true],
    ['Drain the queue before you restart payments.', true],
  ])('%s', (text, drainFirst) => {
    const [drain, restart] = pair(text);
    expect(happensBefore(drain, restart)).toBe(drainFirst);
    expect(happensBefore(restart, drain)).toBe(!drainFirst);
  });

  test('different blocks follow document order', () => {
    const page = blocks(ol(li('Restart payments'), li('Drain the queue')));
    const [drain] = findAction(page, action('drain the queue'));
    const [restart] = findAction(page, action('restart payments'));
    if (!drain || !restart) throw new Error('missing step');
    expect(happensBefore(restart, drain)).toBe(true);
  });
});
