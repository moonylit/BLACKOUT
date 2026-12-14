import type { ReactNode } from 'react';
import { StatusLight } from './StatusLight';

// A failing approved test, led by a red strip. Once a later version passes it collapses to a
// single green row.

interface Props {
  readonly title: string;
  readonly testId: string;
  /** Version references: last passing, failing since. */
  readonly anchors?: ReactNode;
  readonly recoveredIn?: number;
  readonly kind?: 'regression' | 'gap';
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
}

export function RegressionCard({
  title,
  testId,
  anchors,
  recoveredIn,
  kind = 'regression',
  children,
  actions,
}: Props) {
  if (recoveredIn !== undefined) {
    return (
      <section className="bk-regression bk-regression--recovered" aria-label={`${title}: recovered`}>
        <div className="bk-regression__strip">
          <StatusLight status="pass" label={`Recovered in v${String(recoveredIn)}`} />
          <span className="bk-regression__title">{title}</span>
          {anchors}
        </div>
      </section>
    );
  }
  const gap = kind === 'gap';
  return (
    <section
      className={`bk-regression bk-regression--${kind}`}
      aria-label={`${title}: ${gap ? 'gap' : 'regression'}`}
    >
      <div className="bk-regression__strip">
        <StatusLight status={gap ? 'gap' : 'fail'} label={gap ? 'Gap' : 'Regression'} />
        <code className="bk-regression__id">{testId}</code>
      </div>
      <div className="bk-regression__body">
        <h3 className="bk-regression__title">{title}</h3>
        {anchors !== undefined && <div className="bk-regression__anchors">{anchors}</div>}
        {children}
        {actions !== undefined && <div className="bk-actions">{actions}</div>}
      </div>
    </section>
  );
}
