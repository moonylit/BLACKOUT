import { describe, expect, test } from 'vitest';
import { TestRevisionSchema } from '../../src/domain/schemas';
import { normalise } from '../../src/engine/adf';
import { evaluateTest } from '../../src/engine/evaluate';
import { ADVERSARIAL_CASES } from './adversarial.cases';

const revision = (assertions: readonly unknown[]) =>
  TestRevisionSchema.parse({
    testId: 'tc-adversarial',
    revision: 1,
    procedure: 'Adversarial check',
    assertions,
    sources: [],
    origin: 'MANUAL',
    authoredBy: 'user-1',
    publishedToPageAudience: true,
  });

describe('adversarial evaluator cases', () => {
  test.each(ADVERSARIAL_CASES.map((c) => [`${c.finding} ${c.id}`, c] as const))('%s', (_name, c) => {
    const result = evaluateTest(normalise(c.doc), revision(c.assertions));
    const checked = result.assertions.find((a) => a.id === (c.check ?? result.assertions[0]?.id));
    expect({ outcome: checked?.outcome, reason: c.reason ? checked?.reason : undefined }).toEqual({
      outcome: c.outcome,
      reason: c.reason,
    });
  });
});
