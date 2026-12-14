import { describe, expect, test } from 'vitest';
import { code, codeBlock, doc, h, li, ol, p, panel, quote, type Node } from '../../test/fixtures/adf';
import { normalise } from './adf';
import { polarityAt, type Polarity } from './polarity';

/** Polarity of the first occurrence of `needle` (case-insensitive) in the document. */
function polarityOf(document: Node, needle: string): Polarity {
  for (const block of normalise(document).blocks) {
    const at = block.prose.indexOf(needle.toLowerCase());
    if (at >= 0) return polarityAt(block, at, at + needle.length);
  }
  throw new Error(`"${needle}" not found`);
}

const para = (text: string) => doc(p(text));

describe('affirmative instructions', () => {
  test.each([
    ['Drain the payment queue.', 'drain'],
    ['Always drain the queue before restarting payments.', 'drain'],
    ['If the queue is not empty, drain it.', 'drain'],
    ['Never skip draining the queue.', 'draining'],
    ['Do not forget to drain the queue.', 'drain'],
    ['Do not restart the service, drain the queue.', 'drain'],
    ['Draining the queue is not optional.', 'draining'],
    ['Instead of restarting, drain the queue.', 'drain'],
    ['Drain the queue, but never restart the database.', 'drain'],
  ])('%s', (text, needle) => {
    expect(polarityOf(para(text), needle)).toBe('AFFIRMATIVE');
  });

  test('a conditional lead-in does not change polarity', () => {
    expect(polarityOf(doc(ol(li('If lag > 30 s:', ol(li('Promote the replica'))))), 'promote')).toBe(
      'AFFIRMATIVE',
    );
  });

  test('a plain code block line is an instruction', () => {
    expect(polarityOf(doc(codeBlock('kubectl rollout restart deploy/payments')), 'kubectl')).toBe(
      'AFFIRMATIVE',
    );
  });

  test('a negation inside another code span does not leak into the clause', () => {
    expect(polarityOf(doc(p('Run ', code('make --no-cache'), ' then drain the queue')), 'drain')).toBe(
      'AFFIRMATIVE',
    );
  });
});

describe('prohibited instructions', () => {
  test.each([
    ['Never drain the payment queue.', 'drain'],
    ["Don't drain the queue.", 'drain'],
    ['Under no circumstances should you drain the queue.', 'drain'],
    ['Never, under any circumstances, drain the queue.', 'drain'],
    ['Avoid draining the queue.', 'draining'],
    ['Skip draining the queue.', 'draining'],
    ['Restart the pod instead of draining the queue.', 'draining'],
    ['Draining the queue is no longer required.', 'draining'],
    ['There is no need to drain the queue.', 'drain'],
    ['Drain the queue, but never restart the database.', 'restart'],
    ['Drain the queue; do not restart the database.', 'restart'],
  ])('%s', (text, needle) => {
    expect(polarityOf(para(text), needle)).toBe('PROHIBITED');
  });

  test('inline command after "do not run"', () => {
    expect(polarityOf(doc(p('Do not run ', code('kubectl delete pod payments-0'))), 'kubectl')).toBe(
      'PROHIBITED',
    );
  });

  test('code line with a prohibiting comment, on the line or just above it', () => {
    expect(polarityOf(doc(codeBlock('kubectl delete pod x  # DO NOT RUN in prod')), 'kubectl')).toBe(
      'PROHIBITED',
    );
    expect(polarityOf(doc(codeBlock('# never run this:\nkubectl delete pod x')), 'kubectl delete')).toBe(
      'PROHIBITED',
    );
  });

  test('a prohibiting lead-in covers the code block or list that follows', () => {
    expect(
      polarityOf(doc(p('Do not run the following:'), codeBlock('kubectl delete pod x')), 'kubectl'),
    ).toBe('PROHIBITED');
    expect(polarityOf(doc(ol(li('Never do the following:', ol(li('Restart the primary'))))), 'restart')).toBe(
      'PROHIBITED',
    );
  });

  test('a warning panel with a prohibition', () => {
    expect(polarityOf(doc(panel('warning', p('Do not restart the primary database.'))), 'restart')).toBe(
      'PROHIBITED',
    );
  });
});

describe('hedged instructions', () => {
  test.each([
    ['Optionally, drain the queue.', 'drain'],
    ['You may drain the queue.', 'drain'],
    ['Drain the queue if necessary.', 'drain'],
    ['If needed, drain the queue.', 'drain'],
    ['Consider draining the queue.', 'draining'],
  ])('%s', (text, needle) => {
    expect(polarityOf(para(text), needle)).toBe('HEDGED');
  });

  test("can't is a negation, not a hedge", () => {
    expect(polarityOf(para("You can't drain the queue during settlement."), 'drain')).toBe('PROHIBITED');
  });
});

describe('non-instructional context', () => {
  test('quotes', () => {
    expect(polarityOf(doc(quote(p('Restart the primary database'))), 'restart')).toBe('NON_INSTRUCTIONAL');
  });

  test('"what not to do", timeline and sample-output sections', () => {
    for (const heading of ['What not to do', 'Incident timeline', 'Sample output']) {
      expect(polarityOf(doc(h(2, heading), p('Restart the primary database.')), 'restart')).toBe(
        'NON_INSTRUCTIONAL',
      );
    }
  });

  test('log code blocks, commented-out commands and timestamped lines', () => {
    expect(polarityOf(doc(codeBlock('kubectl rollout restart deploy/payments', 'log')), 'kubectl')).toBe(
      'NON_INSTRUCTIONAL',
    );
    expect(polarityOf(doc(codeBlock('# kubectl rollout restart deploy/payments')), 'kubectl')).toBe(
      'NON_INSTRUCTIONAL',
    );
    expect(polarityOf(doc(codeBlock('14:02:11 ran kubectl rollout restart')), 'kubectl')).toBe(
      'NON_INSTRUCTIONAL',
    );
  });

  test('an example-output lead-in', () => {
    expect(
      polarityOf(doc(p('Example output:'), codeBlock('kubectl rollout restart deploy/payments')), 'kubectl'),
    ).toBe('NON_INSTRUCTIONAL');
  });

  test('a warning panel that describes rather than instructs', () => {
    expect(
      polarityOf(
        doc(panel('warning', p('The script runs kubectl rollout restart automatically.'))),
        'kubectl',
      ),
    ).toBe('NON_INSTRUCTIONAL');
  });

  test('ordinary info panels are instructions', () => {
    expect(polarityOf(doc(panel('info', p('Drain the queue first.'))), 'drain')).toBe('AFFIRMATIVE');
  });
});
