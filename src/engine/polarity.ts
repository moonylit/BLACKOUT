import type { Block } from './adf';
import { clauseBounds } from './text';

// Decides whether a match is an instruction, a prohibition, a hedge or not an instruction at all
// (ARCHITECTURE §6.3). Rules are lexical and deterministic; anything uncertain leans to REVIEW, not PASS.

export type Polarity = 'AFFIRMATIVE' | 'PROHIBITED' | 'HEDGED' | 'NON_INSTRUCTIONAL';
type ClausePolarity = Exclude<Polarity, 'NON_INSTRUCTIONAL'>;

const NON_INSTRUCTIONAL_HEADING =
  /\b(?:what not to do|don'?ts|anti-?patterns?|mistakes|pitfalls|deprecated|obsolete|old procedure|legacy procedure|history|timeline|(?:sample|example) (?:logs?|output))\b/;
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
  /\b(?:is|are|be) (?:not (?:allowed|permitted|required|needed|necessary|recommended|advised|safe)|no longer (?:required|needed|necessary|allowed|permitted|recommended|used|supported)|prohibited|forbidden|discouraged|unsafe)\b/;
const HEDGE_PHRASE =
  /\b(?:optionally|(?<!\bnot )optional|if (?:needed|necessary|required|desired|applicable|appropriate)|as (?:needed|required|necessary)|when (?:needed|necessary)|at your discretion|consider(?:ing)?|you might want to)\b/;
const MODAL_HEDGE = /\b(?:may|might|could|can(?!'t))\b/;
const WORD = /[\p{L}\p{N}']+/gu;

const count = (text: string, re: RegExp): number => (text.match(re) ?? []).length;

/** An odd number of negations (with skip-verbs flipping) prohibits; an even, non-zero number affirms. */
function negationParity(text: string): ClausePolarity | null {
  const n = count(text, NEGATION) + count(text, SKIP_VERB);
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
  while (from >= clauseStart) {
    const previous = scan.lastIndexOf(',', from - 1);
    const segmentStart = previous >= clauseStart ? previous + 1 : clauseStart;
    if (!isCarried(scan.slice(segmentStart, from))) break;
    result = segmentStart;
    from = previous >= clauseStart ? previous : -1;
  }
  return result;
}

/** Polarity of [start, end) from the words of its own clause. `scan` is lower-case with code masked. */
function clausePolarity(scan: string, start: number, end: number): ClausePolarity {
  const [clauseStart, clauseEnd] = clauseBounds(scan, start, end);
  const prefix = scan.slice(prefixStart(scan, clauseStart, start), start);
  const nextComma = scan.indexOf(',', end);
  const suffix = scan.slice(end, nextComma >= 0 && nextComma < clauseEnd ? nextComma : clauseEnd);
  if (INSTEAD_OF.test(prefix)) return 'PROHIBITED';
  if (negationParity(prefix) === 'PROHIBITED' || SUFFIX_PROHIBITION.test(suffix)) return 'PROHIBITED';
  if (HEDGE_PHRASE.test(scan.slice(clauseStart, clauseEnd)) || MODAL_HEDGE.test(prefix)) return 'HEDGED';
  return 'AFFIRMATIVE';
}

/** Introductory lead-ins ("Do not run the following:") colour everything they introduce. */
function leadInPolarity(leadIn: readonly string[]): Polarity | null {
  let result: Polarity | null = null;
  for (const raw of leadIn) {
    const text = raw.trimEnd();
    if (!text.endsWith(':')) continue;
    if (EXAMPLE_LEAD_IN.test(text)) return 'NON_INSTRUCTIONAL';
    const colon = text.length - 1;
    const polarity = clausePolarity(text, colon, colon);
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

/** Code-block evidence: log output, commented-out lines and prohibiting comments. */
function codePolarity(block: Block, start: number): Polarity | null {
  if (LOG_LANGUAGES.has(block.language?.toLowerCase() ?? '')) return 'NON_INSTRUCTIONAL';
  const text = block.prose;
  const lineStart = text.lastIndexOf('\n', start - 1) + 1;
  const newline = text.indexOf('\n', start);
  const line = text.slice(lineStart, newline >= 0 ? newline : text.length);
  if (TIMESTAMP_LINE.test(line)) return 'NON_INSTRUCTIONAL';
  const comment = commentStart(line);
  if (comment >= 0 && lineStart + comment <= start) return 'NON_INSTRUCTIONAL';
  if (comment >= 0 && negationParity(line.slice(comment)) === 'PROHIBITED') return 'PROHIBITED';
  if (lineStart > 0) {
    const previous = text.slice(text.lastIndexOf('\n', lineStart - 2) + 1, lineStart - 1);
    if (commentStart(previous) === 0 && negationParity(previous) === 'PROHIBITED') return 'PROHIBITED';
  }
  return null;
}

/** Lower-case text with code spans and the match itself blanked, so their words are not read as cues. */
function masked(block: Block, start: number, end: number): string {
  const chars = block.prose.split('');
  for (const span of [...block.codeSpans, { start, end }]) {
    for (let i = span.start; i < span.end && i < chars.length; i += 1) {
      if (chars[i] !== '\n') chars[i] = ' ';
    }
  }
  return chars.join('');
}

function combine(a: Polarity | null, b: Polarity): Polarity {
  if (a === 'PROHIBITED' || b === 'PROHIBITED') return 'PROHIBITED';
  if (a === 'HEDGED' || b === 'HEDGED') return 'HEDGED';
  return b;
}

/** Polarity of the match at [start, end) of `block.prose`. */
export function polarityAt(block: Block, start: number, end: number): Polarity {
  if (block.quoted) return 'NON_INSTRUCTIONAL';
  if (block.sectionPath.some((s) => NON_INSTRUCTIONAL_HEADING.test(s.toLowerCase())))
    return 'NON_INSTRUCTIONAL';
  const lead = leadInPolarity(block.leadIn);
  if (lead === 'NON_INSTRUCTIONAL') return lead;

  const local =
    block.kind === 'codeBlock'
      ? (codePolarity(block, start) ?? 'AFFIRMATIVE')
      : clausePolarity(masked(block, start, end), start, end);
  if (local === 'NON_INSTRUCTIONAL') return local;
  const polarity = combine(lead, local);
  // Warning and error panels describe danger; only an explicit prohibition in them is an instruction.
  if (WARNING_PANELS.has(block.panelType ?? '') && polarity !== 'PROHIBITED') return 'NON_INSTRUCTIONAL';
  return polarity;
}
