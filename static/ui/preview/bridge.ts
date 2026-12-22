import { setGlobalTheme } from '@atlaskit/tokens/set-global-theme';
import {
  COVERAGE_GAPS,
  FIXTURES,
  INCIDENTS,
  PAGE_ID,
  PAGE_SUGGESTIONS,
  incident,
  pageReport,
  preview,
  runbookList,
  restoreView,
  runHistory,
  type Fixture,
} from './fixtures';

// Stand-in for @forge/bridge in the preview harness only (vite.preview.config.ts aliases it).
// The URL picks the screen, fixture and theme: ?screen=byline&fixture=regression&theme=dark

const params = new URLSearchParams(window.location.search);
const pick = <T extends string>(name: string, options: readonly T[], fallback: T): T => {
  const value = params.get(name) as T | null;
  return value && options.includes(value) ? value : fallback;
};

const SCREENS = ['byline', 'report', 'dashboard', 'incident'] as const;
const screen = pick('screen', SCREENS, 'byline');
const fixture: Fixture = pick('fixture', FIXTURES, 'passing');
const theme = pick('theme', ['light', 'dark'] as const, 'light');

const MODULE: Record<(typeof SCREENS)[number], string> = {
  byline: 'confluence:contentBylineItem',
  report: 'confluence:globalPage',
  dashboard: 'confluence:globalPage',
  incident: 'jira:issuePanel',
};

const LATENCY_MS = 120;
const later = <T>(value: T): Promise<T> =>
  new Promise((resolve) => {
    setTimeout(() => {
      resolve(value);
    }, LATENCY_MS);
  });

const ok = (data: unknown) => later({ ok: true, data });
const failed = {
  ok: false,
  error: { code: 'UNAVAILABLE', message: 'BLACKOUT could not read this runbook. Try again in a moment.' },
};

const RESOLVERS: Record<string, (payload: Record<string, unknown> | undefined) => unknown> = {
  getPageState: () => pageReport(fixture),
  getRunbookReport: () => pageReport(fixture === 'empty' ? 'notsetup' : fixture),
  getRunHistory: (payload) => runHistory(typeof payload?.pageId === 'string' ? payload.pageId : ''),
  listRunbooks: () => runbookList(fixture),
  getIncident: () => incident(fixture),
  listIncidents: () => INCIDENTS,
  listCoverageGaps: () => COVERAGE_GAPS,
  suggestPageTests: () => PAGE_SUGGESTIONS,
  previewChecks: (payload) => preview(payload),
  getRestoreView: (payload) => restoreView(typeof payload?.pageId === 'string' ? payload.pageId : PAGE_ID),
  runNow: () => ({ kind: 'EXISTING' }),
  createTest: () => ({ testId: 't9q4r7m2', pageId: PAGE_ID }),
  createIncidentTest: () => ({ testId: 't9q4r7m2', pageId: PAGE_ID }),
  approveTest: () => ({ pageId: PAGE_ID }),
  retireTest: () => ({ pageId: PAGE_ID }),
  createRemediation: () => ({ status: 'OPEN', issueKey: 'BLK-42' }),
  createDemoIncidents: () => ({ created: [], existing: 2, unresolved: [] }),
};

export function invoke(name: string, payload?: Record<string, unknown>): Promise<unknown> {
  if (name === 'getAppInfo') return later({ evaluatorVersion: '2.1.0' });
  if (fixture === 'loading') return new Promise(() => undefined);
  if (fixture === 'error') return later(failed);
  const resolver = RESOLVERS[name];
  return resolver ? ok(resolver(payload)) : later(failed);
}

type Listener = (update: { location: { pathname: string } }) => void;

function memoryHistory(initial: string) {
  const listeners = new Set<Listener>();
  const history = {
    location: { pathname: initial },
    push(path: string) {
      history.location = { pathname: path };
      for (const listener of listeners) listener({ location: history.location });
    },
    listen(listener: Listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  return history;
}

export const view = {
  theme: {
    enable: async () => {
      document.documentElement.setAttribute('data-color-mode', theme);
      await setGlobalTheme({ colorMode: theme });
    },
  },
  getContext: () => later({ extension: { type: MODULE[screen] } }),
  createHistory: () => Promise.resolve(memoryHistory(screen === 'report' ? `/runbook/${PAGE_ID}` : '/')),
};

const note = (what: string) => {
  // The harness has no host product: navigation is reported, not performed.
  document.title = `BLACKOUT preview: ${what}`;
  return Promise.resolve();
};

export const router = {
  open: (url: string) => note(`open ${url}`),
  navigate: (to: unknown) => note(`navigate ${typeof to === 'string' ? to : JSON.stringify(to)}`),
};

export const NavigationTarget = { Module: 'module' } as const;

export const rovo = {
  isEnabled: () => Promise.resolve(params.get('rovo') !== 'off'),
  open: (options: { prompt?: string }) => note(`Rovo: ${options.prompt ?? ''}`),
};
