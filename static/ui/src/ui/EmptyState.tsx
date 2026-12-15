import type { ReactNode } from 'react';

// What to do when there is nothing to show yet, or when something could not load.

interface Props {
  readonly title: string;
  readonly children?: ReactNode;
  readonly action?: ReactNode;
  readonly tone?: 'neutral' | 'error';
}

export function EmptyState({ title, children, action, tone = 'neutral' }: Props) {
  return (
    <div className={`bk-empty bk-empty--${tone}`} role={tone === 'error' ? 'alert' : undefined}>
      <p className="bk-empty__title">{title}</p>
      {children !== undefined && <div className="bk-empty__body">{children}</div>}
      {action !== undefined && <div className="bk-actions">{action}</div>}
    </div>
  );
}

/** Placeholder lines while content loads. */
export function Skeleton({ lines = 3 }: { readonly lines?: number }) {
  return (
    <div className="bk-skeleton" aria-busy="true" aria-label="Loading">
      {Array.from({ length: lines }, (_, i) => (
        <span key={i} className="bk-skeleton__line" />
      ))}
    </div>
  );
}
