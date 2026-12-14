import { useLayoutEffect, useRef } from 'react';
import { STATUS_LABEL } from './status';
import type { TimelineNode } from './timeline';

// The runbook's story across versions: passing, regression, the remediation ticket and the
// recovery. Not-yet-happened steps are dashed. Scrolls inside itself on narrow frames.

export function VersionTimeline({ nodes }: { readonly nodes: readonly TimelineNode[] }) {
  const list = useRef<HTMLOListElement>(null);
  // On a narrow frame the latest versions matter most: start scrolled to the end.
  useLayoutEffect(() => {
    const el = list.current;
    if (el) el.scrollLeft = el.scrollWidth;
  }, [nodes]);
  if (nodes.length === 0) return null;
  return (
    <ol ref={list} className="bk-timeline" aria-label="Version timeline">
      {nodes.map((node, i) => (
        <li
          key={node.key}
          className={`bk-timeline__node bk-timeline__node--${node.kind} bk-tone--${node.status}`}
          data-from={i === 0 ? undefined : nodes[i - 1]?.status}
        >
          <span className="bk-timeline__marker" aria-hidden="true" />
          <code className="bk-timeline__label">{node.label}</code>
          <span className="bk-timeline__caption">
            <span className="bk-sr">{STATUS_LABEL[node.status]}: </span>
            {node.caption}
          </span>
        </li>
      ))}
    </ol>
  );
}
