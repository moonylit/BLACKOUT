import type { Comparator } from '../domain/schemas';
import type { Block } from './adf';
import { comparatorAt, parseQuantities, type QuantityUnit, type StatedComparator } from './quantity';
import { findPhrase, tokenize, type Span } from './text';

// Condition scopes (H1): which condition governs a piece of evidence, and whether it is the
// condition an assertion is limited to. Only simple conditions are supported: a subject, an
// optional comparison with one quantity, "unless" and "otherwise". Anything else is UNCERTAIN.

export interface Condition {
  /** Content-word stems of the condition's subject ("replication lag"). */
  readonly subject: readonly string[];
  /** Lower-case condition text without its marker word. */
  readonly text: string;
  readonly comparator: Comparator | null;
  readonly quantity: { readonly value: number; readonly unit: QuantityUnit | null } | null;
  /** True for "unless" and "otherwise" conditions that have no quantity to complement. */
  readonly negated: boolean;
  /** Several conditions joined with "and" / "or". */
  readonly compound: boolean;
  /** The comparison could not be resolved reliably. */
  readonly ambiguous: boolean;
}

export type Binding = 'MATCH' | 'MISMATCH' | 'UNCERTAIN' | 'UNRELATED';

/** A condition that governs evidence but could not be parsed ("otherwise" with no antecedent). */
export const UNKNOWN_CONDITION = 'UNKNOWN';
type Governing = Condition | typeof UNKNOWN_CONDITION;

const MARKER_AT_START =
  /^\s*(?:and\s+|then\s+)?(?:only\s+)?(if|when|whenever|unless|in case|as soon as|once)\b/;
const MARKER_ANYWHERE = /\b(?:only if|if|when|whenever|unless|in case|as soon as)\b/g;
const OTHERWISE = /^\s*(?:otherwise|else|if not)\b/;
/** "If X, do A, otherwise do B": B is under the opposite of X. */
const OTHERWISE_INSIDE = /\b(?:otherwise|or else|else|if not)\b/;
const SENTENCE_RE = /(?<!\b(?:rs|e\.g|i\.e|approx|vs|etc))[.;!?](?=\s|$)|\n/gi;
const COMPOUND = /\b(?:and|or)\b/;
const NEGATION = /\b(?:not|never|no)\b|n't\b/;
const NEGATION_BEFORE_QUANTITY = /(?:\b(?:not|never|no)|n't)\s+(?:\S+\s+){0,2}$/;
const REVERSED_COMPARATOR = /^\s*(<=|≤|=<|>=|≥|=>|<|>)/;

const NON_SUBJECT: ReadonlySet<string> = new Set(
  (
    'if when whenever unless case once soon as only then is are be been was were goes go gets get rises rise ' +
    'drops drop falls fall reaches reach climbs climb exceeds exceed exceeding above over below under beyond ' +
    'greater more less fewer lower higher than least most equal equals exactly not no never stays stay remains ' +
    "remain becomes become hits hit isn't aren't doesn't"
  ).split(' '),
);

const COMPLEMENT: Readonly<Record<Comparator, Comparator | null>> = {
  '>': '<=',
  '>=': '<',
  '<': '>=',
  '<=': '>',
  '=': null,
};
const FLIP: Readonly<Record<string, Comparator>> = {
  '<': '>',
  '<=': '>=',
  '≤': '>=',
  '=<': '>=',
  '>': '<',
  '>=': '<=',
  '≥': '<=',
  '=>': '<=',
};

// ---------- parsing ----------

interface Parsed {
  readonly comparator: StatedComparator | null;
  readonly quantity: Condition['quantity'];
  readonly ambiguous: boolean;
}

function parseComparison(text: string, subjectSpans: readonly Span[]): Parsed {
  const quantities = parseQuantities(text);
  const [q] = quantities;
  // Without a quantity a negation ("if the primary is not down") cannot be compared reliably.
  if (!q) return { comparator: null, quantity: null, ambiguous: NEGATION.test(text) };
  const quantity = { value: q.value, unit: q.unit };
  if (quantities.length > 1) return { comparator: null, quantity, ambiguous: true };
  const firstSubject = subjectSpans[0];
  // "30 s < replication lag": the quantity is the left operand, so the comparison is flipped.
  if (firstSubject && firstSubject.start >= q.end) {
    const symbol = REVERSED_COMPARATOR.exec(text.slice(q.end, firstSubject.start))?.[1];
    const flipped = symbol ? FLIP[symbol] : undefined;
    return flipped
      ? { comparator: flipped, quantity, ambiguous: false }
      : { comparator: null, quantity, ambiguous: true };
  }
  const comparator = comparatorAt(text, q);
  // A negation that the comparator phrase did not absorb ("is not something 30 s") is unresolved.
  const unabsorbed = NEGATION.test(text) && !NEGATION_BEFORE_QUANTITY.test(text.slice(0, q.start));
  return { comparator, quantity, ambiguous: unabsorbed || comparator === 'UNRESOLVED' };
}

/** Parses a condition such as "if replication lag > 30 s" or "unless the disk is full". */
export function parseCondition(raw: string): Condition {
  const lower = raw.toLowerCase().trim().replace(/:$/, '');
  const marker = MARKER_AT_START.exec(lower);
  const text = marker ? lower.slice(marker[0].length).trim() : lower;
  const unless = marker?.[1] === 'unless';
  const quantitySpans = parseQuantities(text);
  const subjectTokens = tokenize(text).filter(
    (t) =>
      !t.stop &&
      !NON_SUBJECT.has(t.value) &&
      !/^\d/.test(t.value) &&
      !quantitySpans.some((q) => t.start < q.end && q.start < t.end),
  );
  const parsed = parseComparison(text, subjectTokens);
  let comparator = parsed.comparator === 'UNRESOLVED' ? null : parsed.comparator;
  let ambiguous = parsed.ambiguous;
  let negated = unless;
  if (unless && parsed.quantity) {
    // "unless lag <= 30 s" is "if lag > 30 s".
    const complement = comparator ? COMPLEMENT[comparator] : null;
    if (complement) comparator = complement;
    else ambiguous = true;
    negated = false;
  }
  return {
    subject: subjectTokens.map((t) => t.stem),
    text,
    comparator,
    quantity: parsed.quantity,
    negated,
    compound: COMPOUND.test(text),
    ambiguous,
  };
}

function negate(condition: Condition): Condition {
  if (!condition.quantity) return { ...condition, negated: !condition.negated };
  const complement = condition.comparator ? COMPLEMENT[condition.comparator] : null;
  return complement ? { ...condition, comparator: complement } : { ...condition, ambiguous: true };
}

// ---------- locating conditions ----------

function sentences(text: string): Span[] {
  const spans: Span[] = [];
  let start = 0;
  for (const m of text.matchAll(SENTENCE_RE)) {
    spans.push({ start, end: m.index });
    start = m.index + m[0].length;
  }
  spans.push({ start, end: text.length });
  return spans;
}

/** End of a leading condition: the first comma or "then"; null when the sentence has neither. */
function leadingConditionEnd(sentence: string, from: number): number | null {
  const comma = sentence.indexOf(',', from);
  const then = sentence.slice(from).search(/\s+then\s+/);
  const candidates = [comma, then >= 0 ? from + then : -1].filter((i) => i >= 0);
  return candidates.length > 0 ? Math.min(...candidates) : null;
}

/** Spans of condition text in prose: evidence inside them is a premise, not an instruction. */
export function conditionSpans(prose: string): Span[] {
  const spans: Span[] = [];
  for (const s of sentences(prose)) {
    const sentence = prose.slice(s.start, s.end);
    const lead = MARKER_AT_START.exec(sentence);
    let skipUntil = 0;
    if (lead) {
      const end = leadingConditionEnd(sentence, lead[0].length) ?? sentence.length;
      spans.push({ start: s.start + lead.index, end: s.start + end });
      skipUntil = end;
    }
    for (const m of sentence.matchAll(MARKER_ANYWHERE)) {
      if (m.index < skipUntil) continue;
      const comma = sentence.indexOf(',', m.index);
      spans.push({ start: s.start + m.index, end: s.start + (comma >= 0 ? comma : sentence.length) });
    }
  }
  return spans;
}

/** Conditions that govern [start, end) of `block.prose`, innermost first. */
export function governingConditions(block: Block, start: number, end: number): Governing[] {
  const found: Governing[] = [];
  const prose = block.prose;
  let previous: Condition | null = null;
  for (const s of sentences(prose)) {
    const sentence = prose.slice(s.start, s.end);
    const lead = MARKER_AT_START.exec(sentence);
    const leadEnd = lead ? leadingConditionEnd(sentence, lead[0].length) : null;
    const leading = lead && leadEnd !== null ? parseCondition(sentence.slice(lead.index, leadEnd)) : null;
    if (start >= s.start && end <= s.end) {
      const beforeMatch = sentence.slice(leadEnd ?? 0, Math.max(leadEnd ?? 0, start - s.start));
      if (OTHERWISE.test(sentence)) found.push(previous ? negate(previous) : UNKNOWN_CONDITION);
      else if (lead && OTHERWISE_INSIDE.test(beforeMatch))
        found.push(leading ? negate(leading) : UNKNOWN_CONDITION);
      else if (lead) found.push(leading && s.start + (leadEnd ?? 0) <= start ? leading : UNKNOWN_CONDITION);
      for (const m of sentence.matchAll(MARKER_ANYWHERE)) {
        if (s.start + m.index < end) continue;
        const comma = sentence.indexOf(',', m.index);
        found.push(parseCondition(sentence.slice(m.index, comma >= 0 ? comma : sentence.length)));
      }
      break;
    }
    if (leading) previous = leading;
  }
  for (const lead of [...block.leadIn].reverse()) {
    if (MARKER_AT_START.test(lead)) found.push(parseCondition(lead));
  }
  for (const section of [...block.sectionPath].reverse()) {
    if (MARKER_AT_START.test(section.toLowerCase())) found.push(parseCondition(section));
  }
  return found;
}

// ---------- comparing ----------

const direction = (c: Comparator): number => (c === '>' || c === '>=' ? 1 : c === '<' || c === '<=' ? -1 : 0);
const nearlyEqual = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(b));

function compareComparators(wanted: Comparator | null, found: Comparator | null): Binding {
  if (wanted === found) return 'MATCH';
  if (wanted === null || found === null) return 'UNCERTAIN';
  const [w, f] = [direction(wanted), direction(found)];
  return w !== 0 && f !== 0 && w !== f ? 'MISMATCH' : 'UNCERTAIN';
}

/** Whether `found` (on the page) is the condition `wanted` (in the assertion). */
export function compareCondition(wanted: Condition, found: Condition): Binding {
  if (wanted.subject.length === 0) return 'UNCERTAIN';
  if (findPhrase(tokenize(found.text), wanted.subject).length === 0) return 'UNRELATED';
  if (found.ambiguous || wanted.ambiguous || found.compound !== wanted.compound) return 'UNCERTAIN';
  if (!wanted.quantity) {
    if (found.quantity) return 'UNCERTAIN';
    return found.negated === wanted.negated ? 'MATCH' : 'MISMATCH';
  }
  if (!found.quantity) return 'UNCERTAIN';
  if (found.quantity.unit !== wanted.quantity.unit) return 'UNCERTAIN';
  if (!nearlyEqual(found.quantity.value, wanted.quantity.value)) return 'MISMATCH';
  return compareComparators(wanted.comparator, found.comparator);
}

/** Combined binding of evidence to the wanted condition, from all conditions that govern it. */
export function bindEvidence(wanted: Condition, governing: readonly Governing[]): Binding {
  if (governing.length === 0) return 'UNRELATED';
  const results = governing.map((g) => (g === UNKNOWN_CONDITION ? 'UNCERTAIN' : compareCondition(wanted, g)));
  if (results.every((r) => r === 'UNRELATED')) return 'UNRELATED';
  if (results.includes('MISMATCH')) return 'MISMATCH';
  if (results.includes('UNCERTAIN')) return 'UNCERTAIN';
  // A further, unrelated condition also applies ("if the primary is down" inside the scope).
  return results.includes('UNRELATED') ? 'UNCERTAIN' : 'MATCH';
}

/** Whether the condition's subject is mentioned anywhere in the blocks. */
export function conditionMentioned(wanted: Condition, blocks: readonly Block[]): boolean {
  if (wanted.subject.length === 0) return false;
  return blocks.some((b) =>
    [b.prose, ...b.leadIn, ...b.sectionPath.map((s) => s.toLowerCase())].some(
      (t) => findPhrase(tokenize(t), wanted.subject).length > 0,
    ),
  );
}
