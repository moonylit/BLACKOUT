import { createHash } from 'node:crypto';
import type { Candidate } from '../domain/incidents';
import { AssertionSchema, type Assertion } from '../domain/schemas';
import { normalise, type Block } from '../engine/adf';

// Deterministic extraction of recovery steps from an incident (ARCHITECTURE §7.4, task A2). Pure:
// no I/O. Each candidate quotes where it came from and proposes one check that an engineer edits
// before saving; nothing here decides an outcome.

export interface IncidentText {
  readonly description: unknown;
  readonly comments: readonly { readonly id: string; readonly body: unknown }[];
}

export const MAX_CANDIDATES = 20;
export const MAX_EXCERPT_CHARS = 500;
const MAX_PHRASE_CHARS = 120;
const MAX_COMMAND_CHARS = 300;

/** Headings and labels under which an incident documents what restored service. */
const RECOVERY =
  /\b(resolution|resolved by|recovery|recover|mitigation|mitigated by|remediation|fix|fixed by|workaround|steps taken|actions taken|what we did|restore|restored by|runbook steps)\b/i;
/** A comment that starts with one of these labels is a recovery note as a whole. */
const RECOVERY_LABEL =
  /^\s*(resolution|recovery|mitigation|remediation|fix|fixed by|workaround|steps taken|actions taken)\s*[:-]/i;
/** A paragraph that is only a label, such as "Resolution". */
const LABEL_ONLY =
  /^\s*(resolution|recovery|mitigation|remediation|fix|workaround|steps taken|actions taken)\s*[:-]?\s*$/i;
const SHELL_LANGUAGES: ReadonlySet<string> = new Set(['bash', 'sh', 'shell', 'console', 'zsh', 'powershell']);
const PROHIBITION = /^(?:do not|don't|never|avoid)\s+/i;
const SHELL_PROMPT = /^\s*[$>]\s+/;
/** Inline code that is a command rather than a name or a path: it has an argument. */
const COMMAND_LIKE = /\S\s+\S/;

const idOf = (field: string, commentId: string | undefined, excerpt: string): string =>
  `c${createHash('sha256')
    .update(`${field}\u0000${commentId ?? ''}\u0000${excerpt}`)
    .digest('hex')
    .slice(0, 12)}`;

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return (space > max / 2 ? cut.slice(0, space) : cut).trimEnd();
}

const inRecovery = (block: Block, wholeDoc: boolean): boolean =>
  wholeDoc || block.sectionPath.some((s) => RECOVERY.test(s)) || block.leadIn.some((l) => RECOVERY.test(l));

function commandOf(raw: string): string | undefined {
  const line = raw
    .split('\n')
    .filter((l) => !l.trimStart().startsWith('#'))
    .map((l) => l.replace(SHELL_PROMPT, '').trim())
    .find((l) => l.length > 0);
  return line ? clip(line, MAX_COMMAND_CHARS) : undefined;
}

/**
 * Where the instruction of a step ends and its explanation begins: a purpose ("so no new
 * transactions are accepted"), a reason, a duration ("until the backlog clears") or a second
 * clause after a semicolon. Conditions such as "if" or "before" are kept, because they change
 * what the step requires.
 */
const EXPLANATION = /(?:;|,?\s+(?:so that|so|because|since|until|which|to avoid|to prevent|in order to)\s)/i;

/**
 * The instruction itself, as a short phrase: the explanation after it would make a reworded or
 * negated step read as "not found" instead of "prohibited" or "hedged" (D-040). A cut that would
 * leave fewer than two words keeps the whole sentence.
 */
export function actionOf(sentence: string): string {
  const cut = EXPLANATION.exec(sentence);
  if (!cut) return sentence;
  const head = sentence
    .slice(0, cut.index)
    .trim()
    .replace(/[,;:]+$/, '');
  return head.split(/\s+/).length >= 2 ? head : sentence;
}

function proseProposal(text: string): Assertion | undefined {
  // The first sentence is the step; what follows usually explains it.
  const first = text.split(/(?<=[.!])\s+/)[0] ?? text;
  const sentence = first
    .replace(/^\s*(?:\d+[.)]|[-*•])\s+/, '')
    .replace(RECOVERY_LABEL, '')
    .trim()
    .replace(/[.;:!]+$/, '');
  const prohibited = PROHIBITION.exec(sentence);
  const phrase = clip(
    actionOf(prohibited ? sentence.slice(prohibited[0].length) : sentence),
    MAX_PHRASE_CHARS,
  );
  const proposal = prohibited
    ? { id: 'p1', kind: 'absent', match: { kind: 'action', phrase } }
    : { id: 'p1', kind: 'action', phrase };
  const parsed = AssertionSchema.safeParse(proposal);
  return parsed.success ? parsed.data : undefined;
}

function commandProposal(command: string): Assertion | undefined {
  const parsed = AssertionSchema.safeParse({ id: 'p1', kind: 'command', command });
  return parsed.success ? parsed.data : undefined;
}

/** The candidates one document yields, in document order. */
function fromDoc(adf: unknown, field: Candidate['field'], commentId?: string): Candidate[] {
  const blocks = normalise(adf).blocks.filter((b) => b.kind !== 'heading');
  const wholeDoc = field === 'comment' && blocks[0] !== undefined && RECOVERY_LABEL.test(blocks[0].text);
  const found: Candidate[] = [];
  const add = (excerpt: string, proposal: Assertion | undefined): void => {
    if (!proposal) return;
    const quoted = clip(excerpt, MAX_EXCERPT_CHARS);
    found.push({
      id: idOf(field, commentId, quoted),
      field,
      ...(commentId ? { commentId } : {}),
      excerpt: quoted,
      proposal,
    });
  };
  for (const block of blocks) {
    const recovery = inRecovery(block, wholeDoc);
    if (block.kind === 'codeBlock') {
      // Outside a recovery section a code block is often a log; only shell snippets count there.
      const shell = SHELL_LANGUAGES.has(block.language ?? '') || SHELL_PROMPT.test(block.text);
      const command = recovery || shell ? commandOf(block.text) : undefined;
      if (command) add(block.text, commandProposal(command));
      continue;
    }
    const commands = block.codeSpans
      .map((s) => block.text.slice(s.start, s.end).trim())
      .filter((c) => COMMAND_LIKE.test(c));
    // A lead-in such as "Recovery steps:" introduces steps; it is not a step itself.
    const leadIn = block.text.trimEnd().endsWith(':') && commands.length === 0;
    if (commands.length > 0) {
      for (const command of commands) add(block.text, commandProposal(clip(command, MAX_COMMAND_CHARS)));
    } else if (recovery && !leadIn && !LABEL_ONLY.test(block.text)) {
      add(block.text, proseProposal(block.text));
    }
  }
  return found;
}

/** Recovery steps from the description, then from comments in order; duplicates removed. */
export function extractCandidates(incident: IncidentText): Candidate[] {
  const all = [
    ...fromDoc(incident.description, 'description'),
    ...incident.comments.flatMap((c) => fromDoc(c.body, 'comment', c.id)),
  ];
  const seen = new Set<string>();
  const unique: Candidate[] = [];
  for (const candidate of all) {
    const key = JSON.stringify(candidate.proposal);
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(candidate);
  }
  return unique.slice(0, MAX_CANDIDATES);
}
