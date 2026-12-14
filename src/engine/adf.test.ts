import { describe, expect, test } from 'vitest';
import {
  code,
  codeBlock,
  doc,
  expand,
  h,
  include,
  li,
  ol,
  p,
  panel,
  quote,
  status,
  strike,
  text,
  table,
  ul,
} from '../../test/fixtures/adf';
import { normalise } from './adf';

describe('normalise', () => {
  test('tracks section paths from headings', () => {
    const { blocks } = normalise(
      doc(h(1, 'Payments'), p('intro'), h(2, 'Recovery'), p('drain'), h(2, 'Rollback'), p('undo')),
    );
    expect(blocks.map((b) => [b.kind, b.sectionPath.join('/'), b.text])).toEqual([
      ['heading', '', 'Payments'],
      ['paragraph', 'Payments', 'intro'],
      ['heading', 'Payments', 'Recovery'],
      ['paragraph', 'Payments/Recovery', 'drain'],
      ['heading', 'Payments', 'Rollback'],
      ['paragraph', 'Payments/Rollback', 'undo'],
    ]);
  });

  test('keeps nested list ordinals and lead-in text', () => {
    const { blocks } = normalise(
      doc(ol(li('Stop traffic'), li('If lag > 30 s:', ol(li('Promote the replica'), li('Repoint DNS'))))),
    );
    expect(blocks.map((b) => [b.text, b.listOrdinal])).toEqual([
      ['Stop traffic', [1]],
      ['If lag > 30 s:', [2]],
      ['Promote the replica', [2, 1]],
      ['Repoint DNS', [2, 2]],
    ]);
    expect(blocks[2]?.leadIn).toEqual(['if lag > 30 s:']);
    expect(blocks.map((b) => b.order)).toEqual([0, 1, 2, 3]);
  });

  test('records inline code spans with offsets in normalised text', () => {
    const [block] = normalise(doc(p('Run  ', code('kubectl  get pods'), ' now'))).blocks;
    expect(block?.text).toBe('Run kubectl get pods now');
    const span = block?.codeSpans[0];
    expect(block?.text.slice(span?.start, span?.end)).toBe('kubectl get pods');
  });

  test('handles code blocks, panels, quotes, tables, expands and status macros', () => {
    const { blocks } = normalise(
      doc(
        codeBlock('kubectl rollout restart deploy/payments\n# done', 'bash'),
        panel('warning', p('Never restart the primary')),
        quote(p('We restarted it last time')),
        table(['Step', 'Command'], ['1', 'drain']),
        expand('Rollback steps', p('undo the deploy')),
        p('State: ', status('DEGRADED')),
      ),
    );
    expect(blocks.map((b) => b.kind)).toEqual([
      'codeBlock',
      'panel',
      'paragraph',
      'tableCell',
      'tableCell',
      'tableCell',
      'tableCell',
      'paragraph',
      'paragraph',
    ]);
    expect(blocks[0]).toMatchObject({
      language: 'bash',
      text: 'kubectl rollout restart deploy/payments\n# done',
    });
    expect(blocks[1]).toMatchObject({ panelType: 'warning' });
    expect(blocks[2]?.quoted).toBe(true);
    expect(blocks[7]?.sectionPath).toEqual(['Rollback steps']);
    expect(blocks[8]?.text).toBe('State: DEGRADED');
  });

  test('gives identical blocks distinct ids and keeps ids stable across versions', () => {
    const v1 = normalise(doc(h(2, 'Recovery'), p('drain the queue'), p('wait'), p('drain the queue')));
    const v2 = normalise(
      doc(p('new intro'), h(2, 'Recovery'), p('drain the queue'), p('wait'), p('drain the queue')),
    );
    const ids = (blocks: typeof v1.blocks) =>
      blocks.filter((b) => b.text === 'drain the queue').map((b) => b.blockId);
    expect(new Set(ids(v1.blocks)).size).toBe(2);
    expect(ids(v2.blocks)).toEqual(ids(v1.blocks));
  });

  test('reports include macros instead of silently ignoring them', () => {
    expect(normalise(doc(p('see below'), include())).warnings).toEqual(['UNEVALUATED_INCLUDED_CONTENT']);
    expect(normalise(doc(p('plain'))).warnings).toEqual([]);
  });

  test('records where unevaluated content sits', () => {
    const result = normalise(doc(h(2, 'Recovery'), include(), h(2, 'Appendix'), p('notes')));
    expect(result.unevaluated).toEqual([
      { sectionPath: ['Recovery'], reason: 'UNEVALUATED_INCLUDED_CONTENT' },
    ]);
  });

  test('drops struck-through text', () => {
    const [block] = normalise(doc(p(text('Do '), strike('not '), text('drain the queue.')))).blocks;
    expect(block?.text).toBe('Do drain the queue.');
  });

  test('treats malformed heading levels as valid levels', () => {
    for (const level of [0, -3, Number.NEGATIVE_INFINITY, Number.NaN, 99, 'x']) {
      const heading = { ...h(1, 'Procedure'), attrs: { level } };
      const result = normalise(doc(heading, p('step')));
      expect(result.blocks.at(-1)?.sectionPath).toEqual(['Procedure']);
    }
  });

  test('keeps list-item text that follows a nested list after it', () => {
    const result = normalise(doc(ol(li(p('Prepare:'), ol(li('drain')), p('restart')))));
    expect(result.blocks.map((b) => b.text)).toEqual(['Prepare:', 'drain', 'restart']);
  });

  test('stops at the nesting limit and reports the content as truncated', () => {
    let node = p('deep');
    for (let i = 0; i < 200; i += 1) node = quote(node);
    const result = normalise(doc(node));
    expect(result.blocks).toEqual([]);
    expect(result.warnings).toEqual(['CONTENT_TRUNCATED']);
  });

  test('truncates oversized blocks', () => {
    const result = normalise(doc(p('x'.repeat(50_000))));
    expect(result.blocks[0]?.text).toHaveLength(20_000);
    expect(result.warnings).toEqual(['CONTENT_TRUNCATED']);
  });

  test('returns no blocks for empty or malformed input', () => {
    for (const input of [undefined, null, 'text', { type: 'doc' }, { type: 'doc', content: 'x' }, doc()]) {
      expect(normalise(input).blocks).toEqual([]);
    }
  });

  test('produces the same content hash for the same document', () => {
    const make = () => doc(h(1, 'A'), ul(li('one'), li('two')));
    expect(normalise(make()).contentHash).toBe(normalise(make()).contentHash);
    expect(normalise(make()).contentHash).not.toBe(normalise(doc(h(1, 'A'))).contentHash);
  });
});
