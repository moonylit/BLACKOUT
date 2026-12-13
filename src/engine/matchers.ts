import type {
  ActionMatch,
  CommandMatch,
  Comparator,
  Scope,
  ThresholdAssertion,
  Unit,
} from '../domain/schemas';
import type { Block } from './adf';
import { polarityAt, type Polarity } from './polarity';
import { comparatorAt, parseQuantities, type QuantityUnit } from './quantity';
import { clauseBounds, findPhrase, phraseStems, tokenize, type Span } from './text';

// Finds where an assertion's subject appears in the normalised blocks (ARCHITECTURE §6.2).
// Matchers only locate evidence and attach polarity; evaluate.ts turns evidence into outcomes.

export interface Hit {
  readonly block: Block;
  readonly start: number;
  readonly end: number;
  readonly polarity: Polarity;
}

export interface ConfigHit extends Hit {
  readonly value: string | null;
}

export interface ThresholdReading {
  readonly value: number;
  readonly comparator: Comparator | null;
}

export interface ThresholdHit extends Hit {
  readonly readings: readonly ThresholdReading[];
}

const hit = (block: Block, start: number, end: number): Hit => ({
  block,
  start,
  end,
  polarity: polarityAt(block, start, end),
});

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

const proseBlocks = (blocks: readonly Block[]): Block[] =>
  blocks.filter((b) => b.kind !== 'heading' && b.kind !== 'codeBlock');

// ---------- scope ----------

function sectionMatches(path: readonly string[], wanted: readonly string[][]): boolean {
  let i = 0;
  for (const entry of path) {
    const stems = wanted[i];
    if (stems && findPhrase(tokenize(entry), stems).length > 0) i += 1;
  }
  return i === wanted.length;
}

/** Blocks inside the scope, or null when the scope matches nothing (SCOPE_NOT_FOUND). */
export function inScope(blocks: readonly Block[], scope: Scope | undefined): readonly Block[] | null {
  if (!scope) return blocks;
  let result = blocks;
  if (scope.headings) {
    const wanted = scope.headings.map(phraseStems);
    result = result.filter((b) => sectionMatches(b.sectionPath, wanted));
  }
  if (scope.condition) {
    const stems = phraseStems(scope.condition);
    result = result.filter((b) =>
      [b.prose, ...b.leadIn, ...b.sectionPath].some((t) => findPhrase(tokenize(t), stems).length > 0),
    );
  }
  return result.length > 0 ? result : null;
}

// ---------- command ----------

const SEPARATOR = /&&|\|\||;|\|/g;
// "# " is a root prompt or a comment; polarity decides which by looking at the line.
const LEADING = /^\s*(?:(?:\$|#|>|PS [^>]*>)\s+)?(?:sudo\s+)?/;
const TRAILING_COMMENT = /\s+#.*$/;

const commandTokens = (command: string): string[] =>
  command.replace(LEADING, '').replace(TRAILING_COMMENT, '').trim().split(/\s+/).filter(Boolean);

function tokensMatch(found: readonly string[], wanted: readonly string[], allowExtraArgs: boolean): boolean {
  if (!allowExtraArgs) return found.length === wanted.length && found.every((t, i) => t === wanted[i]);
  if (found[0] !== wanted[0]) return false;
  let i = 1;
  for (const t of found.slice(1)) if (t === wanted[i]) i += 1;
  return i === wanted.length;
}

/** Splits [from, to) of `text` into chained commands, with offsets of each command's own text. */
function commandPieces(text: string, from: number, to: number): Span[] {
  const pieces: Span[] = [];
  let cursor = from;
  const push = (end: number): void => {
    const raw = text.slice(cursor, end);
    const lead = LEADING.exec(raw)?.[0].length ?? 0;
    const body = raw.slice(lead).replace(TRAILING_COMMENT, '').trimEnd();
    if (body.length > 0) pieces.push({ start: cursor + lead, end: cursor + lead + body.length });
  };
  for (const m of text.slice(from, to).matchAll(SEPARATOR)) {
    push(from + m.index);
    cursor = from + m.index + m[0].length;
  }
  push(to);
  return pieces;
}

function codeRegions(block: Block): Span[] {
  if (block.kind !== 'codeBlock') return [...block.codeSpans];
  const regions: Span[] = [];
  let start = 0;
  for (const line of block.text.split('\n')) {
    regions.push({ start, end: start + line.length });
    start += line.length + 1;
  }
  return regions;
}

export function findCommand(blocks: readonly Block[], match: CommandMatch): Hit[] {
  const wanted = commandTokens(match.command);
  if (wanted.length === 0) return [];
  const hits: Hit[] = [];
  for (const block of blocks) {
    if (block.kind === 'heading') continue;
    for (const region of codeRegions(block)) {
      for (const piece of commandPieces(block.text, region.start, region.end)) {
        const found = block.text.slice(piece.start, piece.end).split(/\s+/);
        if (tokensMatch(found, wanted, match.allowExtraArgs)) hits.push(hit(block, piece.start, piece.end));
      }
    }
  }
  if (!match.allowProse) return hits;
  const re = new RegExp(`(?<![\\w./-])${wanted.map(escapeRe).join('\\s+')}(?![\\w/-])`, 'g');
  for (const block of proseBlocks(blocks)) {
    for (const m of block.text.matchAll(re)) {
      const span = { start: m.index, end: m.index + m[0].length };
      if (!hits.some((x) => x.block === block && overlaps(x, span)))
        hits.push(hit(block, span.start, span.end));
    }
  }
  return hits.sort((a, b) => a.block.order - b.block.order || a.start - b.start);
}

// ---------- action ----------

export function findAction(blocks: readonly Block[], match: ActionMatch): Hit[] {
  const phrases = [match.phrase, ...match.aliases].map(phraseStems).filter((s) => s.length > 0);
  const hits: Hit[] = [];
  for (const block of proseBlocks(blocks)) {
    const tokens = tokenize(block.prose);
    const spans = phrases.flatMap((stems) => findPhrase(tokens, stems)).sort((a, b) => a.start - b.start);
    const kept: Span[] = [];
    for (const span of spans) if (!kept.some((k) => overlaps(k, span))) kept.push(span);
    for (const span of kept) hits.push(hit(block, span.start, span.end));
  }
  return hits;
}

// ---------- configKey ----------

const VALUE_AFTER = /^\s*(?:=|:|\s+to\s+|\s+is\s+)\s*["'`]?([^\s"'`,;]+)/i;

export function findConfig(blocks: readonly Block[], key: string): ConfigHit[] {
  const re = new RegExp(`(?<![A-Za-z0-9_.-])${escapeRe(key)}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_])`, 'g');
  const hits: ConfigHit[] = [];
  for (const block of blocks) {
    if (block.kind === 'heading') continue;
    for (const m of block.text.matchAll(re)) {
      const end = m.index + m[0].length;
      const raw = VALUE_AFTER.exec(block.text.slice(end))?.[1]?.replace(/[.)]+$/, '');
      hits.push({ ...hit(block, m.index, end), value: raw && raw.length > 0 ? raw : null });
    }
  }
  return hits;
}

/** Config values compare numerically when both are numbers, otherwise as case-insensitive text. */
export function sameConfigValue(a: string, b: string): boolean {
  const x = Number(a);
  const y = Number(b);
  if (a.trim() !== '' && b.trim() !== '' && Number.isFinite(x) && Number.isFinite(y)) return x === y;
  return a.toLowerCase() === b.toLowerCase();
}

// ---------- threshold ----------

const compatible = (found: QuantityUnit | null, wanted: Unit): boolean =>
  wanted === 'count' ? found === null : found === wanted;

/** The subject's clause, continued past a trailing colon ("Refund approval: ₹10,000"). */
function thresholdWindow(prose: string, span: Span): Span {
  const [start, end] = clauseBounds(prose, span.start, span.end);
  if (prose[end] !== ':') return { start, end };
  return { start, end: clauseBounds(prose, end + 1, end + 1)[1] };
}

export function findThreshold(blocks: readonly Block[], assertion: ThresholdAssertion): ThresholdHit[] {
  const stems = phraseStems(assertion.subject);
  const hits: ThresholdHit[] = [];
  for (const block of proseBlocks(blocks)) {
    const quantities = parseQuantities(block.prose);
    for (const span of findPhrase(tokenize(block.prose), stems)) {
      const window = thresholdWindow(block.prose, span);
      const readings = quantities
        .filter((q) => q.start >= window.start && q.end <= window.end && !overlaps(q, span))
        .filter((q) => compatible(q.unit, assertion.unit))
        .map((q) => ({ value: q.value, comparator: comparatorAt(block.prose, q) }));
      hits.push({ ...hit(block, span.start, span.end), readings });
    }
  }
  return hits;
}

// ---------- order ----------

const AFTER_CUE = /\b(?:after|once|following)\b/;
const BEFORE_LEAD = /\bbefore\s+(?:\S+\s+){0,2}$/;

/** Whether step `a` happens before step `b`, reading "after"/"once"/"before …," inside one block. */
export function happensBefore(a: Hit, b: Hit): boolean {
  if (a.block !== b.block) return a.block.order < b.block.order;
  const [first, second] = a.start <= b.start ? [a, b] : [b, a];
  const prose = a.block.prose;
  const [clauseStart] = clauseBounds(prose, first.start, first.end);
  const reversed =
    AFTER_CUE.test(prose.slice(first.end, second.start)) ||
    BEFORE_LEAD.test(prose.slice(clauseStart, first.start));
  return (first === a) !== reversed;
}
