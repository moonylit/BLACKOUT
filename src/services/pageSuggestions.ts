import { checkKey, coversProposal } from '../domain/incidents';
import type { PageStepSuggestion, PageSuggestions } from '../domain/records';
import type { Assertion } from '../domain/schemas';
import { pageState, type AuthoringDeps } from './authoring';
import type { PageAccess, PageReader } from './confluence';
import { isTransientStatus, ServiceError, TransientError } from './errors';
import { normalise } from '../engine/adf';
import { extractPageSteps } from './extraction';
import { approvedRevisions, coveredByApproved } from './preview';

// Tests suggested from the runbook page itself (D-041). The page is read as the signed-in editor,
// so they see suggestions only from text Confluence shows them; nothing is saved until they save
// a suggestion as a draft, which then goes through the usual approval.

const MAX_TITLE = 120;
const MAX_PROCEDURE = 300;

const clip = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};
const capital = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);
/** "Drain the queue" reads "drain the queue" mid-sentence; "DNS" stays as written. */
const midSentence = (text: string): string =>
  /^[A-Z][a-z]/.test(text) ? text.charAt(0).toLowerCase() + text.slice(1) : text;

/** A short title naming the step the test keeps. */
export function suggestedTitle(a: Assertion): string {
  switch (a.kind) {
    case 'action':
      return clip(capital(a.phrase), MAX_TITLE);
    case 'command':
      return clip(`Run ${a.command}`, MAX_TITLE);
    case 'absent':
      return clip(`Never ${a.match.kind === 'action' ? a.match.phrase : a.match.command}`, MAX_TITLE);
    default:
      return 'Recovery step';
  }
}

/** One sentence saying what the runbook must keep. */
function procedureOf(a: Assertion): string {
  switch (a.kind) {
    case 'action':
      return clip(`The runbook tells the responder to ${midSentence(a.phrase)}.`, MAX_PROCEDURE);
    case 'command':
      return clip(`The runbook gives the command ${a.command}.`, MAX_PROCEDURE);
    case 'absent':
      return clip(
        `The runbook never tells the responder to ${a.match.kind === 'action' ? midSentence(a.match.phrase) : a.match.command}.`,
        MAX_PROCEDURE,
      );
    default:
      return 'The runbook keeps this recovery step.';
  }
}

/** Suggestions from the page as the editor sees it now, marking steps a test already checks. */
export async function suggestPageTests(
  deps: AuthoringDeps,
  access: PageAccess,
  reader: PageReader,
  pageId: string,
): Promise<PageSuggestions> {
  if (!(await access.canEdit(pageId))) {
    throw new ServiceError('FORBIDDEN', 'Only people who can edit this page can add tests to it.');
  }
  const read = await reader.read(pageId);
  if (!read.ok) {
    if (isTransientStatus(read.status)) throw new TransientError(read.status, read.retryAfterSeconds);
    throw new ServiceError('FORBIDDEN', 'You cannot view this page.');
  }
  const state = await pageState(deps, access, pageId);
  const existing = state.tests.flatMap((t) => [...(t.assertions ?? []), ...(t.draft?.assertions ?? [])]);
  const candidates = extractPageSteps(read.page.adf);
  // An approved test covers a step when it checks the same text, whatever kind of check it is.
  const approvedCover = coveredByApproved(
    normalise(read.page.adf),
    await approvedRevisions(deps.store, pageId),
    candidates.map((c) => c.proposal),
  );
  const steps: PageStepSuggestion[] = candidates.map((c, i) => {
    const key = checkKey(c.proposal);
    const covered =
      approvedCover[i] === true ||
      existing.some((e) => (key !== undefined && checkKey(e) === key) || coversProposal(e, c.proposal));
    return {
      id: c.id,
      excerpt: c.excerpt,
      test: {
        title: suggestedTitle(c.proposal),
        procedure: procedureOf(c.proposal),
        assertions: [{ ...c.proposal, id: 'step' }],
      },
      covered,
    };
  });
  return { pageVersion: read.page.version, steps };
}
