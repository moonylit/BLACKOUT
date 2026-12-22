import { router } from '@forge/bridge';
import { useEffect, useMemo, useState } from 'react';
import type { IncidentListItem } from '../../../src/domain/incidents';
import type { CoverageGaps, RunbookListItem, RunHistory, RunSummaryView } from '../../../src/domain/records';
import { call, messageOf } from './api';
import { download, fileName, toCsv } from './exportFile';
import { matchesQuery } from './search';
import { overviewCounts } from './report/model';
import { openRunbook } from './report/navigation';
import { EmptyState, Skeleton } from './ui/EmptyState';
import { PanelShell } from './ui/PanelShell';
import { StatusLight } from './ui/StatusLight';
import { STATUS_LABEL, timeLabel, versionStatus, type Status } from './ui/status';
import { VersionDots } from './ui/VersionDots';

// Global page: every runbook the user can view, like a CI dashboard, with the recent runs, and
// the resolved incidents tests can be made from. Columns show only what the resolvers return.

/** What the incident list says about the tests already made from an incident. */
function testsMark(tests: IncidentListItem['tests']): string | undefined {
  if (!tests) return undefined;
  const parts = [
    tests.approved > 0 ? `${String(tests.approved)} approved` : '',
    tests.drafts > 0 ? `${String(tests.drafts)} draft${tests.drafts === 1 ? '' : 's'}` : '',
  ].filter((p) => p !== '');
  const total = tests.approved + tests.drafts;
  return `${String(total)} test${total === 1 ? '' : 's'}: ${parts.join(', ')}`;
}

/** Resolved incidents of a project, opened in Jira to make tests from them. */
function Incidents({ query }: { readonly query: string }) {
  const [projectKey, setProjectKey] = useState('');
  const [items, setItems] = useState<IncidentListItem[] | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setMessage(null);
    try {
      await work();
    } catch (e) {
      setMessage(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const list = () =>
    run(async () => {
      setItems(await call<IncidentListItem[]>('listIncidents', { projectKey }));
    });
  return (
    <section className="bk-section" aria-labelledby="bk-incidents">
      <h2 id="bk-incidents" className="bk-heading">
        Create tests from incidents
      </h2>
      <p className="bk-plain">
        Open a resolved incident and use the BLACKOUT panel to turn its recovery steps into tests.
      </p>
      <div className="bk-toolbar">
        <label className="bk-field bk-field--short">
          Jira project key
          <input
            value={projectKey}
            className="bk-mono"
            onChange={(e) => {
              setProjectKey(e.target.value.toUpperCase());
            }}
          />
        </label>
        <button type="button" disabled={busy || !projectKey.trim()} onClick={() => void list()}>
          Show incidents
        </button>
      </div>
      {message && (
        <p role="status" className="bk-muted">
          {message}
        </p>
      )}
      {items &&
        (items.length === 0 ? (
          <p className="bk-muted">No resolved incidents in {projectKey}.</p>
        ) : (
          <ul className="bk-checks">
            {items.filter((i) => matchesQuery(query, i.issueKey, i.summary)).length === 0 && (
              <li className="bk-muted">No incidents match the search.</li>
            )}
            {items
              .filter((i) => matchesQuery(query, i.issueKey, i.summary))
              .map((i) => (
                <li key={i.issueKey} className="bk-check">
                  <div className="bk-check__head">
                    <button
                      type="button"
                      className="bk-chip bk-chip--neutral bk-chip--link"
                      onClick={() => {
                        void router.open(`/browse/${i.issueKey}`);
                      }}
                    >
                      <code>{i.issueKey}</code>
                    </button>
                    <span className="bk-check__title">{i.summary}</span>
                    {i.tests ? (
                      <span
                        className={`bk-chip ${i.tests.approved > 0 ? 'bk-chip--pass' : 'bk-chip--neutral'}`}
                      >
                        {testsMark(i.tests)}
                      </span>
                    ) : (
                      <span className="bk-check__note">no tests yet</span>
                    )}
                    {i.resolvedAt && (
                      <span className="bk-check__note">resolved {timeLabel(i.resolvedAt)}</span>
                    )}
                  </div>
                </li>
              ))}
          </ul>
        ))}
    </section>
  );
}

type Tab = 'all' | 'failing' | 'gaps' | 'unset';
const TABS: readonly { readonly id: Tab; readonly label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'failing', label: 'Failing' },
  { id: 'gaps', label: 'Gaps' },
  { id: 'unset', label: 'No tests' },
];

const HISTORY_CONCURRENCY = 4;

/** Histories of the listed runbooks, a few at a time; a missing history just leaves dots out. */
function useHistories(items: readonly RunbookListItem[] | null): ReadonlyMap<string, RunHistory> {
  const [histories, setHistories] = useState<ReadonlyMap<string, RunHistory>>(new Map());
  useEffect(() => {
    if (!items) return undefined;
    let cancelled = false;
    const queue = items.filter((r) => r.health.total > 0).map((r) => r.pageId);
    const worker = async () => {
      for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
        const history = await call<RunHistory>('getRunHistory', { pageId: id }).catch(() => undefined);
        if (cancelled || !history) continue;
        setHistories((current) => new Map(current).set(history.pageId, history));
      }
    };
    void Promise.all(Array.from({ length: HISTORY_CONCURRENCY }, worker));
    return () => {
      cancelled = true;
    };
  }, [items]);
  return histories;
}

interface Row {
  readonly item: RunbookListItem;
  readonly latest?: RunSummaryView;
  readonly status: Status;
  readonly history?: RunHistory;
}

function statusOf(item: RunbookListItem, latest: RunSummaryView | undefined): Status {
  const h = item.health;
  if (h.total === 0) return (item.drafts ?? 0) > 0 ? 'pending' : 'none';
  if (item.status !== 'ACTIVE') return 'pending';
  if (latest) return versionStatus(latest);
  if (h.fail > 0) return 'fail';
  return h.review > 0 ? 'review' : 'pass';
}

function rowOf(item: RunbookListItem, history: RunHistory | undefined): Row {
  const latest = history?.versions.at(-1);
  return {
    item,
    status: statusOf(item, latest),
    ...(latest ? { latest } : {}),
    ...(history ? { history } : {}),
  };
}

const inTab = (row: Row, tab: Tab): boolean => {
  switch (tab) {
    case 'all':
      return true;
    case 'failing':
      return row.status === 'fail';
    case 'gaps':
      return (row.latest?.gaps ?? 0) > 0;
    case 'unset':
      return row.item.health.total === 0;
  }
};

function remediationText(history: RunHistory | undefined): string {
  if (!history) return '—';
  const r = history.remediations;
  const parts = [
    r.open > 0 ? `${String(r.open)} open` : '',
    r.pending > 0 ? `${String(r.pending)} pending` : '',
    r.resolved > 0 ? `${String(r.resolved)} resolved` : '',
  ].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(', ') : '—';
}

/** What changed in a run, by count; the tests themselves are named in the report. */
function changeText(v: RunSummaryView): string | undefined {
  const parts = [
    v.regressed.length > 0 ? `${String(v.regressed.length)} regressed` : '',
    v.fixed.length > 0 ? `${String(v.fixed.length)} recovered` : '',
  ].filter((p) => p !== '');
  return parts.length > 0 ? parts.join(', ') : undefined;
}

/** Why a runbook needs a look, from its latest run. */
function attentionText(latest: RunSummaryView | undefined): string | undefined {
  if (!latest) return undefined;
  const version = `v${String(latest.pageVersion)}`;
  const change = changeText(latest);
  if (change) return `${change} in ${version}`;
  const regressions = latest.summary.fail - latest.gaps;
  if (regressions > 0) return `${String(regressions)} still failing in ${version}`;
  return latest.gaps > 0 ? `${String(latest.gaps)} never passed` : undefined;
}

function RecentRuns({ rows }: { readonly rows: readonly Row[] }) {
  const runs = rows
    .flatMap((row) =>
      (row.history?.versions ?? []).map((v) => ({ v, title: row.item.title, pageId: row.item.pageId })),
    )
    .sort((a, b) => b.v.finishedAt.localeCompare(a.v.finishedAt))
    .slice(0, 12);
  if (runs.length === 0) return null;
  return (
    <section className="bk-section" aria-labelledby="bk-runs">
      <h2 id="bk-runs" className="bk-heading">
        Recent runs
      </h2>
      <ol className="bk-log">
        {runs.map(({ v, title, pageId }) => {
          const status = versionStatus(v);
          const change = changeText(v);
          return (
            <li key={`${pageId}-${String(v.pageVersion)}`} className={`bk-log__line bk-tone--${status}`}>
              <StatusLight status={status} label={STATUS_LABEL[status]} />
              <span className="bk-log__version">v{v.pageVersion}</span>
              <span className="bk-log__count">
                {v.summary.pass}/{v.summary.total}
              </span>
              <span className="bk-log__title">
                {title}
                {change && <span className="bk-log__note"> {change}</span>}
              </span>
              <time className="bk-log__time" dateTime={v.finishedAt}>
                {timeLabel(v.finishedAt)}
              </time>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

function RunbookRow({
  row,
  onOpen,
}: {
  readonly row: Row;
  readonly onOpen?: ((pageId: string) => void) | undefined;
}) {
  const { item, history, latest } = row;
  const attention = attentionText(latest);
  const drafts = item.health.total === 0 ? (item.drafts ?? 0) : 0;
  const label =
    item.status !== 'ACTIVE'
      ? 'Unreadable'
      : drafts > 0
        ? `${String(drafts)} draft${drafts === 1 ? '' : 's'} to approve`
        : STATUS_LABEL[row.status];
  return (
    <tr>
      <td>
        {onOpen && item.health.total > 0 ? (
          <button
            type="button"
            className="bk-row-link"
            onClick={() => {
              onOpen(item.pageId);
            }}
          >
            {item.title}
          </button>
        ) : drafts > 0 ? (
          // Drafts are approved on the runbook itself, from its BLACKOUT byline.
          <button
            type="button"
            className="bk-row-link"
            onClick={() => {
              openRunbook(item.pageId);
            }}
          >
            {item.title}
          </button>
        ) : (
          <span>{item.title}</span>
        )}
        {attention && <span className="bk-muted">{attention}</span>}
      </td>
      <td className="bk-nowrap">
        <StatusLight status={row.status} label={label} />
      </td>
      <td className="bk-mono bk-nowrap">
        {item.health.total > 0 ? `${String(item.health.pass)}/${String(item.health.total)}` : '—'}
      </td>
      <td>
        {history ? (
          <VersionDots
            versions={history.versions.map((v) => ({ version: v.pageVersion, status: versionStatus(v) }))}
          />
        ) : (
          <span className="bk-muted">—</span>
        )}
      </td>
      <td className="bk-nowrap">{remediationText(history)}</td>
      <td className="bk-nowrap bk-muted">
        {latest ? <time dateTime={latest.finishedAt}>{timeLabel(latest.finishedAt)}</time> : '—'}
      </td>
    </tr>
  );
}

const REASON_TEXT = { TITLE: 'title', UNDER_RUNBOOKS: 'under a Runbooks page' } as const;

/**
 * Runbook pages BLACKOUT does not watch yet, in the spaces of the runbooks the user can view
 * (D-041). Pages count by their title or by sitting under a Runbooks page.
 */
function Unprotected({ query }: { readonly query: string }) {
  const [gaps, setGaps] = useState<CoverageGaps | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = () => {
    setError(null);
    call<CoverageGaps>('listCoverageGaps')
      .then(setGaps)
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  };
  useEffect(load, []);
  if (error) {
    return (
      <section className="bk-section" aria-labelledby="bk-unprotected">
        <h2 id="bk-unprotected" className="bk-heading">
          Runbooks without tests
        </h2>
        <p role="status" className="bk-muted">
          {error}{' '}
          <button type="button" className="bk-button--subtle" onClick={load}>
            Try again
          </button>
        </p>
      </section>
    );
  }
  if (!gaps || gaps.spaces === 0) return null;
  const shown = gaps.pages.filter((p) => matchesQuery(query, p.title));
  return (
    <section className="bk-section" aria-labelledby="bk-unprotected">
      <h2 id="bk-unprotected" className="bk-heading">
        Runbooks without tests <span className="bk-tab__count">{gaps.pages.length}</span>
      </h2>
      <p className="bk-plain">
        Pages in the {gaps.spaces === 1 ? 'space' : `${String(gaps.spaces)} spaces`} of your BLACKOUT runbooks
        whose title says runbook, playbook, recovery, failover or rollback, or that sit under a Runbooks page.
        Nothing checks them yet: open one and write its first test from the BLACKOUT byline.
      </p>
      {gaps.pages.length === 0 ? (
        <p className="bk-muted">Every runbook page found in these spaces has BLACKOUT tests.</p>
      ) : shown.length === 0 ? (
        <p className="bk-muted">No runbooks without tests match the search.</p>
      ) : (
        <ul className="bk-checks">
          {shown.map((p) => (
            <li key={p.pageId} className="bk-check">
              <div className="bk-check__head">
                <StatusLight status="none" label="No tests" />
                <button
                  type="button"
                  className="bk-row-link"
                  onClick={() => {
                    void router.open(`/wiki/pages/viewpage.action?pageId=${p.pageId}`);
                  }}
                >
                  {p.title}
                </button>
                <span className="bk-check__note">by {REASON_TEXT[p.reason]}</span>
              </div>
            </li>
          ))}
        </ul>
      )}
      {gaps.truncated && (
        <p className="bk-muted">Only part of these spaces was checked; very large spaces are read in part.</p>
      )}
    </section>
  );
}

/** The runbook table as a CSV file: what the table shows, one row per runbook. */
function exportRunbooks(rows: readonly Row[]): void {
  const csv = toCsv(
    [
      'Runbook',
      'Page ID',
      'Status',
      'Tests passing',
      'Tests',
      'Checked version',
      'Last checked',
      'Remediation',
      'Needs attention',
    ],
    rows.map(({ item, status, latest, history }) => [
      item.title,
      item.pageId,
      item.status === 'ACTIVE' ? STATUS_LABEL[status] : 'Unreadable',
      item.health.total > 0 ? item.health.pass : undefined,
      item.health.total,
      latest ? latest.pageVersion : undefined,
      latest?.finishedAt,
      remediationText(history) === '—' ? undefined : remediationText(history),
      attentionText(latest),
    ]),
  );
  download(fileName('blackout-runbooks'), csv);
}

/**
 * Shown while none of the runbooks the user can view has approved tests yet: the three steps to
 * a first result, on their own pages and incidents. Instructions only, no sample content.
 */
function GettingStarted() {
  return (
    <section className="bk-start" aria-labelledby="bk-start">
      <h2 id="bk-start" className="bk-heading">
        Get your first result in 3 steps
      </h2>
      <ol className="bk-start__steps">
        <li className="bk-start__step">
          <p className="bk-start__title">Write a runbook page</p>
          <p className="bk-start__text">
            In Confluence, publish a page with your recovery steps as a numbered list.
          </p>
        </li>
        <li className="bk-start__step">
          <p className="bk-start__title">Propose tests from a resolved Jira incident</p>
          <p className="bk-start__text">
            Open a resolved incident in Jira. In its BLACKOUT panel, choose the recovery steps and the runbook
            page to create draft tests. You can also write a test from the page&apos;s BLACKOUT byline.
          </p>
        </li>
        <li className="bk-start__step">
          <p className="bk-start__title">Approve the tests, then break the page</p>
          <p className="bk-start__text">
            On the runbook, open the BLACKOUT byline and approve the drafts. Delete one step, publish and open
            the byline again: it checks the new version and shows the test failing with the version that broke
            it.
          </p>
        </li>
      </ol>
    </section>
  );
}

/** Runbooks by where they stand, from the same rows as the table. */
function SummaryBar({ rows }: { readonly rows: readonly Row[] }) {
  const counts = overviewCounts(rows.map((r) => r.status));
  const items = [
    { key: 'pass', label: 'Passing', value: counts.passing },
    { key: 'fail', label: 'Failing', value: counts.failing },
    { key: 'review', label: 'Gaps and reviews', value: counts.attention },
    { key: 'none', label: 'No results yet', value: counts.noResults },
  ];
  return (
    <dl className="bk-stats" aria-label="Runbooks by status">
      {items.map((i) => (
        <div key={i.key} className={`bk-stats__item bk-stats__item--${i.key}`}>
          <dt>{i.label}</dt>
          <dd>{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface Props {
  readonly onOpen?: (pageId: string) => void;
}

export function Overview({ onOpen }: Props) {
  const [items, setItems] = useState<RunbookListItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('all');
  const [query, setQuery] = useState('');
  const histories = useHistories(items);

  const load = () => {
    setError(null);
    call<RunbookListItem[]>('listRunbooks')
      .then(setItems)
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  };
  useEffect(load, []);

  const rows = useMemo(() => (items ?? []).map((i) => rowOf(i, histories.get(i.pageId))), [items, histories]);
  const searched = rows.filter((r) => matchesQuery(query, r.item.title));
  const shown = searched.filter((r) => inTab(r, tab));
  const failing = rows.filter((r) => r.status === 'fail').length;

  return (
    <PanelShell
      context="page"
      title="Runbooks"
      meta={
        items
          ? `${String(items.length)} runbook${items.length === 1 ? '' : 's'} you can view, ${String(failing)} failing`
          : 'Documentation coverage of your runbooks'
      }
    >
      {error && (
        <EmptyState
          title="Runbooks could not load"
          tone="error"
          action={
            <button type="button" onClick={load}>
              Try again
            </button>
          }
        >
          <p>{error}</p>
        </EmptyState>
      )}
      {!items && !error && <Skeleton lines={6} />}
      {items && items.every((i) => i.health.total === 0) && <GettingStarted />}
      {items && items.some((i) => i.health.total > 0) && <SummaryBar rows={rows} />}
      {items && (
        <div className="bk-toolbar">
          <label className="bk-field bk-field--grow">
            Search
            <input
              type="search"
              value={query}
              placeholder="Runbook, page or incident"
              onChange={(e) => {
                setQuery(e.target.value);
              }}
            />
          </label>
          {shown.length > 0 && (
            <button
              type="button"
              className="bk-button--subtle"
              onClick={() => {
                exportRunbooks(shown);
              }}
            >
              Download CSV
            </button>
          )}
        </div>
      )}
      {items && items.length > 0 && (
        <section className="bk-section" aria-label="Runbooks">
          <div className="bk-tabs" role="tablist" aria-label="Filter runbooks">
            {TABS.map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                className="bk-tab"
                aria-selected={tab === t.id}
                onClick={() => {
                  setTab(t.id);
                }}
              >
                {t.label}{' '}
                <span className="bk-tab__count">{searched.filter((r) => inTab(r, t.id)).length}</span>
              </button>
            ))}
          </div>
          {shown.length === 0 ? (
            <p className="bk-muted">
              {query.trim() ? 'No runbooks match the search.' : 'No runbooks in this view.'}
            </p>
          ) : (
            <div className="bk-table-wrap">
              <table className="bk-table bk-table--runbooks">
                <thead>
                  <tr>
                    <th scope="col">Runbook</th>
                    <th scope="col">Status</th>
                    <th scope="col">Tests</th>
                    <th scope="col">Last versions</th>
                    <th scope="col">Remediation</th>
                    <th scope="col">Last checked</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <RunbookRow key={row.item.pageId} row={row} onOpen={onOpen} />
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      {items && <Unprotected query={query} />}
      <RecentRuns rows={searched} />
      <Incidents query={query} />
    </PanelShell>
  );
}
