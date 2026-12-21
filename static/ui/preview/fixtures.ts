import type { Candidate, IncidentListItem, IncidentView } from '../../../src/domain/incidents';
import type {
  ChecksPreview,
  CoverageGaps,
  PageReport,
  PageState,
  PageSuggestions,
  ResultView,
  RestoreView,
  RunbookListItem,
  RunHistory,
  RunSummaryView,
  TestView,
} from '../../../src/domain/records';
import type { Assertion, ReasonCode } from '../../../src/domain/schemas';

// Resolver responses for the preview harness, typed with the same view types the resolvers
// return. Content is a fictional payments runbook; nothing here comes from a real site.

export const FIXTURES = [
  'passing',
  'regression',
  'remediation',
  'recovered',
  'episodes',
  'gap',
  'pending',
  'notsetup',
  'loading',
  'empty',
  'error',
] as const;
export type Fixture = (typeof FIXTURES)[number];

export const PAGE_ID = '4096002';
const RESTART = 'kubectl rollout restart deploy/payments';

const ASSERTIONS: Record<string, Assertion> = {
  drain: {
    id: 'drain',
    kind: 'action',
    phrase: 'drain the payment queue',
    aliases: ['flush the payment queue'],
  },
  restart: { id: 'restart', kind: 'command', command: RESTART, allowExtraArgs: false, allowProse: false },
  refunds: {
    id: 'refunds',
    kind: 'threshold',
    subject: 'refunds per batch',
    comparator: '<=',
    value: 50000,
    unit: 'INR',
  },
  flag: { id: 'flag', kind: 'configKey', key: 'checkout.enabled', value: 'false' },
  noforce: {
    id: 'noforce',
    kind: 'absent',
    match: { kind: 'action', phrase: 'force delete the payment pods', aliases: [] },
  },
  notify: { id: 'notify', kind: 'action', phrase: 'page the payments on-call', aliases: [] },
  verify: { id: 'verify', kind: 'action', phrase: 'confirm the capture success rate recovers', aliases: [] },
};

interface TestSpec {
  readonly testId: string;
  readonly title: string;
  readonly procedure: string;
  readonly check: keyof typeof ASSERTIONS;
  readonly section: string;
  readonly snippet: string;
  readonly sources?: readonly string[];
}

const TESTS: readonly TestSpec[] = [
  {
    testId: 'tc-drain',
    title: 'Drain the payment queue',
    procedure: 'Drain the payment queue before any restart so no captures are lost.',
    check: 'drain',
    section: 'Recovery › Stop the bleed',
    snippet: 'Drain the payment queue and wait until the backlog reads 0.',
    sources: ['BLK-31'],
  },
  {
    testId: 'tc-restart',
    title: 'Restart the payments deployment',
    procedure: `Restart the payments deployment with ${RESTART}.`,
    check: 'restart',
    section: 'Recovery › Restart',
    snippet: RESTART,
    sources: ['BLK-31'],
  },
  {
    testId: 'tc-refunds',
    title: 'Keep refund batches under the limit',
    procedure: 'Process refunds in batches of at most 50,000 INR until reconciliation completes.',
    check: 'refunds',
    section: 'Recovery › Refunds',
    snippet: 'Keep refunds per batch at or below 50,000 INR.',
  },
  {
    testId: 'tc-flag',
    title: 'Disable checkout while recovering',
    procedure: 'Set checkout.enabled to false until captures succeed again.',
    check: 'flag',
    section: 'Recovery › Stop the bleed',
    snippet: 'checkout.enabled = false',
  },
  {
    testId: 'tc-noforce',
    title: 'Never force-delete payment pods',
    procedure: 'The runbook must not instruct force-deleting payment pods.',
    check: 'noforce',
    section: 'Recovery',
    snippet: '',
  },
  {
    testId: 'tc-notify',
    title: 'Page the payments on-call',
    procedure: 'Page the payments on-call before starting recovery.',
    check: 'notify',
    section: 'Escalation',
    snippet: 'Page the payments on-call from the incident channel.',
    sources: ['BLK-34'],
  },
  {
    testId: 'tc-verify',
    title: 'Confirm captures recover',
    procedure: 'Confirm the capture success rate recovers above 99% for 15 minutes.',
    check: 'verify',
    section: 'Verification',
    snippet: 'Confirm the capture success rate recovers and holds for 15 minutes.',
  },
];

const assertionOf = (spec: TestSpec): Assertion => ASSERTIONS[spec.check] as Assertion;

function testView(spec: TestSpec): TestView {
  return {
    testId: spec.testId,
    title: spec.title,
    severity: spec.testId === 'tc-drain' ? 'CRITICAL' : 'HIGH',
    status: 'APPROVED',
    revision: 1,
    procedure: spec.procedure,
    assertions: [assertionOf(spec)],
    ...(spec.sources ? { sources: spec.sources } : {}),
  };
}

const DRAFT: TestView = {
  testId: 't8c2k1x9',
  title: 'Recovery: verify webhook replay',
  severity: 'HIGH',
  status: 'DRAFT',
  revision: 0,
  sources: ['BLK-31'],
  draft: {
    procedure: 'Replay failed payment webhooks after the restart.',
    assertions: [{ id: 'replay', kind: 'action', phrase: 'replay failed payment webhooks', aliases: [] }],
    createdAt: '2026-12-14T16:20:00.000Z',
    sourceCount: 1,
  },
};

interface Outcome {
  readonly outcome: ResultView['outcome'];
  readonly reason: ReasonCode;
  readonly transition: ResultView['transition'];
  readonly lastPassingVersion?: number;
  readonly attributionVersion?: number;
  readonly remediation?: ResultView['remediation'];
}

const PASS: Outcome = {
  outcome: 'PASS',
  reason: 'MATCHED',
  transition: 'STILL_PASSING',
  lastPassingVersion: 9,
};

function resultOf(spec: TestSpec, o: Outcome, current: boolean): ResultView {
  const a = assertionOf(spec);
  const reason: ReasonCode = o.outcome === 'PASS' && a.kind === 'absent' ? 'ABSENT_OK' : o.reason;
  const evidence = current && o.outcome === 'PASS' && spec.snippet !== '';
  return {
    testId: spec.testId,
    revision: 1,
    outcome: o.outcome,
    transition: o.transition,
    method: 'DETERMINISTIC',
    explanation:
      o.outcome === 'PASS'
        ? 'Every check passed on this version.'
        : `The check "${a.id}" failed: the runbook no longer contains this step.`,
    assertions: [
      {
        id: a.id,
        outcome: o.outcome,
        reason,
        matched: evidence
          ? [{ blockId: `b-${spec.testId}`, section: spec.section, snippet: spec.snippet }]
          : [],
        negated: [],
        matchCount: evidence ? 1 : 0,
      },
    ],
    ...(o.lastPassingVersion !== undefined ? { lastPassingVersion: o.lastPassingVersion } : {}),
    ...(o.attributionVersion !== undefined
      ? { attribution: { status: 'VERIFIED' as const, version: o.attributionVersion } }
      : {}),
    ...(o.remediation ? { remediation: o.remediation } : {}),
  };
}

function summaryOf(results: readonly ResultView[]): RunSummaryView['summary'] {
  const count = (o: ResultView['outcome']) => results.filter((r) => r.outcome === o).length;
  return {
    pass: count('PASS'),
    fail: count('FAIL'),
    review: count('REVIEW_REQUIRED'),
    total: results.length,
    regressions: results.filter((r) => r.transition === 'REGRESSED').length,
    fixed: results.filter((r) => r.transition === 'FIXED').length,
  };
}

const at = (version: number): string =>
  new Date(Date.UTC(2026, 11, 3 + version, 9 + (version % 5), 14 + version)).toISOString();

function historyEntry(
  version: number,
  failing: readonly string[],
  extra: Partial<RunSummaryView> = {},
): RunSummaryView {
  const total = version < 4 ? 5 : 7;
  return {
    pageVersion: version,
    finishedAt: at(version),
    trigger: version === 6 ? 'RUN_NOW' : 'EVENT',
    summary: {
      pass: total - failing.length,
      fail: failing.length,
      review: 0,
      total,
      regressions: 0,
      fixed: 0,
    },
    gaps: 0,
    regressed: [],
    fixed: [],
    failing,
    ...extra,
  };
}

interface Scenario {
  readonly version: number;
  readonly current: boolean;
  readonly outcomes: Readonly<Record<string, Outcome>>;
  readonly history: readonly RunSummaryView[];
  readonly remediations: RunHistory['remediations'];
  readonly drafts: boolean;
}

const steady = (to: number): RunSummaryView[] =>
  Array.from({ length: to - 1 }, (_, i) => historyEntry(i + 1, []));

const REGRESSED: Outcome = {
  outcome: 'FAIL',
  reason: 'NOT_FOUND',
  transition: 'REGRESSED',
  lastPassingVersion: 8,
  attributionVersion: 9,
};

const SCENARIOS: Partial<Record<Fixture, Scenario>> = {
  passing: {
    version: 9,
    current: true,
    outcomes: {},
    history: [...steady(9), historyEntry(9, [])],
    remediations: { open: 0, pending: 0, resolved: 1 },
    drafts: true,
  },
  regression: {
    version: 9,
    current: true,
    outcomes: { 'tc-drain': REGRESSED },
    history: [
      ...steady(9),
      historyEntry(9, ['tc-drain'], {
        regressed: ['tc-drain'],
        summary: { pass: 6, fail: 1, review: 0, total: 7, regressions: 1, fixed: 0 },
      }),
    ],
    remediations: { open: 0, pending: 0, resolved: 0 },
    drafts: true,
  },
  remediation: {
    version: 9,
    current: true,
    outcomes: {
      'tc-drain': { ...REGRESSED, remediation: { status: 'OPEN', issueKey: 'BLK-42', pageVersion: 9 } },
    },
    history: [
      ...steady(9),
      historyEntry(9, ['tc-drain'], {
        regressed: ['tc-drain'],
        summary: { pass: 6, fail: 1, review: 0, total: 7, regressions: 1, fixed: 0 },
      }),
    ],
    remediations: { open: 1, pending: 0, resolved: 0 },
    drafts: false,
  },
  recovered: {
    version: 10,
    current: true,
    outcomes: {
      'tc-drain': {
        outcome: 'PASS',
        reason: 'MATCHED',
        transition: 'FIXED',
        lastPassingVersion: 10,
        remediation: { status: 'RESOLVED', issueKey: 'BLK-42', pageVersion: 9, resolvedVersion: 10 },
      },
    },
    history: [
      ...steady(9),
      historyEntry(9, ['tc-drain'], {
        regressed: ['tc-drain'],
        summary: { pass: 6, fail: 1, review: 0, total: 7, regressions: 1, fixed: 0 },
      }),
      historyEntry(10, [], {
        fixed: ['tc-drain'],
        summary: { pass: 7, fail: 0, review: 0, total: 7, regressions: 0, fixed: 1 },
      }),
    ],
    remediations: { open: 0, pending: 0, resolved: 1 },
    drafts: false,
  },
  // Two episodes: BLK-7 belongs to v6–v7; the v9–v11 regression recovered without a ticket.
  episodes: {
    version: 11,
    current: true,
    outcomes: {
      'tc-drain': {
        outcome: 'PASS',
        reason: 'MATCHED',
        transition: 'FIXED',
        lastPassingVersion: 11,
        remediation: { status: 'RESOLVED', issueKey: 'BLK-7', pageVersion: 6, resolvedVersion: 7 },
      },
    },
    history: [
      ...steady(6).slice(1),
      historyEntry(6, ['tc-drain'], { regressed: ['tc-drain'] }),
      historyEntry(7, [], { fixed: ['tc-drain'] }),
      historyEntry(8, []),
      historyEntry(9, ['tc-drain'], { regressed: ['tc-drain'] }),
      historyEntry(10, ['tc-drain']),
      historyEntry(11, [], { fixed: ['tc-drain'] }),
    ],
    remediations: { open: 0, pending: 0, resolved: 1 },
    drafts: false,
  },
  gap: {
    version: 9,
    current: true,
    outcomes: { 'tc-notify': { outcome: 'FAIL', reason: 'NOT_FOUND', transition: 'NEW' } },
    history: [...steady(8), historyEntry(8, []), historyEntry(9, ['tc-notify'], { gaps: 1 })],
    remediations: { open: 0, pending: 0, resolved: 0 },
    drafts: true,
  },
  pending: {
    version: 9,
    current: false,
    outcomes: {},
    history: [...steady(9), historyEntry(9, [])],
    remediations: { open: 0, pending: 0, resolved: 0 },
    drafts: false,
  },
};

export function pageReport(fixture: Fixture): PageReport {
  const scenario = SCENARIOS[fixture];
  if (!scenario) {
    const state: PageState = { pageId: PAGE_ID, canEdit: true, tests: [], evaluatorVersion: '2.1.0' };
    return {
      state,
      history: { pageId: PAGE_ID, versions: [], remediations: { open: 0, pending: 0, resolved: 0 } },
    };
  }
  const results = TESTS.map((spec) =>
    resultOf(spec, scenario.outcomes[spec.testId] ?? PASS, scenario.current),
  );
  const summary = summaryOf(results);
  const state: PageState = {
    pageId: PAGE_ID,
    canEdit: true,
    runbook: {
      status: 'ACTIVE',
      title: 'Payments recovery',
      health: { pass: summary.pass, fail: summary.fail, review: summary.review, total: summary.total },
    },
    latestRun: {
      pageVersion: scenario.version,
      trigger: 'EVENT',
      finishedAt: at(scenario.version),
      summary,
      warnings: [],
      evaluatorVersion: '2.1.0',
      results,
      current: scenario.current,
    },
    tests: [...TESTS.map(testView), ...(scenario.drafts ? [DRAFT] : [])],
    evaluatorVersion: '2.1.0',
  };
  return {
    state,
    history: { pageId: PAGE_ID, versions: scenario.history, remediations: scenario.remediations },
  };
}

const RUNBOOKS: readonly (RunbookListItem & { readonly fixture: Fixture })[] = [
  {
    pageId: PAGE_ID,
    title: 'Payments recovery',
    status: 'ACTIVE',
    health: { pass: 6, fail: 1, review: 0, total: 7 },
    fixture: 'regression',
  },
  {
    pageId: '4096101',
    title: 'Primary database failover',
    status: 'ACTIVE',
    health: { pass: 9, fail: 0, review: 0, total: 9 },
    fixture: 'passing',
  },
  {
    pageId: '4096154',
    title: 'Search index rebuild after schema change',
    status: 'ACTIVE',
    health: { pass: 4, fail: 1, review: 0, total: 5 },
    fixture: 'gap',
  },
  {
    pageId: '4096188',
    title: 'Card network timeout: fail over to the secondary acquirer',
    status: 'ACTIVE',
    health: { pass: 7, fail: 0, review: 0, total: 7 },
    fixture: 'recovered',
  },
  {
    pageId: '4096230',
    title: 'CDN cache purge',
    status: 'ORPHANED',
    health: { pass: 0, fail: 0, review: 0, total: 0 },
    fixture: 'notsetup',
  },
];

export function runbookList(fixture: Fixture): RunbookListItem[] {
  if (fixture === 'empty') return [];
  return RUNBOOKS.map((r) => ({ pageId: r.pageId, title: r.title, status: r.status, health: r.health }));
}

export function runHistory(pageId: string): RunHistory {
  const fixture = RUNBOOKS.find((r) => r.pageId === pageId)?.fixture ?? 'notsetup';
  return { ...pageReport(fixture).history, pageId };
}

const CANDIDATES: readonly Candidate[] = [
  {
    id: 'description:0',
    field: 'description',
    excerpt: 'Drained the payment queue first so no captures were lost during the restart.',
    proposal: { id: 'c1', kind: 'action', phrase: 'drain the payment queue', aliases: [] },
  },
  {
    id: 'description:1',
    field: 'description',
    excerpt: `Restarted the deployment: ${RESTART}`,
    proposal: { id: 'c2', kind: 'command', command: RESTART, allowExtraArgs: false, allowProse: false },
  },
  {
    id: 'comment:10422:0',
    field: 'comment',
    commentId: '10422',
    excerpt: 'Recovery: kept refunds per batch at or below 50000 INR until reconciliation finished.',
    proposal: {
      id: 'c3',
      kind: 'threshold',
      subject: 'refunds per batch',
      comparator: '<=',
      value: 50000,
      unit: 'INR',
    },
  },
  {
    id: 'comment:10431:0',
    field: 'comment',
    commentId: '10431',
    excerpt: 'Recovery: replayed failed payment webhooks from the dead-letter queue.',
    proposal: { id: 'c4', kind: 'action', phrase: 'replay failed payment webhooks', aliases: [] },
  },
];

export function incident(fixture: Fixture): IncidentView {
  return {
    issueId: '10031',
    issueKey: 'BLK-31',
    summary: 'Payments outage: checkout returned 502 for 23 minutes',
    status: 'Done',
    resolved: fixture !== 'pending',
    candidates: fixture === 'empty' || fixture === 'pending' ? [] : CANDIDATES,
    savedSteps: [],
    tests:
      fixture === 'empty'
        ? []
        : [
            {
              testId: 'tc-drain',
              pageId: PAGE_ID,
              title: 'Drain the payment queue',
              pageTitle: 'Payments recovery',
              status: 'APPROVED',
            },
            {
              testId: 'tc-restart',
              pageId: PAGE_ID,
              title: 'Restart the payments deployment',
              pageTitle: 'Payments recovery',
              status: 'APPROVED',
            },
            {
              testId: 't8c2k1x9',
              pageId: PAGE_ID,
              title: 'Recovery: verify webhook replay',
              pageTitle: 'Payments recovery',
              status: 'DRAFT',
            },
          ],
  };
}

export const INCIDENTS: readonly IncidentListItem[] = [
  {
    issueKey: 'BLK-31',
    issueId: '10031',
    summary: 'Payments outage: checkout returned 502 for 23 minutes',
    resolvedAt: '2026-12-12T11:02:00.000Z',
    tests: { approved: 2, drafts: 1 },
  },
  {
    issueKey: 'BLK-34',
    summary: 'Refund batch exceeded limit during reconciliation',
    resolvedAt: '2026-12-13T08:40:00.000Z',
  },
];

/** Runbook pages without tests in the fixture runbooks' space. */
export const COVERAGE_GAPS: CoverageGaps = {
  spaces: 1,
  pages: [
    { pageId: '4096101', title: 'Card network failover', reason: 'TITLE' },
    { pageId: '4096102', title: 'Ledger replay', reason: 'UNDER_RUNBOOKS' },
  ],
  truncated: false,
};

/** Steps suggested from the fixture runbook page; the drain step is already tested. */
export const PAGE_SUGGESTIONS: PageSuggestions = {
  pageVersion: 9,
  steps: [
    {
      id: 'c1a2b3c4d5e6f',
      excerpt: 'Drain the payment queue so no new transactions are accepted.',
      test: {
        title: 'Drain the payment queue so no new transactions are accepted',
        procedure:
          'The runbook tells the responder to drain the payment queue so no new transactions are accepted.',
        assertions: [
          {
            id: 'step',
            kind: 'action',
            phrase: 'Drain the payment queue so no new transactions are accepted',
            aliases: [],
          },
        ],
      },
      covered: true,
    },
    {
      id: 'c2b3c4d5e6f7a',
      excerpt: 'Promote the replica.',
      test: {
        title: 'Promote the replica',
        procedure: 'The runbook tells the responder to promote the replica.',
        assertions: [{ id: 'step', kind: 'action', phrase: 'Promote the replica', aliases: [] }],
      },
      covered: false,
    },
  ],
};

/** A preview: phrases the fictional page contains pass, anything else is not found. */
export function preview(input: unknown): ChecksPreview {
  const assertions = (input as { assertions?: Assertion[] } | undefined)?.assertions ?? [];
  const known = JSON.stringify(Object.values(ASSERTIONS));
  const checks = assertions.map((a) => {
    const text = JSON.stringify(a.kind === 'action' ? a.phrase : a.kind === 'command' ? a.command : a.id);
    const found = a.kind !== 'order' && known.includes(text.slice(1, -1));
    return {
      id: a.id,
      outcome: found ? ('PASS' as const) : ('FAIL' as const),
      reason: found ? ('MATCHED' as const) : ('NOT_FOUND' as const),
    };
  });
  return { pageVersion: 9, outcome: checks.every((c) => c.outcome === 'PASS') ? 'PASS' : 'FAIL', checks };
}

/** The restore view of the regression fixture: the drain step as v8 had it, missing from v9. */
export function restoreView(pageId: string): RestoreView {
  return {
    status: 'READY',
    pageId,
    lastPassingVersion: 8,
    currentVersion: 9,
    checks: [
      {
        id: 'drain',
        passages: [
          {
            section: 'Recovery › Stop the bleed',
            kind: 'listItem',
            text: 'Drain the payment queue and wait until the backlog reads 0.',
            truncated: false,
            presentNow: false,
          },
        ],
      },
    ],
  };
}
