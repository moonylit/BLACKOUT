import type { ReactNode } from 'react';
import { StatusLight } from './StatusLight';

// A failing approved test: what failed, the recorded facts, then the requirement against the
// evaluation. Once a later version passes it collapses to a single row.

interface Props {
  readonly title: string;
  readonly kind: 'regression' | 'gap' | 'review';
  /** Shown first, above the title: for a regression, the version that broke it. */
  readonly badge?: ReactNode;
  readonly facts: ReactNode;
  readonly children: ReactNode;
  readonly actions: ReactNode;
}

const KIND = {
  regression: { status: 'fail', label: 'Verified regression' },
  gap: { status: 'gap', label: 'Gap: never passed' },
  review: { status: 'review', label: 'Needs review' },
} as const;

export function RegressionCard({ title, kind, badge, facts, children, actions }: Props) {
  const { status, label } = KIND[kind];
  return (
    <article className="bk-regression" aria-label={`${title}: ${label}`}>
      <header className="bk-regression__head">
        {badge}
        <StatusLight status={status} label={label} />
        <h3 className="bk-regression__title">{title}</h3>
      </header>
      {facts}
      {children}
      <div className="bk-actions">{actions}</div>
    </article>
  );
}

interface RecoveredProps {
  readonly title: string;
  readonly version: number;
  /** The first failing version of this episode, when the history still holds it. */
  readonly regressedIn?: number | undefined;
  readonly ticket?: ReactNode;
}

export function RecoveredRow({ title, version, regressedIn, ticket }: RecoveredProps) {
  return (
    <div className="bk-recovered">
      <StatusLight status="pass" label={`Recovered in v${String(version)}`} />
      <span className="bk-recovered__title">{title}</span>
      {regressedIn !== undefined && <span className="bk-muted">Regressed in v{regressedIn}</span>}
      {ticket}
    </div>
  );
}
