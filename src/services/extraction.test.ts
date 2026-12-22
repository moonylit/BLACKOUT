import { describe, expect, it } from 'vitest';
import { code, codeBlock, doc, h, li, p, ul } from '../domain/adfNodes';
import { DEMO_INCIDENTS } from '../demo/incidents';
import { RESTART_COMMAND } from '../demo/paymentsRunbook';
import {
  actionOf,
  extractCandidates,
  MAX_CANDIDATES,
  MAX_EXCERPT_CHARS,
  type IncidentText,
} from './extraction';

const incident = (slug: string): IncidentText => {
  const found = DEMO_INCIDENTS.find((i) => i.slug === slug);
  if (!found) throw new Error(slug);
  return {
    description: found.description,
    comments: found.comments.map((body, i) => ({ id: String(100 + i), body })),
  };
};

/** The proposed checks, in a compact form that is easy to compare. */
const proposals = (text: IncidentText): string[] =>
  extractCandidates(text).map(({ proposal: a }) => {
    if (a.kind === 'command') return `command: ${a.command}`;
    if (a.kind === 'action') return `action: ${a.phrase}`;
    if (a.kind === 'absent') return `absent: ${a.match.kind === 'action' ? a.match.phrase : a.match.command}`;
    return a.kind;
  });

describe('recovery step extraction (A2)', () => {
  it('finds the documented recovery of each demo incident and skips impact notes and logs', () => {
    expect(proposals(incident('queue-backlog'))).toEqual([
      'action: Drain the payment queue',
      `command: ${RESTART_COMMAND}`,
      'action: we drained the payment queue before the restart',
    ]);
    expect(proposals(incident('refund-approval'))).toEqual([
      'action: Refund approval is required for refunds of ₹10,000 or more',
    ]);
    expect(proposals(incident('retry-storm'))).toEqual(['action: Set PAYMENT_RETRY_LIMIT=3']);
    expect(proposals(incident('primary-restart'))).toEqual([
      'absent: restart the primary database during recovery',
      'action: add the warning to the payments runbook and review it each quarter',
    ]);
    expect(proposals(incident('replication-lag'))).toEqual([
      'action: Promote the replica',
      'action: Update the connection string',
      'action: promoted the replica at 16:22',
    ]);
  });

  it('reads a fix written as a labelled comment with an inline command (no headings)', () => {
    const text: IncidentText = {
      description: doc(p('Checkout returned 502 from the edge for twelve minutes.')),
      comments: [{ id: '7', body: doc(p('Fix: ', code('systemctl restart nginx'), ' on both edge nodes.')) }],
    };
    expect(proposals(text)).toEqual(['command: systemctl restart nginx']);
    expect(extractCandidates(text)[0]).toMatchObject({ field: 'comment', commentId: '7' });
  });

  it('reads steps introduced by a "Recovery steps:" lead-in instead of a heading', () => {
    const text: IncidentText = {
      description: doc(
        p('Card authorisations failed after a certificate expired.'),
        p('Recovery steps:'),
        ul(li('Rotate the gateway certificate.'), li('Never disable TLS verification.')),
      ),
      comments: [],
    };
    expect(proposals(text)).toEqual([
      'action: Rotate the gateway certificate',
      'absent: disable TLS verification',
    ]);
  });

  it('takes console snippets anywhere but leaves logs outside recovery sections alone', () => {
    const text: IncidentText = {
      description: doc(
        h(3, 'Impact'),
        codeBlock('panic: runtime error: invalid memory address'),
        codeBlock('$ helm rollback payments 41', 'console'),
        h(3, 'What we did'),
        codeBlock('# clear the stale lock\nredis-cli DEL payments:lock'),
      ),
      comments: [],
    };
    expect(proposals(text)).toEqual([
      'command: helm rollback payments 41',
      'command: redis-cli DEL payments:lock',
    ]);
  });

  it('gives each candidate a stable content-derived id and a bounded excerpt', () => {
    const long = `Drain the payment queue ${'and wait for confirmations '.repeat(40)}`;
    const text: IncidentText = { description: doc(h(2, 'Resolution'), p(long)), comments: [] };
    const [first] = extractCandidates(text);
    expect(first?.id).toMatch(/^c[0-9a-f]{12}$/);
    expect(first?.excerpt.length).toBeLessThanOrEqual(MAX_EXCERPT_CHARS);
    expect(extractCandidates(text)[0]?.id).toBe(first?.id);
  });

  it('removes duplicate proposals and caps the number of candidates', () => {
    const steps = Array.from({ length: 40 }, (_, i) => li(`Restart worker number ${String(i)}.`));
    const text: IncidentText = {
      description: doc(h(2, 'Resolution'), ul(...steps, li('Restart worker number 1.'))),
      comments: [],
    };
    expect(extractCandidates(text)).toHaveLength(MAX_CANDIDATES);
  });

  it('proposes the instruction without its explanation, but keeps conditions', () => {
    expect(actionOf('Drain the payment queue so no new transactions are accepted')).toBe(
      'Drain the payment queue',
    );
    expect(actionOf('Restart the workers, because the cache is stale')).toBe('Restart the workers');
    expect(actionOf('Page the on-call; they own the rollback')).toBe('Page the on-call');
    expect(actionOf('Promote the replica if replication lag exceeds 30 seconds')).toBe(
      'Promote the replica if replication lag exceeds 30 seconds',
    );
    expect(actionOf('Drain the payment queue before the restart')).toBe(
      'Drain the payment queue before the restart',
    );
    // A cut that would leave one word keeps the whole step.
    expect(actionOf('Wait until the backlog clears')).toBe('Wait until the backlog clears');
  });

  it('returns nothing for malformed or empty documents', () => {
    expect(extractCandidates({ description: null, comments: [{ id: '1', body: 'not adf' }] })).toEqual([]);
  });
});
