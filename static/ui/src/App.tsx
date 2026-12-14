import { invoke, view } from '@forge/bridge';
import { useEffect, useState } from 'react';
import { AppInfoSchema, type AppInfo } from '../../../src/domain/appInfo';
import { IncidentPanel } from './IncidentPanel';
import { Overview } from './Overview';
import { PageView } from './PageView';

type State = { kind: 'loading' } | { kind: 'ready'; moduleType: string; info: AppInfo } | { kind: 'error' };

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    Promise.all([view.getContext(), invoke('getAppInfo')])
      .then(([context, info]) => {
        setState({
          kind: 'ready',
          moduleType: String(context.extension.type),
          info: AppInfoSchema.parse(info),
        });
      })
      .catch(() => {
        setState({ kind: 'error' });
      });
  }, []);

  if (state.kind === 'loading') return <p className="bk-boot">Loading BLACKOUT…</p>;
  if (state.kind === 'error')
    return (
      <p role="alert" className="bk-boot">
        BLACKOUT could not load. Reload the page to try again.
      </p>
    );
  if (state.moduleType === 'confluence:contentBylineItem') return <PageView />;
  if (state.moduleType === 'confluence:globalPage') return <Overview />;
  if (state.moduleType === 'jira:issuePanel') return <IncidentPanel />;
  return (
    <p role="alert" className="bk-boot">
      BLACKOUT does not support this location.
    </p>
  );
}
