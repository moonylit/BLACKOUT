import { createHash } from 'node:crypto';
import { collapseWhitespace, normalizeChars, type Span } from './text';

// ADF → ordered, normalised blocks (ARCHITECTURE §6.1). Never throws on malformed input.

export type BlockKind = 'paragraph' | 'listItem' | 'codeBlock' | 'panel' | 'tableCell' | 'heading';
export type DocWarning = 'UNEVALUATED_INCLUDED_CONTENT';

export interface Block {
  readonly blockId: string;
  readonly sectionPath: readonly string[];
  readonly kind: BlockKind;
  readonly panelType?: string;
  readonly language?: string;
  readonly listOrdinal?: readonly number[];
  readonly quoted: boolean;
  /** Lower-cased text that introduces this block: parent list items and a preceding "…:" paragraph. */
  readonly leadIn: readonly string[];
  /** Normalised text, case preserved. */
  readonly text: string;
  /** `text` lower-cased; offsets match `text`. */
  readonly prose: string;
  readonly codeSpans: readonly Span[];
  readonly order: number;
}

export interface NormalisedDoc {
  readonly blocks: readonly Block[];
  readonly warnings: readonly DocWarning[];
  readonly contentHash: string;
}

interface AdfNode {
  readonly type: string;
  readonly text?: string;
  readonly attrs?: Record<string, unknown>;
  readonly marks?: readonly unknown[];
  readonly content?: readonly unknown[];
}

interface Context {
  readonly kind: BlockKind;
  readonly panelType?: string;
  readonly quoted: boolean;
  readonly listOrdinal?: readonly number[];
  readonly leadIn: readonly string[];
}

interface Inline {
  readonly raw: string;
  readonly spans: readonly Span[];
}

const INCLUDE_KEYS: ReadonlySet<string> = new Set([
  'include',
  'excerpt-include',
  'include-page',
  'multiexcerpt-include',
  'multiexcerpt-include-macro',
]);
const SKIPPED: ReadonlySet<string> = new Set(['mediaSingle', 'mediaGroup', 'media', 'rule', 'embedCard']);

function asNode(value: unknown): AdfNode | null {
  if (typeof value !== 'object' || value === null) return null;
  const type = (value as { type?: unknown }).type;
  return typeof type === 'string' ? (value as AdfNode) : null;
}

const children = (node: AdfNode): AdfNode[] =>
  Array.isArray(node.content) ? node.content.map(asNode).filter((n): n is AdfNode => n !== null) : [];

const attr = (node: AdfNode, key: string): unknown => node.attrs?.[key];
const attrString = (node: AdfNode, key: string): string | undefined => {
  const v = attr(node, key);
  return typeof v === 'string' ? v : undefined;
};

const hasCodeMark = (node: AdfNode): boolean =>
  Array.isArray(node.marks) && node.marks.some((m) => asNode(m)?.type === 'code');

const isInclude = (node: AdfNode): boolean => INCLUDE_KEYS.has(attrString(node, 'extensionKey') ?? '');

const sha = (value: string): string => createHash('sha256').update(value).digest('hex');

export function normalise(adf: unknown): NormalisedDoc {
  const blocks: Block[] = [];
  const warnings = new Set<DocWarning>();
  const headings: { level: number; text: string }[] = [];
  const expands: string[] = [];
  const occurrences = new Map<string, number>();

  const sectionPath = (): string[] => [...headings.map((x) => x.text), ...expands];

  function inline(nodes: readonly AdfNode[]): Inline {
    let raw = '';
    const spans: Span[] = [];
    for (const n of nodes) {
      let piece = '';
      if (n.type === 'text') piece = normalizeChars(typeof n.text === 'string' ? n.text : '');
      else if (n.type === 'hardBreak') piece = '\n';
      else if (n.type === 'mention') piece = attrString(n, 'text') ?? '@user';
      else if (n.type === 'emoji') piece = attrString(n, 'text') ?? attrString(n, 'shortName') ?? '';
      else if (n.type === 'status') piece = attrString(n, 'text') ?? '';
      else if (n.type === 'inlineCard') piece = attrString(n, 'url') ?? '';
      else if (n.type === 'inlineExtension' && isInclude(n)) warnings.add('UNEVALUATED_INCLUDED_CONTENT');
      if (n.type === 'text' && hasCodeMark(n) && piece.length > 0) {
        spans.push({ start: raw.length, end: raw.length + piece.length });
      }
      raw += piece;
    }
    return { raw, spans };
  }

  function emit(
    kind: BlockKind,
    content: Inline,
    ctx: Context,
    extra: { language?: string } = {},
  ): string | null {
    const { text, map } = collapseWhitespace(content.raw);
    if (text.length === 0) return null;
    const path = sectionPath();
    const identity = `${path.join('\u001f')}\u001e${kind}\u001e${text}`;
    const occurrence = occurrences.get(identity) ?? 0;
    occurrences.set(identity, occurrence + 1);
    const codeSpans = content.spans
      .map((s) => ({ start: map[s.start] ?? text.length, end: (map[s.end - 1] ?? text.length - 1) + 1 }))
      .filter((s) => s.end > s.start);
    const prose = text.toLowerCase();
    blocks.push({
      blockId: sha(`${identity}\u001e${String(occurrence)}`).slice(0, 16),
      sectionPath: path,
      kind,
      ...(ctx.panelType ? { panelType: ctx.panelType } : {}),
      ...(extra.language ? { language: extra.language } : {}),
      ...(ctx.listOrdinal ? { listOrdinal: ctx.listOrdinal } : {}),
      quoted: ctx.quoted,
      leadIn: ctx.leadIn,
      text,
      prose,
      codeSpans,
      order: blocks.length,
    });
    return prose;
  }

  function walkChildren(nodes: readonly AdfNode[], ctx: Context): void {
    let pendingLeadIn: string | null = null;
    for (const node of nodes) {
      const leadIn = pendingLeadIn ? [...ctx.leadIn, pendingLeadIn] : ctx.leadIn;
      const produced = walk(node, { ...ctx, leadIn });
      pendingLeadIn = node.type === 'paragraph' && produced?.trimEnd().endsWith(':') ? produced : null;
    }
  }

  function walkList(node: AdfNode, ctx: Context, ordered: boolean): void {
    const start = typeof attr(node, 'order') === 'number' ? (attr(node, 'order') as number) : 1;
    children(node).forEach((item, index) => {
      const ordinal = ordered ? start + index : index + 1;
      walk(item, { ...ctx, listOrdinal: [...(ctx.listOrdinal ?? []), ordinal] });
    });
  }

  function walkListItem(node: AdfNode, ctx: Context): string | null {
    const kids = children(node);
    const inlineKids = kids
      .filter((k) => k.type === 'paragraph')
      .flatMap((k) => [...children(k), { type: 'hardBreak' }]);
    const directInline = kids.filter((k) => k.type !== 'paragraph' && !isBlockNode(k));
    const produced = emit('listItem', inline([...directInline, ...inlineKids]), ctx);
    const nested = kids.filter((k) => k.type !== 'paragraph' && isBlockNode(k));
    walkChildren(nested, { ...ctx, leadIn: produced ? [...ctx.leadIn, produced] : ctx.leadIn });
    return produced;
  }

  function walk(node: AdfNode, ctx: Context): string | null {
    switch (node.type) {
      case 'paragraph':
        return emit(ctx.kind, inline(children(node)), ctx);
      case 'heading': {
        const level = typeof attr(node, 'level') === 'number' ? (attr(node, 'level') as number) : 1;
        while ((headings.at(-1)?.level ?? 0) >= level) headings.pop();
        const produced = emit('heading', inline(children(node)), {
          kind: 'heading',
          quoted: ctx.quoted,
          leadIn: [],
        });
        const last = blocks.at(-1);
        if (produced && last) headings.push({ level, text: last.text });
        return null;
      }
      case 'bulletList':
      case 'taskList':
      case 'decisionList':
        walkList(node, ctx, false);
        return null;
      case 'orderedList':
        walkList(node, ctx, true);
        return null;
      case 'listItem':
      case 'taskItem':
      case 'decisionItem':
        return walkListItem(node, { ...ctx, kind: ctx.kind === 'paragraph' ? 'listItem' : ctx.kind });
      case 'codeBlock': {
        const raw = normalizeChars(
          children(node)
            .map((t) => (typeof t.text === 'string' ? t.text : ''))
            .join(''),
        );
        const language = attrString(node, 'language');
        emit('codeBlock', { raw, spans: [{ start: 0, end: raw.length }] }, ctx, language ? { language } : {});
        return null;
      }
      case 'panel': {
        const panelType = attrString(node, 'panelType') ?? 'info';
        walkChildren(children(node), { ...ctx, kind: 'panel', panelType });
        return null;
      }
      case 'blockquote':
        walkChildren(children(node), { ...ctx, quoted: true });
        return null;
      case 'tableCell':
      case 'tableHeader':
        walkChildren(children(node), { ...ctx, kind: 'tableCell' });
        return null;
      case 'expand':
      case 'nestedExpand': {
        const title = collapseWhitespace(normalizeChars(attrString(node, 'title') ?? '')).text;
        if (title) expands.push(title);
        walkChildren(children(node), ctx);
        if (title) expands.pop();
        return null;
      }
      case 'extension':
      case 'inlineExtension':
      case 'bodiedExtension':
        if (isInclude(node)) {
          warnings.add('UNEVALUATED_INCLUDED_CONTENT');
          return null;
        }
        walkChildren(children(node), ctx);
        return null;
      default:
        if (!SKIPPED.has(node.type)) walkChildren(children(node), ctx);
        return null;
    }
  }

  const root = asNode(adf);
  if (root) walkChildren(children(root), { kind: 'paragraph', quoted: false, leadIn: [] });

  const warningList = [...warnings].sort();
  return {
    blocks,
    warnings: warningList,
    contentHash: sha(`${blocks.map((b) => b.blockId).join(',')}|${warningList.join(',')}`),
  };
}

const BLOCK_TYPES: ReadonlySet<string> = new Set([
  'paragraph',
  'heading',
  'bulletList',
  'orderedList',
  'taskList',
  'decisionList',
  'codeBlock',
  'panel',
  'blockquote',
  'table',
  'expand',
  'nestedExpand',
  'bodiedExtension',
  'extension',
  'mediaSingle',
  'mediaGroup',
  'rule',
  'layoutSection',
]);

const isBlockNode = (node: AdfNode): boolean => BLOCK_TYPES.has(node.type);
