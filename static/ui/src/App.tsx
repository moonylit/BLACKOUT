import { invoke, view } from '@forge/bridge';
import { useEffect, useState } from 'react';
import { AppInfoSchema, type AppInfo } from '../../../src/domain/appInfo';

type State = { kind: 'loading' } | { kind: 'ready'; moduleType: string; info: AppInfo } | { kind: 'error' };

const MODULE_NAMES: Record<string, string> = {
  'confluence:contentBylineItem': 'Runbook tests',
  'confluence:globalPage': 'Suite overview',
  'jira:issuePanel': 'Incident tests',
};

export function App() {
  const [state, setState] = useState<State>({ kind: 'loading' });

  useEffect(() => {
    void view.theme.enable();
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

  if (state.kind === 'loading') return <p>Loading…</p>;
  if (state.kind === 'error')
    return <p role="alert">BLACKOUT could not load. Reload the page to try again.</p>;
  return (
    <main>
      <h1>{MODULE_NAMES[state.moduleType] ?? 'BLACKOUT'}</h1>
      <p>Evaluator {state.info.evaluatorVersion}</p>
    </main>
  );
}
