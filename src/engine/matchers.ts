import type { ActionMatch, CommandMatch, Scope, ThresholdAssertion, Unit } from '../domain/schemas';
import type { Block } from './adf';
import { polarityAt, type Polarity, type PolarityOptions } from './polarity';
import { comparatorAt, parseQuantities, type QuantityUnit, type StatedComparator } from './quantity';
import { clauseBounds, findPhrase, phraseStems, tokenize, type Span, type Token } from './text';

// Finds where an assertion's subject appears in the normalised blocks (ARCHITECTURE §6.2).
// Matchers only locate evidence and attach polarity; evaluate.ts turns evidence into outcomes.

export interface Hit {
  readonly block: Block;
  readonly start: number;
  readonly end: number;
  readonly polarity: Polarity;
  /** The wording differs from the assertion (an extra word, argument or object): never a PASS. */
  readonly approximate: boolean;
}

export interface ConfigHit extends Hit {
  readonly value: string | null;
}

export interface ThresholdReading {
  readonly value: number;
  readonly comparator: StatedComparator | null;
}

export interface ThresholdHit extends Hit {
  readonly readings: readonly ThresholdReading[];
}

const hit = (
  block: Block,
  start: number,
  end: number,
  options: PolarityOptions = {},
  approximate = false,
): Hit => ({
  block,
  start,
  end,
  polarity: polarityAt(block, start, end, options),
  approximate,
});

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;

const proseBlocks = (blocks: readonly Block[]): Block[] =>
  blocks.filter((b) => b.kind !== 'heading' && b.kind !== 'codeBlock');

// ---------- scope ----------

/** Leading numbering of a heading: "2.", "1.3", "iv)", "Step 3:". */
const NUMBERING =
  /^\s*(?:(?:step|section|part|phase|appendix)\s+(?:\d+|[ivx]+|[a-z])[.):]?|\d+(?:\.\d+)*[.):]?|(?:[ivx]+|[a-z])[.)])\s+/i;

const headingStems = (heading: string): string[] => phraseStems(heading.replace(NUMBERING, ''));

const sameStems = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((s, i) => s === b[i]);

/** Whether the section path contains the wanted headings, in order, each matched exactly. */
export function sectionMatches(path: readonly string[], headings: readonly string[]): boolean {
  const wanted = headings.map(headingStems);
  let i = 0;
  for (const entry of path) {
    const stems = wanted[i];
    if (stems && sameStems(headingStems(entry), stems)) i += 1;
  }
  return i === wanted.length;
}

/**
 * Blocks inside the scope's headings, or null when they match nothing (SCOPE_NOT_FOUND).
 * A condition scope is applied to each piece of evidence by the evaluator, not here.
 */
export function inScope(blocks: readonly Block[], scope: Scope | undefined): readonly Block[] | null {
  const headings = scope?.headings;
  if (!headings) return blocks;
  const result = blocks.filter((b) => sectionMatches(b.sectionPath, headings));
  return result.length > 0 ? result : null;
}

// ---------- command ----------

// "# " is a root prompt or a comment; polarity decides which by looking at the line.
const LEADING = /^\s*(?:(?:\$|#|>|PS [^>]*>)\s+)?(?:sudo\s+)?/;

/** Offset where an unquoted "#" comment starts, or -1. */
function commentAt(text: string): number {
  let quote: string | null = null;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '#' && i > 0 && /\s/.test(text[i - 1] ?? '')) return i;
  }
  return -1;
}

const withoutComment = (text: string): string => {
  const at = commentAt(text);
  return at < 0 ? text : text.slice(0, at);
};

/** Whitespace-separated words, keeping quoted strings whole. */
const shellWords = (text: string): string[] =>
  text.match(/(?:"[^"]*"|'[^']*'|`[^`]*`|[^\s"'`])+|["'`]/g) ?? [];

const commandTokens = (command: string): string[] =>
  shellWords(withoutComment(command.replace(LEADING, '')).trim());

type TokenMatch = 'EXACT' | 'APPROXIMATE' | null;

/**
 * Exact: the same words, or with extra arguments allowed only flags ("-n", "--timeout=60s") and the
 * values that follow them inserted. Approximate: the same command with other extra words.
 */
function tokensMatch(
  found: readonly string[],
  wanted: readonly string[],
  allowExtraArgs: boolean,
): TokenMatch {
  if (found[0] !== wanted[0]) return null;
  let i = 1;
  let afterFlag = false;
  let extraFlags = false;
  let extraWords = false;
  for (const t of found.slice(1)) {
    if (i < wanted.length && t === wanted[i]) {
      i += 1;
      afterFlag = false;
    } else if (t.startsWith('-')) {
      extraFlags = true;
      afterFlag = !t.includes('=');
    } else {
      if (afterFlag) extraFlags = true;
      else extraWords = true;
      afterFlag = false;
    }
  }
  if (i < wanted.length) return null;
  if (extraWords || (extraFlags && !allowExtraArgs)) return 'APPROXIMATE';
  return 'EXACT';
}

/** Splits [from, to) of `text` into chained commands, ignoring separators inside quotes. */
function commandPieces(text: string, from: number, to: number): Span[] {
  const pieces: Span[] = [];
  let cursor = from;
  const push = (end: number): void => {
    const raw = text.slice(cursor, end);
    const lead = LEADING.exec(raw)?.[0].length ?? 0;
    const body = withoutComment(raw.slice(lead)).trimEnd();
    if (body.length > 0) pieces.push({ start: cursor + lead, end: cursor + lead + body.length });
  };
  let quote: string | null = null;
  for (let i = from; i < to; i += 1) {
    const c = text[i] ?? '';
    if (quote) {
      if (c === quote) quote = null;
      continue;
    }
    if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '#' && i > from && /\s/.test(text[i - 1] ?? '')) break;
    else if (c === ';' || c === '|' || (c === '&' && text[i + 1] === '&')) {
      push(i);
      const width = (c === '|' && text[i + 1] === '|') || c === '&' ? 2 : 1;
      cursor = i + width;
      i += width - 1;
    }
  }
  push(to);
  return pieces;
}

/** Text quoted as something a program prints ("The script prints \"…\""): not an instruction. */
const OUTPUT_QUOTE =
  /\b(?:prints?|printed|echo(?:es|ed)?|outputs?|says|said|shows?|showed|displays?|displayed|returns?|returned|logs?|logged|reports?|reported|writes?|wrote|emits?|emitted)\s*:?\s*["']$/;
/** The token after a prose match that would make it a different command. */
const NEXT_WORD = /^\s+(\S+)/;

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

const STEP: PolarityOptions = { step: true };

function proseCommandHit(block: Block, span: Span, match: CommandMatch): Hit {
  if (OUTPUT_QUOTE.test(block.prose.slice(Math.max(0, span.start - 30), span.start))) {
    return { block, start: span.start, end: span.end, polarity: 'NON_INSTRUCTIONAL', approximate: false };
  }
  const next = NEXT_WORD.exec(block.text.slice(span.end))?.[1] ?? '';
  const extra = next.startsWith('-') && !match.allowExtraArgs;
  return hit(block, span.start, span.end, STEP, extra);
}

export function findCommand(blocks: readonly Block[], match: CommandMatch): Hit[] {
  const wanted = commandTokens(match.command);
  if (wanted.length === 0) return [];
  const hits: Hit[] = [];
  for (const block of blocks) {
    if (block.kind === 'heading') continue;
    for (const region of codeRegions(block)) {
      for (const piece of commandPieces(block.text, region.start, region.end)) {
        const found = tokensMatch(
          shellWords(block.text.slice(piece.start, piece.end)),
          wanted,
          match.allowExtraArgs,
        );
        if (found) hits.push(hit(block, piece.start, piece.end, STEP, found === 'APPROXIMATE'));
      }
    }
  }
  if (!match.allowProse) return hits;
  const re = new RegExp(`(?<![\\w./-])${wanted.map(escapeRe).join('\\s+')}(?![\\w/-])`, 'g');
  for (const block of proseBlocks(blocks)) {
    for (const m of block.text.matchAll(re)) {
      const span = { start: m.index, end: m.index + m[0].length };
      if (!hits.some((x) => x.block === block && overlaps(x, span)))
        hits.push(proseCommandHit(block, span, match));
    }
  }
  return hits.sort((a, b) => a.block.order - b.block.order || a.start - b.start);
}

// ---------- action ----------

/** Words that may directly follow an action without changing what it acts on. */
const FOLLOWERS: ReadonlySet<string> = new Set(
  (
    'before after so until unless if when once while then or but as with without using by again ' +
    'immediately now first last only too also manually gracefully safely carefully completely ' +
    'fully today tonight here there afterwards later instead quickly slowly during through across within ' +
    'over under around since because whenever per is are was were be been has have had must should will ' +
    'would can could may might does do did need needs'
  ).split(' '),
);

interface Phrase {
  readonly stems: readonly string[];
  readonly head: string;
}

function phraseOf(text: string): Phrase | null {
  const content = tokenize(text).filter((t) => !t.stop);
  const first = content[0];
  return first ? { stems: content.map((t) => t.stem), head: first.value } : null;
}

/** An extra content word inside the phrase or right after it: the wording names something else. */
function isApproximate(prose: string, tokens: readonly Token[], span: Span, words: number): boolean {
  const inside = tokens.filter((t) => !t.stop && t.start >= span.start && t.end <= span.end).length;
  if (inside > words) return true;
  const next = tokens.find((t) => t.start >= span.end);
  if (!next || next.stop || FOLLOWERS.has(next.value) || next.value.endsWith('ly')) return false;
  // Only a word separated by nothing but spaces counts ("the payment queue replica").
  return /^[ \t]+$/.test(prose.slice(span.end, next.start));
}

export function findAction(blocks: readonly Block[], match: ActionMatch): Hit[] {
  const phrases = [match.phrase, ...match.aliases].map(phraseOf).filter((p): p is Phrase => p !== null);
  const hits: Hit[] = [];
  for (const block of proseBlocks(blocks)) {
    const tokens = tokenize(block.prose);
    const spans = phrases
      .flatMap((phrase) => findPhrase(tokens, phrase.stems).map((span) => ({ span, phrase })))
      .sort((a, b) => a.span.start - b.span.start);
    const kept: { span: Span; phrase: Phrase }[] = [];
    for (const s of spans) if (!kept.some((k) => overlaps(k.span, s.span))) kept.push(s);
    for (const { span, phrase } of kept) {
      const approximate = isApproximate(block.prose, tokens, span, phrase.stems.length);
      hits.push(hit(block, span.start, span.end, { step: true, head: phrase.head }, approximate));
    }
  }
  return hits;
}

// ---------- configKey ----------

// A quoted value is read whole ("slow drain"); an unquoted one up to the next space or separator.
const VALUE_AFTER = /^\s*(?:=|:|\s+to\s+|\s+is\s+)\s*(?:"([^"]*)"|'([^']*)'|`([^`]*)`|([^\s"'`,;]+))/i;

export function findConfig(blocks: readonly Block[], key: string): ConfigHit[] {
  const re = new RegExp(`(?<![A-Za-z0-9_.-])${escapeRe(key)}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_])`, 'g');
  const hits: ConfigHit[] = [];
  for (const block of blocks) {
    if (block.kind === 'heading') continue;
    for (const m of block.text.matchAll(re)) {
      const end = m.index + m[0].length;
      const v = VALUE_AFTER.exec(block.text.slice(end));
      const quoted = v?.[1] ?? v?.[2] ?? v?.[3];
      const raw = quoted?.trim() ?? v?.[4]?.replace(/[.)]+$/, '');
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
