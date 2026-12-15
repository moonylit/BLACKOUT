import { STATUS_LABEL, type Status } from './status';

// The last few versions of a runbook as small marks, oldest first. Each has a shape, not only a
// colour: passing squares, failing crosses, gaps half-filled.

export interface VersionDot {
  readonly version: number;
  readonly status: Status;
}

export function VersionDots({ versions }: { readonly versions: readonly VersionDot[] }) {
  if (versions.length === 0) return <span className="bk-muted">No runs yet</span>;
  const summary = versions
    .map((v) => `v${String(v.version)} ${STATUS_LABEL[v.status].toLowerCase()}`)
    .join(', ');
  return (
    <span className="bk-dots" role="img" aria-label={`Recent versions: ${summary}`}>
      {versions.map((v) => (
        <span
          key={v.version}
          className={`bk-dots__dot bk-tone--${v.status}`}
          title={`v${String(v.version)}: ${STATUS_LABEL[v.status]}`}
        />
      ))}
    </span>
  );
}
