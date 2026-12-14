import { codeBlock, doc, h, li, ol, p, ul, type Node } from './adf';
import { RESTART_COMMAND } from './paymentsRunbook';

// Five fictional, resolved payments incidents for the demo (D-011). Their documented recovery is
// what the payments runbook should keep saying; each also carries the noise real incidents have
// (impact notes, logs, timeline comments) so extraction is exercised honestly.

export interface DemoIncident {
  /** Stable slug, stored as the label `blackout-demo-<slug>` so setup never creates it twice. */
  readonly slug: string;
  readonly summary: string;
  readonly description: Node;
  readonly comments: readonly Node[];
}

export const DEMO_LABEL = 'blackout-demo';

export const DEMO_INCIDENTS: readonly DemoIncident[] = [
  {
    slug: 'queue-backlog',
    summary: 'Payment queue backlog blocked checkout for 40 minutes',
    description: doc(
      h(2, 'Impact'),
      p('Checkout requests timed out for about 18% of customers between 09:12 and 09:52 IST.'),
      codeBlock('ERROR payments-worker: queue depth 48211 exceeds limit 20000', 'text'),
      h(2, 'Resolution'),
      ol(
        li('Drain the payment queue so no new transactions are accepted.'),
        li('Restart the payments deployment:', codeBlock(RESTART_COMMAND, 'bash')),
      ),
    ),
    comments: [
      doc(p('09:20 Paged the payments on-call. Investigating the worker pool.')),
      doc(
        p(
          'Recovery: we drained the payment queue before the restart. Restarting first replayed stuck transactions and doubled the backlog.',
        ),
      ),
    ],
  },
  {
    slug: 'refund-approval',
    summary: 'Large refunds were issued without approval during recovery',
    description: doc(
      h(2, 'What happened'),
      p(
        'While the refund backlog was cleared manually, refunds above the approval limit were issued directly.',
      ),
      h(2, 'Mitigation'),
      ul(li('Refund approval is required for refunds of ₹10,000 or more.')),
    ),
    comments: [doc(p('Finance reviewed the affected refunds; all were legitimate.'))],
  },
  {
    slug: 'retry-storm',
    summary: 'Retry storm overloaded the payment gateway',
    description: doc(
      h(2, 'Summary'),
      p('Retries from the payments service multiplied traffic to the gateway by six during an outage.'),
      h(2, 'Steps taken'),
      ol(li('Set PAYMENT_RETRY_LIMIT=3 until the backlog clears.')),
    ),
    comments: [doc(p('Gateway error rate back under 0.5% at 11:40.'))],
  },
  {
    slug: 'primary-restart',
    summary: 'Restarting the primary database extended the payments outage',
    description: doc(
      h(2, 'Timeline'),
      p('14:05 On-call restarted the primary database, which extended the outage by 25 minutes.'),
      h(2, 'Resolution'),
      ol(li('Do not restart the primary database during recovery.')),
    ),
    comments: [doc(p('Fix: add the warning to the payments runbook and review it each quarter.'))],
  },
  {
    slug: 'replication-lag',
    summary: 'Replication lag stalled payment confirmations',
    description: doc(
      h(2, 'Impact'),
      p('Payment confirmations were delayed by up to four minutes.'),
      h(2, 'Recovery'),
      ol(
        li('If replication lag > 30 s:', ol(li('Promote the replica.'), li('Update the connection string.'))),
      ),
    ),
    comments: [doc(p('Steps taken: promoted the replica at 16:22; lag cleared within a minute.'))],
  },
];
