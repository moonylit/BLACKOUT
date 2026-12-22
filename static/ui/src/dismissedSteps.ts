// Steps someone marked "Not this step" in an incident's panel, kept in their own browser so the
// steps stay hidden when the panel opens again. Only step IDs are kept, by incident ID: no
// incident text, and nothing leaves the browser or reaches BLACKOUT's storage.

/** The part of the Web Storage API this needs, so tests can pass their own. */
export type StepStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

const PREFIX = 'blackout:dismissed-steps:';
const STEP_ID = /^c[0-9a-f]{12}$/;
/** More than an incident yields; a guard against a damaged entry. */
const MAX_STEPS = 100;

/** The browser's storage, or none where the frame blocks it (the panel then forgets on close). */
export function browserStore(): StepStore | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** The steps of this incident that were dismissed before, out of those it has now. */
export function loadDismissed(
  store: StepStore | undefined,
  issueId: string,
  current: readonly string[],
): ReadonlySet<string> {
  if (!store) return new Set();
  try {
    const parsed: unknown = JSON.parse(store.getItem(PREFIX + issueId) ?? '[]');
    if (!Array.isArray(parsed)) return new Set();
    const now = new Set(current);
    return new Set(parsed.filter((id): id is string => typeof id === 'string' && now.has(id)));
  } catch {
    return new Set();
  }
}

/**
 * Keeps the dismissed steps of this incident; an empty set removes the entry. Steps the incident
 * no longer has are dropped, so an entry never outgrows the incident.
 */
export function saveDismissed(
  store: StepStore | undefined,
  issueId: string,
  dismissed: ReadonlySet<string>,
  current: readonly string[],
): void {
  if (!store) return;
  const now = new Set(current);
  const ids = [...dismissed].filter((id) => STEP_ID.test(id) && now.has(id)).slice(0, MAX_STEPS);
  try {
    if (ids.length === 0) store.removeItem(PREFIX + issueId);
    else store.setItem(PREFIX + issueId, JSON.stringify(ids));
  } catch {
    // Storage full or blocked: the steps stay hidden until the panel closes.
  }
}
