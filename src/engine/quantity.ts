import type { Comparator } from '../domain/schemas';

// Money, duration and percentage parsing for threshold assertions. Input is lower-cased prose.

export type QuantityUnit = 'INR' | 'USD' | 'EUR' | 'second' | 'percent';

export interface Quantity {
  readonly value: number;
  readonly unit: QuantityUnit | null;
  readonly start: number;
  readonly end: number;
}

const PREFIX_CURRENCY: ReadonlyArray<[RegExp, QuantityUnit]> = [
  [/^(₹|rs\.?|inr)$/, 'INR'],
  [/^(\$|usd)$/, 'USD'],
  [/^(€|eur)$/, 'EUR'],
];

const NUMBER_RE = /(₹|rs\.?|inr|usd|eur|\$|€)?\s?(\d{1,3}(?:,\d{2,3})+(?:\.\d+)?|\d+(?:\.\d+)?)/g;
const MULTIPLIER_RE = /^\s?(k|thousand|lakhs?|lacs?|crores?|cr|million|mn|m)(?![\p{L}\p{N}])/u;
const SUFFIX_CURRENCY_RE = /^\s?(inr|usd|eur|rupees?|dollars?|euros?)(?![\p{L}\p{N}])/u;
const UNIT_RE =
  /^\s?(%|percent(?![\p{L}])|ms(?![\p{L}])|milliseconds?(?![\p{L}])|s(?![\p{L}])|secs?(?![\p{L}])|seconds?(?![\p{L}])|m(?![\p{L}])|mins?(?![\p{L}])|minutes?(?![\p{L}])|h(?![\p{L}])|hrs?(?![\p{L}])|hours?(?![\p{L}])|days?(?![\p{L}]))/u;

const MULTIPLIERS: Readonly<Record<string, number>> = {
  k: 1e3,
  thousand: 1e3,
  lakh: 1e5,
  lakhs: 1e5,
  lac: 1e5,
  lacs: 1e5,
  crore: 1e7,
  crores: 1e7,
  cr: 1e7,
  million: 1e6,
  mn: 1e6,
  m: 1e6,
};

const SECONDS: Readonly<Record<string, number>> = {
  ms: 0.001,
  millisecond: 0.001,
  milliseconds: 0.001,
  s: 1,
  sec: 1,
  secs: 1,
  second: 1,
  seconds: 1,
  m: 60,
  min: 60,
  mins: 60,
  minute: 60,
  minutes: 60,
  h: 3600,
  hr: 3600,
  hrs: 3600,
  hour: 3600,
  hours: 3600,
  day: 86400,
  days: 86400,
};

function suffixCurrency(word: string): QuantityUnit {
  if (word.startsWith('inr') || word.startsWith('rupee')) return 'INR';
  if (word.startsWith('usd') || word.startsWith('dollar')) return 'USD';
  return 'EUR';
}

const round = (n: number): number => Math.round(n * 1e6) / 1e6;

export function parseQuantities(text: string): Quantity[] {
  const out: Quantity[] = [];
  for (const m of text.matchAll(NUMBER_RE)) {
    const digits = m[2] ?? '';
    const numberStart = m.index + m[0].length - digits.length;
    // An alphabetic prefix must be a word of its own ("errors 5" is not "rs 5").
    const prefixIsWord = !/^[a-z]/.test(m[1] ?? '') || !/[\p{L}\p{N}]/u.test(text[m.index - 1] ?? '');
    const prefix = prefixIsWord ? m[1] : undefined;
    const start = prefix ? m.index : numberStart;
    const before = text[numberStart - 1] ?? '';
    if (!prefix && /[\p{L}\p{N}_/.-]/u.test(before)) continue;
    const afterNumber = text[numberStart + digits.length] ?? '';
    if (/[\p{L}]/u.test(afterNumber) && !/^[kms%h]/.test(afterNumber)) continue;

    let unit: QuantityUnit | null = null;
    if (prefix) unit = PREFIX_CURRENCY.find(([re]) => re.test(prefix))?.[1] ?? null;
    let value = Number(digits.replace(/,/g, ''));
    let end = m.index + m[0].length;

    const mult = MULTIPLIER_RE.exec(text.slice(end));
    const multWord = mult?.[1];
    if (mult && multWord && (multWord !== 'm' || unit !== null)) {
      value *= MULTIPLIERS[multWord] ?? 1;
      end += mult[0].length;
    }
    const currency = SUFFIX_CURRENCY_RE.exec(text.slice(end));
    if (currency?.[1]) {
      unit = suffixCurrency(currency[1]);
      end += currency[0].length;
    } else if (unit === null) {
      const u = UNIT_RE.exec(text.slice(end));
      const word = u?.[1];
      if (u && word) {
        if (word === '%' || word === 'percent') unit = 'percent';
        else {
          unit = 'second';
          value *= SECONDS[word] ?? 1;
        }
        end += u[0].length;
      }
    }
    out.push({ value: round(value), unit, start, end });
  }
  return out;
}

/** A comparator stated next to a quantity, or UNRESOLVED when the wording cannot be read reliably. */
export type StatedComparator = Comparator | 'UNRESOLVED';

const AFTER: ReadonlyArray<[RegExp, Comparator]> = [
  [/^\s*\+/, '>='],
  [/^\s*(or|and)\s+(more|above|over|higher|greater)\b/, '>='],
  [/^\s*(or|and)\s+(less|below|under|lower|fewer)\b/, '<='],
];

// Order matters: inclusive and negated phrases are tried before the strict words they contain.
const BEFORE: ReadonlyArray<[RegExp, Comparator]> = [
  [
    /(≥|>=|=>|at least|minimum(?: of)?|min\.?|no less than|not less than|no fewer than|not fewer than|no lower than|not lower than|not below|not under|(?:greater|more|higher) than or equal to)\s*$/,
    '>=',
  ],
  [
    /(≤|<=|=<|at most|maximum(?: of)?|max\.?|up to|no more than|not more than|no greater than|not greater than|no higher than|not higher than|not above|not over|not exceeding|(?:does|do|must|should|shall|will|may) not exceed|(?:doesn't|don't|mustn't|shouldn't|won't) exceed|(?:less|lower|fewer) than or equal to)\s*$/,
    '<=',
  ],
  [/(>|above|over|more than|greater than|exceeds?|exceeding|higher than|beyond)\s*$/, '>'],
  [/(<|below|under|less than|fewer than|lower than)\s*$/, '<'],
  [/(=|equal to|equals|exactly)\s*$/, '='],
];

/** A symbol right after the number ("₹10,000 < amount"): the number is the left operand. */
const REVERSED_AFTER = /^\s*(<=|≤|=<|>=|≥|=>|<|>)(?!\s*\d)/;
const FLIPPED: Readonly<Record<string, Comparator>> = {
  '<': '>',
  '<=': '>=',
  '≤': '>=',
  '=<': '>=',
  '>': '<',
  '>=': '<=',
  '≥': '<=',
  '=>': '<=',
};
/** A negation left in front of a comparator phrase that does not include it ("must not be more than"). */
const STRAY_NEGATION = /(?:\b(?:not|never|no)|n't)\s+(?:be\s+|is\s+|are\s+)?$/;

const LOOK_BEHIND = 40;
const LOOK_AHEAD = 20;

/** Comparative wording right before a number that none of the phrases above covers. */
const UNKNOWN_COMPARATIVE =
  /(?:\b[\p{L}]+er\s+than|\b(?:smaller|larger|bigger|lesser|within|past|beneath|exceeds?\s+or))\s*$/u;

function comparatorBefore(text: string, q: Quantity): StatedComparator | null {
  const before = text.slice(Math.max(0, q.start - LOOK_BEHIND), q.start);
  for (const [re, c] of BEFORE) {
    const m = re.exec(before);
    if (m) return STRAY_NEGATION.test(before.slice(0, m.index)) ? 'UNRESOLVED' : c;
  }
  return UNKNOWN_COMPARATIVE.test(before) ? 'UNRESOLVED' : null;
}

/** The comparator stated next to a quantity, null if none is stated, UNRESOLVED if it is unclear. */
export function comparatorAt(text: string, q: Quantity): StatedComparator | null {
  const after = text.slice(q.end, q.end + LOOK_AHEAD);
  for (const [re, c] of AFTER) if (re.test(after)) return c;
  const before = comparatorBefore(text, q);
  const symbol = REVERSED_AFTER.exec(after)?.[1];
  const reversed = symbol ? (FLIPPED[symbol] ?? null) : null;
  if (reversed && before && before !== reversed) return 'UNRESOLVED';
  return reversed ?? before;
}
