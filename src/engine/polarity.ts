import { isLeadIn, type Block } from './adf';
import { conditionSpans } from './condition';
import { clauseBounds, type Span } from './text';

// Decides whether a match is an instruction, a prohibition, a hedge or not an instruction at all
// (ARCHITECTURE §6.3). Rules are lexical and deterministic; anything uncertain leans to REVIEW, not PASS.

export type Polarity = 'AFFIRMATIVE' | 'PROHIBITED' | 'HEDGED' | 'NON_INSTRUCTIONAL';
type ClausePolarity = Exclude<Polarity, 'NON_INSTRUCTIONAL'>;

export interface PolarityOptions {
  /**
   * The match is a step someone would carry out (an action or a command), so it is not an
   * instruction when it is only the premise of a condition or a past-tense report.
   */
  readonly step?: boolean;
  /** Base form of the phrase's first word, when the match is an action ("drain"). */
  readonly head?: string;
}

const NON_INSTRUCTIONAL_HEADING =
  /\b(?:what not to do|don'?ts|anti-?patterns?|mistakes|pitfalls|deprecated|obsolete|removed|old procedure|legacy procedure|history|timeline|(?:sample|example) (?:logs?|output))\b/;
const LOG_LANGUAGES: ReadonlySet<string> = new Set(['log', 'logs', 'output']);
const TIMESTAMP_LINE = /^\[?(?:\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}:\d{2})/;
const EXAMPLE_LEAD_IN =
  /\b(?:example|sample|expected) (?:output|logs?|response)\b|\byou (?:will|should) see\b|\boutput (?:looks|will look) like\b/;
const WARNING_PANELS: ReadonlySet<string> = new Set(['warning', 'error']);

const NEGATION =
  /\b(?:under no circumstances|in no case|no need to|no longer|refrain from|must not|mustn't|should not|shouldn't|shall not|do not|don't|does not|doesn't|cannot|can't|can not|will not|won't|never|not|avoid(?:ing)?|prohibited|forbidden)\b/g;
const SKIP_VERB =
  /\b(?:skip(?:s|ping|ped)?|omit(?:s|ting|ted)?|bypass(?:es|ing|ed)?|forget(?:s|ting)?|forgot|neglect(?:s|ing|ed)?)\b/g;
/** Words that may sit in a comma segment carried into the next one ("never, under any circumstances, …"). */
const CARRY_FILLER =
  /\b(?:under|any|no|circumstances?|case|in|at|time|ever|again|absolutely|whatsoever|please)\b/g;
const CONDITIONAL_START = /^\s*(?:if|when|unless|once|after|before|while)\b/;
const INSTEAD_OF = /\b(?:instead of|rather than)\s+(?:[\p{L}']+\s+){0,2}$/u;
const SUFFIX_PROHIBITION =
  /\b(?:is|are|be) (?:not (?:allowed|permitted|recommended|advised|safe)|no longer (?:required|needed|necessary|allowed|permitted|recommended|used|supported)|prohibited|forbidden|discouraged|unsafe)\b/;
const HEDGE_PHRASE =
  /\b(?:optionally|(?<!\bnot )optional|if (?:needed|necessary|required|desired|applicable|appropriate|possible|feasible|practical|time permits)|(?:where|when|whenever) (?:possible|feasible|practical)|ideally|preferably|if you (?:want|like|wish|prefer|choose)|as (?:needed|required|necessary)|when (?:needed|necessary)|at your discretion|up to you|feel free to|consider(?:ing)?|you might want to|not (?:strictly )?(?:required|needed|necessary))\b/;
const MODAL_HEDGE = /\b(?:may|might|could|can(?!'t))\b/;
const WORD = /[\p{L}\p{N}']+/gu;

// Withdrawn instructions: "ignore the old instruction to …", "… (removed)", "Removed: …".
const REMOVAL_PREFIX =
  /\b(?:ignore|disregard|stop|cease|discontinue)\s+(?:(?:the|any|all|old|previous|former|earlier|outdated)\s+)*(?:(?:instructions?|steps?|advice|guidance|procedure)\s*(?:(?:to|about)\s+|[:"'‘“]\s*))?["'‘“]?\s*$/;
const REMOVAL_SUFFIX =
  /^\s*(?:\((?:removed|deprecated|obsolete|withdrawn|no longer (?:used|needed|required))\)|(?:has|have) been (?:removed|deleted|dropped|retired|deprecated|withdrawn)\b|(?:is|are|was|were) (?:now )?(?:removed|deprecated|obsolete|retired|withdrawn)\b)/;
const PROHIBITION_LABEL =
  /\b(?:do not|don't|never|must not|mustn't|should not|shouldn't|shall not|avoid|prohibited|forbidden|not allowed)\s*:\s*$/;
const REMOVAL_LABEL =
  /\b(?:removed|deprecated|obsolete|retired|withdrawn|old)(?:\s+(?:steps?|instructions?|procedure))?\s*:\s*$/;

// History: what was done once, not what to do.
const HISTORY =
  /\b(?:previously|formerly|historically|in the past|last (?:year|month|week|time|quarter|night)|used to|yesterday|\d+ (?:days?|weeks?|months?|years?) ago|back in (?:19|20)\d\d|at the time)\b/;
const PERFECT_AUXILIARY = /\b(?:have|has)\s+$/;

// An imperative in a warning panel: the step starts its clause, possibly after a few softeners.
const IMPERATIVE_PREFIX =
  /^\s*(?:(?:please|always|first|then|now|also|immediately|(?:you|we) (?:must|should|need to|have to)|make sure (?:to|you)|be sure to)\s+)*$/;

const PROMPT_LINE = /^\s*(?:\$|ps [^>]*>)\s/;

const count = (text: string, re: RegExp): number => (text.match(re) ?? []).length;

interface Cue {
  readonly start: number;
  readonly end: number;
  readonly word: string;
  readonly negation: boolean;
}

function cues(text: string): Cue[] {
  const found = [
    ...Array.from(text.matchAll(NEGATION), (m) => ({ m, negation: true })),
    ...Array.from(text.matchAll(SKIP_VERB), (m) => ({ m, negation: false })),
  ];
  return found
    .map(({ m, negation }) => ({ start: m.index, end: m.index + m[0].length, word: m[0], negation }))
    .sort((a, b) => a.start - b.start);
}

/** Repeating a negation for emphasis ("never, never", "do not, never,") does not cancel it. */
function isEmphasis(previous: Cue, cue: Cue, text: string): boolean {
  if (!previous.negation || !cue.negation) return false;
  const gap = text.slice(previous.end, cue.start);
  const rest = gap.replace(CARRY_FILLER, ' ');
  return count(rest, WORD) === 0 && (gap.includes(',') || previous.word === cue.word);
}

function negationCount(text: string): number {
  let n = 0;
  let previous: Cue | null = null;
  for (const cue of cues(text)) {
    if (!previous || !isEmphasis(previous, cue, text)) n += 1;
    previous = cue;
  }
  return n;
}

/** An odd number of negations (with skip-verbs flipping) prohibits; an even, non-zero number affirms. */
function negationParity(text: string): ClausePolarity | null {
  const removal = REMOVAL_PREFIX.exec(text);
  const n = negationCount(removal ? text.slice(0, removal.index) : text) + (removal ? 1 : 0);
  if (n === 0) return null;
  return n % 2 === 1 ? 'PROHIBITED' : 'AFFIRMATIVE';
}

function isCarried(segment: string): boolean {
  if (CONDITIONAL_START.test(segment)) return false;
  return count(segment.replace(NEGATION, ' ').replace(CARRY_FILLER, ' '), WORD) === 0;
}

/** Start of the text that governs a match at `start`: its comma segment plus carried adverbial segments. */
function prefixStart(scan: string, clauseStart: number, start: number): number {
  let from = scan.lastIndexOf(',', start - 1);
  if (from < clauseStart) return clauseStart;
  let result = from + 1;
  // `from` strictly decreases, so the scan ends even when the text starts with commas.
  while (from > clauseStart) {
    const previous = scan.lastIndexOf(',', from - 1);
    const segmentStart = previous >= clauseStart ? previous + 1 : clauseStart;
    if (!isCarried(scan.slice(segmentStart, from))) break;
    result = segmentStart;
    if (previous < clauseStart) break;
    from = previous;
  }
  return result;
}

const headWord = (text: string, start: number): string =>
  /^[\p{L}']+/u.exec(text.slice(start, start + 40))?.[0] ?? '';

/** A report of what someone did ("we drained the queue"), not an instruction. */
function isPastReport(prose: string, start: number, head: string | undefined): boolean {
  if (head === undefined) return false;
  const surface = headWord(prose, start);
  if (surface === head || !/[a-z]ed$/.test(surface)) return false;
  return !PERFECT_AUXILIARY.test(prose.slice(Math.max(0, start - 10), start));
}

/**
 * Polarity of [start, end) from the words of its own clause. `scan` is lower-case with code
 * masked; the match itself is left out, so its own words are not read as cues.
 */
function clausePolarity(scan: string, start: number, end: number, pastReport = false): Polarity {
  const [clauseStart, clauseEnd] = clauseBounds(scan, start, end);
  const clause = `${scan.slice(clauseStart, start)} ${scan.slice(end, clauseEnd)}`;
  if (scan[clauseEnd] === '?') return 'NON_INSTRUCTIONAL';
  if (pastReport || HISTORY.test(clause)) return 'NON_INSTRUCTIONAL';
  const prefix = scan.slice(prefixStart(scan, clauseStart, start), start);
  const nextComma = scan.indexOf(',', end);
  const suffix = scan.slice(end, nextComma >= 0 && nextComma < clauseEnd ? nextComma : clauseEnd);
  if (INSTEAD_OF.test(prefix) || REMOVAL_SUFFIX.test(suffix)) return 'PROHIBITED';
  const label = scan.slice(Math.max(0, clauseStart - 60), clauseStart);
  if (REMOVAL_LABEL.test(label) || PROHIBITION_LABEL.test(label)) return 'PROHIBITED';
  if (negationParity(prefix) === 'PROHIBITED' || SUFFIX_PROHIBITION.test(suffix)) return 'PROHIBITED';
  if (HEDGE_PHRASE.test(clause) || MODAL_HEDGE.test(prefix)) return 'HEDGED';
  return 'AFFIRMATIVE';
}

/** Introductory lead-ins ("Do not run the following:") colour everything they introduce. */
function leadInPolarity(leadIn: readonly string[]): Polarity | null {
  let result: Polarity | null = null;
  for (const raw of leadIn) {
    if (!isLeadIn(raw)) continue;
    const text = raw.trimEnd();
    if (EXAMPLE_LEAD_IN.test(text)) return 'NON_INSTRUCTIONAL';
    if (REMOVAL_LABEL.test(text)) return 'PROHIBITED';
    const last = text.length - 1;
    const polarity = clausePolarity(text, last, last);
    if (polarity === 'NON_INSTRUCTIONAL') return polarity;
    if (polarity === 'PROHIBITED') result = 'PROHIBITED';
    else if (polarity === 'HEDGED') result ??= 'HEDGED';
  }
  return result;
}

const COMMENT = /(?:^|\s)(#|\/\/)/;

function commentStart(line: string): number {
  const m = COMMENT.exec(line);
  return m?.[1] === undefined ? -1 : m.index + m[0].length - m[1].length;
}

/** In a transcript with prompts, a line without a prompt is output, unless it continues a command. */
function isTranscriptOutput(text: string, lineStart: number, line: string): boolean {
  if (PROMPT_LINE.test(line) || !text.split('\n').some((l) => PROMPT_LINE.test(l))) return false;
  const previous = lineStart > 0 ? text.slice(text.lastIndexOf('\n', lineStart - 2) + 1, lineStart - 1) : '';
  return !previous.trimEnd().endsWith('\\');
}

/** Code-block evidence: log output, commented-out lines and prohibiting comments. */
function codePolarity(block: Block, start: number): Polarity | null {
  if (LOG_LANGUAGES.has(block.language?.toLowerCase() ?? '')) return 'NON_INSTRUCTIONAL';
  const text = block.prose;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', start);
  const line = text.slice(lineStart, newline >= 0 ? newline : text.length);
  if (TIMESTAMP_LINE.test(line)) return 'NON_INSTRUCTIONAL';
  if (isTranscriptOutput(text, lineStart, line)) return 'NON_INSTRUCTIONAL';
  const comment = commentStart(line);
  if (comment >= 0 && lineStart + comment <= start) return 'NON_INSTRUCTIONAL';
  if (comment >= 0 && negationParity(line.slice(comment)) === 'PROHIBITED') return 'PROHIBITED';
  if (lineStart > 0) {
    const previous = text.slice(text.lastIndexOf('\n', lineStart - 2) + 1, lineStart - 1);
    if (commentStart(previous) === 0 && negationParity(previous) === 'PROHIBITED') return 'PROHIBITED';
  }
  return null;
}

const maskedCache = new WeakMap<Block, string>();
const conditionCache = new WeakMap<Block, readonly Span[]>();

/** Lower-case text with code spans blanked, so their words are not read as cues. */
function masked(block: Block): string {
  const cached = maskedCache.get(block);
  if (cached !== undefined) return cached;
  let text = block.prose;
  for (const span of block.codeSpans) {
    const blank = text.slice(span.start, span.end).replace(/[^\n]/g, ' ');
    text = text.slice(0, span.start) + blank + text.slice(span.end);
  }
  maskedCache.set(block, text);
  return text;
}

function inCondition(block: Block, start: number, end: number): boolean {
  let spans = conditionCache.get(block);
  if (!spans) {
    spans = conditionSpans(block.prose);
    conditionCache.set(block, spans);
  }
  return spans.some((s) => s.start <= start && end <= s.end);
}

function combine(a: Polarity | null, b: Polarity): Polarity {
  if (a === 'PROHIBITED' || b === 'PROHIBITED') return 'PROHIBITED';
  if (a === 'HEDGED' || b === 'HEDGED') return 'HEDGED';
  return b;
}

/** Whether the match starts its clause as an imperative ("Restart the primary database …"). */
function isImperative(scan: string, prose: string, start: number, end: number, head?: string): boolean {
  const [clauseStart] = clauseBounds(scan, start, end);
  if (!IMPERATIVE_PREFIX.test(scan.slice(prefixStart(scan, clauseStart, start), start))) return false;
  // The match is blanked in `scan`, so its first word is read from the prose.
  return head === undefined || headWord(prose, start) === head;
}

function prosePolarity(
  block: Block,
  start: number,
  end: number,
  lead: Polarity | null,
  options: PolarityOptions,
): Polarity {
  if (options.step && inCondition(block, start, end)) return 'NON_INSTRUCTIONAL';
  // Inline code that comments the match out ("`# kubectl …`") is not an instruction.
  const span = block.codeSpans.find((s) => s.start <= start && start < s.end);
  if (span && commentStart(block.prose.slice(span.start, start)) >= 0) return 'NON_INSTRUCTIONAL';
  const scan = masked(block);
  const local = clausePolarity(scan, start, end, isPastReport(block.prose, start, options.head));
  if (local === 'NON_INSTRUCTIONAL') return local;
  const polarity = combine(lead, local);
  // Warning and error panels describe danger; only prohibitions and imperatives in them instruct.
  const describes = WARNING_PANELS.has(block.panelType ?? '') && polarity !== 'PROHIBITED';
  if (describes && !isImperative(scan, block.prose, start, end, options.head)) return 'NON_INSTRUCTIONAL';
  return polarity;
}

/** Polarity of the match at [start, end) of `block.prose`. */
export function polarityAt(
  block: Block,
  start: number,
  end: number,
  options: PolarityOptions = {},
): Polarity {
  if (block.quoted) return 'NON_INSTRUCTIONAL';
  if (block.sectionPath.some((s) => NON_INSTRUCTIONAL_HEADING.test(s.toLowerCase())))
    return 'NON_INSTRUCTIONAL';
  const lead = leadInPolarity(block.leadIn);
  if (lead === 'NON_INSTRUCTIONAL') return lead;

  if (block.kind === 'codeBlock') {
    const local = codePolarity(block, start) ?? 'AFFIRMATIVE';
    if (local === 'NON_INSTRUCTIONAL') return local;
    const polarity = combine(lead, local);
    if (WARNING_PANELS.has(block.panelType ?? '') && polarity !== 'PROHIBITED') return 'NON_INSTRUCTIONAL';
    return polarity;
  }
  return prosePolarity(block, start, end, lead, options);
}
