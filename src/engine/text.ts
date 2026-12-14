// Text normalisation, light stemming and phrase matching. Pure and deterministic.

const SMART_CHARS: Readonly<Record<string, string>> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  '′': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '″': '"',
  '–': '-',
  '—': '-',
  '−': '-',
};
const SMART_RE = /[‘’‚‛′“”„″–—−]/g;
const INVISIBLE_RE = /[\u200B-\u200D\uFEFF\u00AD]/g;
const WIDE_SPACE_RE = /[\u00A0\u2002-\u200A\u202F\u205F\u3000]/g;

/** Character-level normalisation that never merges whitespace (safe to apply per text node). */
export function normalizeChars(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(INVISIBLE_RE, '')
    .replace(WIDE_SPACE_RE, ' ')
    .replace(SMART_RE, (c) => SMART_CHARS[c] ?? c)
    .replace(/\r\n?/g, '\n');
}

export interface Collapsed {
  readonly text: string;
  /** map[i] is the index in `text` of input index i (or of the next kept character). */
  readonly map: readonly number[];
}

/** Collapses runs of spaces, trims lines and drops empty lines, keeping an offset map. */
export function collapseWhitespace(input: string): Collapsed {
  const lines = input.split('\n');
  let text = '';
  const map: number[] = [];
  for (const line of lines) {
    const startLen = text.length;
    let pendingSpace = false;
    for (const ch of line) {
      const isSpace = ch === ' ' || ch === '\t' || ch === '\f' || ch === '\v';
      if (isSpace) {
        if (text.length > startLen) pendingSpace = true;
        for (let k = 0; k < ch.length; k += 1) map.push(text.length + (pendingSpace ? 1 : 0));
        continue;
      }
      if (pendingSpace) {
        text += ' ';
        pendingSpace = false;
      }
      for (let k = 0; k < ch.length; k += 1) map.push(text.length);
      text += ch;
    }
    if (text.length > startLen) text += '\n';
    map.push(text.length);
  }
  if (text.endsWith('\n')) text = text.slice(0, -1);
  return { text, map: map.slice(0, input.length).map((i) => Math.min(i, text.length)) };
}

export function normalizeText(raw: string): string {
  return collapseWhitespace(normalizeChars(raw)).text;
}

// ---------- stemming ----------

const UNIT_ALIASES: Readonly<Record<string, string>> = {
  s: 'second',
  sec: 'second',
  secs: 'second',
  seconds: 'second',
  min: 'minute',
  mins: 'minute',
  minutes: 'minute',
  hr: 'hour',
  hrs: 'hour',
  hours: 'hour',
  ms: 'millisecond',
};

const undouble = (w: string): string => (/([b-df-hj-kmnp-rtv-y])\1$/.test(w) ? w.slice(0, -1) : w);

export function lightStem(word: string): string {
  const alias = UNIT_ALIASES[word];
  if (alias) return alias;
  let w = word;
  if (w.length <= 3) return w;
  if (w.endsWith('ies') && w.length > 4) w = `${w.slice(0, -3)}y`;
  else if (w.endsWith('ing') && w.length > 5) w = undouble(w.slice(0, -3));
  else if (w.endsWith('ed') && w.length > 4) w = undouble(w.slice(0, -2));
  else if (w.endsWith('es') && /(sh|ch|x|z|ss)$/.test(w.slice(0, -2))) w = w.slice(0, -2);
  else if (w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  if (w.endsWith('e') && w.length > 4) w = w.slice(0, -1);
  return w;
}

// ---------- tokens and clauses ----------

const STOP_WORDS: ReadonlySet<string> = new Set([
  'the',
  'a',
  'an',
  'to',
  'of',
  'for',
  'and',
  'all',
  'any',
  'on',
  'in',
  'at',
  'from',
  'with',
  'by',
  'this',
  'that',
  'these',
  'those',
  'it',
  'its',
  'your',
  'our',
  'their',
  'then',
  'first',
  'now',
  'please',
  'each',
  'every',
  'via',
  'into',
  'onto',
]);

export interface Token {
  readonly value: string;
  readonly stem: string;
  readonly start: number;
  readonly end: number;
  readonly clause: number;
  readonly stop: boolean;
}

interface Break {
  readonly start: number;
  readonly end: number;
}

// A full stop after a common abbreviation ("Rs. 500", "e.g. drain") does not end the clause.
const BREAK_RE =
  /(?<!\b(?:rs|e\.g|i\.e|approx|vs|etc))\.(?=\s|$)|[;!?](?=\s|$)|\n|:(?=\s|$)|,\s+(?:but|then|and then|however|instead|otherwise|so)\b|\s+(?:but|then)\s+/gi;

// Matchers ask about many matches in the same text in a row; remembering the last text keeps that linear.
let lastText: string | null = null;
let lastBreaks: readonly Break[] = [];

function clauseBreaks(text: string): readonly Break[] {
  if (text !== lastText) {
    lastBreaks = Array.from(text.matchAll(BREAK_RE), (m) => ({ start: m.index, end: m.index + m[0].length }));
    lastText = text;
  }
  return lastBreaks;
}

/** Start and end offsets of the clause that contains [start, end). */
export function clauseBounds(text: string, start: number, end: number): [number, number] {
  let clauseStart = 0;
  let clauseEnd = text.length;
  for (const b of clauseBreaks(text)) {
    if (b.end <= start) clauseStart = b.end;
    else if (b.start >= end) {
      clauseEnd = b.start;
      break;
    }
  }
  return [clauseStart, clauseEnd];
}

const WORD_RE = /[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu;

export function tokenize(text: string): Token[] {
  const lower = text.toLowerCase();
  const breaks = clauseBreaks(lower);
  let clause = 0;
  let next = 0;
  return Array.from(lower.matchAll(WORD_RE), (m) => {
    const start = m.index;
    while (next < breaks.length && (breaks[next]?.end ?? Infinity) <= start) {
      clause += 1;
      next += 1;
    }
    const value = m[0];
    return {
      value,
      stem: lightStem(value),
      start,
      end: start + value.length,
      clause,
      stop: STOP_WORDS.has(value),
    };
  });
}

export function phraseStems(phrase: string): string[] {
  return tokenize(phrase)
    .filter((t) => !t.stop)
    .map((t) => t.stem);
}

export interface Span {
  readonly start: number;
  readonly end: number;
}

const MAX_GAP = 2;

/** Finds the phrase as an in-order run of content-word stems, allowing small gaps, within one clause. */
export function findPhrase(tokens: readonly Token[], stems: readonly string[]): Span[] {
  const content = tokens.filter((t) => !t.stop);
  const spans: Span[] = [];
  const [first, ...rest] = stems;
  if (first === undefined) return spans;
  let i = 0;
  while (i < content.length) {
    const head = content[i];
    if (head?.stem !== first) {
      i += 1;
      continue;
    }
    let last = i;
    let ok = true;
    for (const stem of rest) {
      let found = -1;
      for (let j = last + 1; j <= Math.min(last + 1 + MAX_GAP, content.length - 1); j += 1) {
        const t = content[j];
        if (t?.clause !== head.clause) break;
        if (t.stem === stem) {
          found = j;
          break;
        }
      }
      if (found < 0) {
        ok = false;
        break;
      }
      last = found;
    }
    if (ok) {
      spans.push({ start: head.start, end: content[last]?.end ?? head.end });
      i = last + 1;
    } else i += 1;
  }
  return spans;
}
