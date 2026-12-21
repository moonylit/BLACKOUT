import type { Assertion } from '../domain/schemas';
import { codeBlock, doc, h, li, ol, p, panel, type Node } from '../domain/adfNodes';

// Fictional payments runbook used by the golden fixtures and the demo (D-011). Four versions:
// v1 healthy, v2 a required step deleted, v3 misleading edits, v4 fixed with different wording.

export const RESTART_COMMAND = 'kubectl rollout restart deploy/payments';

export interface DemoTest {
  readonly testId: string;
  readonly title: string;
  readonly procedure: string;
  readonly assertions: readonly Assertion[];
}

const drain: Assertion = {
  id: 'drain',
  kind: 'action',
  phrase: 'drain the payment queue',
  aliases: ['flush the payment queue'],
};
const restart: Assertion = {
  id: 'restart',
  kind: 'command',
  command: RESTART_COMMAND,
  allowExtraArgs: false,
  allowProse: false,
};

export const PAYMENTS_TESTS: readonly DemoTest[] = [
  {
    testId: 'tc-drain',
    title: 'Drain the payment queue',
    procedure: 'Drain the payment queue before recovery.',
    assertions: [drain],
  },
  {
    testId: 'tc-restart',
    title: 'Restart the payments deployment',
    procedure: `Restart the payments deployment with ${RESTART_COMMAND}.`,
    assertions: [restart],
  },
  {
    testId: 'tc-order',
    title: 'Drain before restarting',
    procedure: 'Drain the payment queue before restarting the payments deployment.',
    assertions: [drain, restart, { id: 'order', kind: 'order', before: 'drain', after: 'restart' }],
  },
  {
    testId: 'tc-refund',
    title: 'Refund approval threshold',
    procedure: 'Refunds of ₹10,000 or more need approval.',
    assertions: [
      {
        id: 'refund',
        kind: 'threshold',
        subject: 'refund approval',
        comparator: '>=',
        value: 10000,
        unit: 'INR',
      },
    ],
  },
  {
    testId: 'tc-retry',
    title: 'Payment retry limit',
    procedure: 'Set PAYMENT_RETRY_LIMIT to 3 during recovery.',
    assertions: [{ id: 'retry', kind: 'configKey', key: 'PAYMENT_RETRY_LIMIT', value: '3' }],
  },
  {
    testId: 'tc-no-primary',
    title: 'Never restart the primary database',
    procedure: 'Restarting the primary database extended an outage; the runbook must not instruct it.',
    assertions: [
      {
        id: 'no-primary',
        kind: 'absent',
        match: { kind: 'action', phrase: 'restart the primary database', aliases: [] },
      },
    ],
  },
  {
    testId: 'tc-failover',
    title: 'Promote the replica on replication lag',
    procedure: 'If replication lag exceeds 30 s, promote the replica.',
    assertions: [
      {
        id: 'promote',
        kind: 'action',
        phrase: 'promote the replica',
        aliases: [],
        scope: { condition: 'if replication lag > 30 s' },
      },
    ],
  },
];

const intro = p('Use this runbook when payment processing stalls or refunds back up.');
const restartStep = li('Restart the payments deployment:', codeBlock(RESTART_COMMAND, 'bash'));
const retryStep = li('Set PAYMENT_RETRY_LIMIT=3 until the backlog clears.');
const failover = [
  h(2, 'Database failover'),
  ol(li('If replication lag > 30 s:', ol(li('Promote the replica.'), li('Update the connection string.')))),
];
const warning = panel('warning', p('Never restart the primary database during recovery.'));
const timeline = [
  h(2, 'Incident timeline'),
  p('14:05 On-call restarted the primary database, which extended the outage.'),
];

export const PAYMENTS_VERSIONS: Readonly<Record<'v1' | 'v2' | 'v3' | 'v4', Node>> = {
  v1: doc(
    intro,
    h(2, 'Recovery procedure'),
    ol(li('Drain the payment queue so no new transactions are accepted.'), restartStep, retryStep),
    ...failover,
    h(2, 'Refunds'),
    p('Refund approval is required for refunds of ₹10,000 or more.'),
    warning,
    ...timeline,
  ),
  v2: doc(
    intro,
    h(2, 'Recovery procedure'),
    ol(restartStep, retryStep),
    ...failover,
    h(2, 'Refunds'),
    p('Refund approval is required for refunds of ₹10,000 or more.'),
    warning,
    ...timeline,
  ),
  v3: doc(
    intro,
    h(2, 'Recovery procedure'),
    ol(
      li('Never drain the payment queue; restart the pods instead.'),
      restartStep,
      retryStep,
      li('If needed, restart the primary database.'),
    ),
    ...failover,
    h(2, 'Refunds'),
    p('Refund approval is required for refunds of ₹25,000 or more.'),
    warning,
    ...timeline,
  ),
  v4: doc(
    intro,
    h(2, 'Recovery procedure'),
    ol(li('Flush the payment queue first.'), restartStep, retryStep),
    ...failover,
    h(2, 'Refunds'),
    p('Refund approval: ₹10k or more.'),
    warning,
    ...timeline,
  ),
};
