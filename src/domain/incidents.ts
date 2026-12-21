import { z } from 'zod';
import { CreateTestInputSchema } from './records';
import type { Assertion } from './schemas';

// Incident-derived tests (ARCHITECTURE §7.4). The incident itself is never stored: only the
// source references of a draft (≤ 500-character excerpts) and the links below.

export const IssueIdSchema = z.string().regex(/^\d{1,20}$/);
export const IssueKeySchema = z.string().regex(/^[A-Z][A-Z0-9_]{0,19}-\d{1,10}$/);
export const ProjectKeySchema = z.string().regex(/^[A-Z][A-Z0-9_]{1,19}$/);
const CandidateIdSchema = z.string().regex(/^c[0-9a-f]{12}$/);

/** Links a test to an incident it came from, so the incident shows its tests (entity `incident_link`). */
export const IncidentLinkSchema = z.object({
  issueId: IssueIdSchema,
  testId: z.string().min(1).max(64),
  pageId: z.string().regex(/^\d{1,20}$/),
  createdAt: z.string().min(1).max(40),
});
export type IncidentLink = z.infer<typeof IncidentLinkSchema>;

export const incidentLinkKey = (link: Pick<IncidentLink, 'issueId' | 'testId'>): string =>
  `${link.issueId}:${link.testId}`;

/** A recovery step found in the incident, with the proposed check an engineer can edit. */
export interface Candidate {
  readonly id: string;
  readonly field: 'description' | 'comment';
  readonly commentId?: string;
  readonly excerpt: string;
  readonly proposal: Assertion;
}

/**
 * A test that came from this incident, as the incident panel shows it. Tests on pages the user
 * cannot view, and drafts they may not see, are left out (D-019, D-020).
 */
export interface LinkedTestView {
  readonly testId: string;
  readonly pageId: string;
  readonly title: string;
  readonly pageTitle: string;
  readonly status: 'DRAFT' | 'APPROVED' | 'RETIRED';
}

export interface IncidentView {
  readonly issueId: string;
  readonly issueKey: string;
  readonly summary: string;
  readonly status: string;
  readonly resolved: boolean;
  /** Empty when the incident is not resolved: only resolved incidents document a recovery. */
  readonly candidates: readonly Candidate[];
  readonly tests: readonly LinkedTestView[];
  /**
   * Recovery steps whose proposed check is already in a draft or approved test from this
   * incident that the user may see, so the panel does not offer them again.
   */
  readonly savedSteps: readonly { readonly id: string; readonly status: 'DRAFT' | 'APPROVED' }[];
  /** Confluence pages the incident links to that the user can view, in the order linked. */
  readonly linkedPages?: readonly { readonly pageId: string; readonly title: string }[];
}

const words = (text: string): string => text.trim().replace(/\s+/g, ' ').toLowerCase();

/** The identity of a check for spotting a step that is already in a test; its ID is ignored. */
export function checkKey(a: Assertion): string | undefined {
  switch (a.kind) {
    case 'action':
      return `action:${words(a.phrase)}`;
    case 'command':
      return `command:${a.command.trim()}`;
    case 'absent':
      return a.match.kind === 'action'
        ? `absent:action:${words(a.match.phrase)}`
        : `absent:command:${a.match.command.trim()}`;
    default:
      return undefined;
  }
}

export interface IncidentListItem {
  readonly issueKey: string;
  readonly issueId?: string;
  readonly summary: string;
  readonly resolvedAt?: string;
  /**
   * Tests made from this incident that the user may see, as the incident panel shows them.
   * Absent when it has none, or when they could not be counted.
   */
  readonly tests?: { readonly approved: number; readonly drafts: number };
}

/**
 * A draft built from an incident. The incident comes from the Forge context (issue panel) or the
 * Rovo context, never from this payload; sources are the candidates the server finds again.
 */
export const CreateIncidentTestInputSchema = CreateTestInputSchema.extend({
  pageId: z.string().trim().min(1).max(300),
  candidateIds: z.array(CandidateIdSchema).min(1).max(10),
});
export type CreateIncidentTestInput = z.input<typeof CreateIncidentTestInputSchema>;

export const ProjectInputSchema = z.object({ projectKey: ProjectKeySchema });

/** Accepts a page ID or a Confluence page URL and returns the page ID. */
export function pageIdFrom(input: string): string | undefined {
  const trimmed = input.trim();
  if (/^\d{1,20}$/.test(trimmed)) return trimmed;
  const match = /\/pages\/(?:edit-v2\/|viewpage\.action\?pageId=)?(\d{1,20})(?:[/?#]|$)/.exec(trimmed);
  return match?.[1];
}

/** An action check's phrases (or a forbidden action's), with whether it forbids the action. */
function actionPhrases(a: Assertion): { readonly absent: boolean; readonly phrases: string[] } | undefined {
  if (a.kind === 'action') return { absent: false, phrases: [a.phrase, ...a.aliases] };
  if (a.kind === 'absent' && a.match.kind === 'action') {
    return { absent: true, phrases: [a.match.phrase, ...a.match.aliases] };
  }
  return undefined;
}

/**
 * True when a saved check is the proposed check of a step after an edit that shortened its
 * phrase, such as "drain the payment queue" from "Drain the payment queue so no new transactions
 * are accepted." The saved phrase, or one of its aliases, must appear in the proposed phrase as
 * whole words, and both must forbid the action or both require it. Wording changed in other ways
 * is not recognised.
 */
export function coversProposal(saved: Assertion, proposal: Assertion): boolean {
  const from = actionPhrases(saved);
  const to = actionPhrases(proposal);
  if (!from || !to || from.absent !== to.absent) return false;
  const target = ` ${words(to.phrases[0] ?? '').replace(/[^\p{L}\p{N}]+/gu, ' ')} `;
  return from.phrases.some((phrase) => {
    const needle = words(phrase)
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
    return needle.length > 0 && target.includes(` ${needle} `);
  });
}

const URL_IN_TEXT = /https?:\/\/[^\s<>"')\]]+/g;
/** Link-like values read from one document, so a huge incident stays bounded. */
const MAX_LINKS = 50;

/**
 * Links written in an ADF document: smart links (inline, block and embed cards), link marks and
 * URLs typed as text, in document order, without duplicates.
 */
export function linksIn(adf: unknown): string[] {
  const found: string[] = [];
  const add = (value: unknown) => {
    if (typeof value === 'string' && found.length < MAX_LINKS && !found.includes(value)) found.push(value);
  };
  const visit = (node: unknown, depth: number): void => {
    if (depth > 64 || found.length >= MAX_LINKS || typeof node !== 'object' || node === null) return;
    const n = node as { attrs?: { url?: unknown }; marks?: unknown; text?: unknown; content?: unknown };
    add(n.attrs?.url);
    if (Array.isArray(n.marks)) {
      for (const mark of n.marks as { type?: unknown; attrs?: { href?: unknown } }[]) {
        if (mark.type === 'link') add(mark.attrs?.href);
      }
    }
    if (typeof n.text === 'string') for (const m of n.text.match(URL_IN_TEXT) ?? []) add(m);
    if (Array.isArray(n.content)) for (const child of n.content) visit(child, depth + 1);
  };
  visit(adf, 0);
  return found;
}

/** The https origin of a link, when it has one. */
export function originOf(link: string): string | undefined {
  try {
    const url = new URL(link);
    return url.protocol === 'https:' ? url.origin : undefined;
  } catch {
    return undefined;
  }
}

/** Confluence page links among `links` (IDs in order, once each); other links are ignored. */
export function confluencePageLinks(links: readonly string[]): { pageId: string; origin?: string }[] {
  const pages: { pageId: string; origin?: string }[] = [];
  for (const link of links) {
    if (!/\/wiki\//.test(link)) continue;
    const pageId = pageIdFrom(link);
    if (!pageId || pages.some((p) => p.pageId === pageId)) continue;
    const origin = originOf(link);
    pages.push({ pageId, ...(origin ? { origin } : {}) });
  }
  return pages;
}
