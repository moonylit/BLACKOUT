import type { ReactNode } from 'react';

// Short labelled values in a wrapping row: versions, severity, source incident, remediation.

export interface Fact {
  readonly label: string;
  readonly value: ReactNode;
}

export function Facts({ items }: { readonly items: readonly Fact[] }) {
  return (
    <dl className="bk-facts">
      {items.map((f) => (
        <div key={f.label} className="bk-facts__item">
          <dt>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
