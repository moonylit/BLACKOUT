import type { ReactNode } from 'react';

// An approved requirement the current version no longer meets. It is the requirement's own
// wording (never the page's earlier text), marked as missing in the version that dropped it.

interface Props {
  readonly requirement: string;
  readonly version: number;
  readonly anchors?: ReactNode;
}

export function RemovedStep({ requirement, version, anchors }: Props) {
  return (
    <div className="bk-removed">
      <span className="bk-removed__tag">Missing in v{version}</span>
      <del className="bk-removed__text">{requirement}</del>
      {anchors !== undefined && <span className="bk-removed__anchors">{anchors}</span>}
    </div>
  );
}
