import { invoke, view } from '@forge/bridge';
import { useEffect, useState } from 'react';
import { AppInfoSchema } from '../../../src/domain/appInfo';
import { IncidentPanel } from './IncidentPanel';
import { Overview } from './Overview';
import { PageView } from './PageView';
import { ReportScreen } from './report/Report';
import { Skeleton } from './ui/EmptyState';

type State =
  { kind: 'loading' } | { kind: 'ready'; moduleType: string; reportBase?: string } | { kind: 'error' };

/** The global page's route in the manifest. */
const GLOBAL_ROUTE = 'blackout';
const REPORT_PATH = /^\/runbook\/(\d{1,20})\/?$/;

/**
 * Where the global page lives, from the module's context: /wiki/apps/{appId}/{envId}/{route}.
 * Unknown when the context does not carry both IDs; the report link is then left out.
 */
function reportBaseOf(context: { localId?: unknown; environmentId?: unknown }): string | undefined {
  const match = /extension\/([0-9a-f-]{36})\/([0-9a-z-]+)\//.exec(
    typeof context.localId === 'string' ? context.localId : '',
  );
  const appId = match?.[1];
  const envId = typeof context.environmentId === 'string' ? context.environmentId : match?.[2];
  return appId && envId ? `/wiki/apps/${appId}/${envId}/${GLOBAL_ROUTE}` : undefined;
}

interface MinimalHistory {
  readonly location: { readonly pathname: string };
  push(path: string): void;
  listen(listener: (update: unknown) => void): unknown;
}

/** The global page: the runbook list, or one runbook's report at /runbook/{pageId}. */
function GlobalPage() {
  const [history, setHistory] = useState<MinimalHistory | null>(null);
  const [path, setPath] = useState('/');

  useEffect(() => {
    view
      .createHistory()
      .then((created) => {
        const h = created as unknown as MinimalHistory;
        setHistory(h);
        setPath(h.location.pathname);
        // history 4 passes the location, history 5 an update holding it.
        h.listen((update) => {
          const next = update as { pathname?: string; location?: { pathname: string } };
          setPath(next.location?.pathname ?? next.pathname ?? '/');
        });
      })
      .catch(() => {
        setPath('/');
      });
  }, []);

  const open = (to: string) => {
    if (history) history.push(to);
    else setPath(to);
  };
  const report = REPORT_PATH.exec(path)?.[1];
  if (report) {
    return (
      <ReportScreen
        key={report}
        pageId={report}
        onBack={() => {
          open('/');
        }}
      />
    );
  }
  return (
    <Overview
      onOpen={(pageId) => {
        open(`/runbook/${pageId}`);
      }}
    />
  );
}

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    Promise.all([view.getContext(), invoke('getAppInfo')])
      .then(([context, info]) => {
        AppInfoSchema.parse(info);
        const base = reportBaseOf(context);
        setState({
          kind: 'ready',
          moduleType: String(context.extension.type),
          ...(base ? { reportBase: base } : {}),
        });
      })
      .catch(() => {
        setState({ kind: 'error' });
      });
  }, []);

  if (state.kind === 'loading') {
    return (
      <div className="bk-boot">
        <Skeleton lines={3} />
      </div>
    );
  }
  if (state.kind === 'error')
    return (
      <p role="alert" className="bk-boot">
        BLACKOUT could not load. Reload the page to try again.
      </p>
    );
  const base = state.reportBase;
  if (state.moduleType === 'confluence:contentBylineItem')
    return <PageView reportPath={base ? (pageId) => `${base}/runbook/${pageId}` : undefined} />;
  if (state.moduleType === 'confluence:globalPage') return <GlobalPage />;
  if (state.moduleType === 'jira:issuePanel') return <IncidentPanel />;
  return (
    <p role="alert" className="bk-boot">
      BLACKOUT does not support this location.
    </p>
  );
}
