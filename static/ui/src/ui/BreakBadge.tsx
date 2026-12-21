import type { BreakSummary } from '../report/model';
import { timeLabel } from './status';

// The red badge at the top of a failing card: the version that broke the test and when
// BLACKOUT's run found it. Words and the version carry the meaning, not the colour alone.

export function BreakBadge({ summary }: { readonly summary: BreakSummary }) {
  return (
    <p className="bk-break">
      <span>{summary.label}</span>
      {summary.detectedAt && <time dateTime={summary.detectedAt}>found {timeLabel(summary.detectedAt)}</time>}
    </p>
  );
}
