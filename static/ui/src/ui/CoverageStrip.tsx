import { STATUS_LABEL, type Status } from './status';

// Documentation coverage: one segment per approved test on the current version.

export interface CoverageSegment {
  readonly key: string;
  readonly status: Status;
  readonly label: string;
}

export function CoverageStrip({ segments }: { readonly segments: readonly CoverageSegment[] }) {
  const passing = segments.filter((s) => s.status === 'pass').length;
  return (
    <div className="bk-coverage">
      <div className="bk-coverage__bar" aria-hidden="true">
        {segments.map((s) => (
          <span
            key={s.key}
            className={`bk-coverage__segment bk-tone--${s.status}`}
            title={`${s.label}: ${STATUS_LABEL[s.status]}`}
          />
        ))}
      </div>
      <p className="bk-coverage__text">
        <strong>
          {passing} of {segments.length}
        </strong>{' '}
        approved tests passing
      </p>
    </div>
  );
}
