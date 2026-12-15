import { STATUS_LABEL, type Status } from './status';

// Documentation coverage: one segment per approved test on the current version. The counts are
// always written next to it, so the bar itself is hidden from assistive technology.

export interface CoverageSegment {
  readonly key: string;
  readonly status: Status;
  readonly label: string;
}

export function CoverageStrip({ segments }: { readonly segments: readonly CoverageSegment[] }) {
  return (
    <div className="bk-coverage" aria-hidden="true">
      {segments.map((s) => (
        <span
          key={s.key}
          className={`bk-coverage__segment bk-tone--${s.status}`}
          title={`${s.label}: ${STATUS_LABEL[s.status]}`}
        />
      ))}
    </div>
  );
}
