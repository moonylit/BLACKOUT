import type { ReactNode } from 'react';
import { StatusLight } from './StatusLight';
import type { Status } from './status';

// How a requirement is traced: from its source, to the check, to what the runbook says now.

export interface TraceStep {
  readonly key: string;
  readonly caption: string;
  readonly status?: Status;
  readonly content: ReactNode;
}

export function EvidenceTrace({ steps }: { readonly steps: readonly TraceStep[] }) {
  return (
    <ol className="bk-trace">
      {steps.map((step) => (
        <li key={step.key} className="bk-trace__step">
          <span className="bk-trace__node">
            {step.status ? <StatusLight status={step.status} /> : <span className="bk-trace__dot" />}
          </span>
          <div className="bk-trace__content">
            <p className="bk-caption">{step.caption}</p>
            {step.content}
          </div>
        </li>
      ))}
    </ol>
  );
}
