import type { ReactNode } from 'react';

// A small monospaced reference: a version, issue key, test ID or section. Clickable when it
// leads somewhere the user can open.

interface Props {
  readonly children: ReactNode;
  readonly tone?: 'neutral' | 'fail' | 'pass' | 'remediation' | 'gap';
  readonly onOpen?: () => void;
  /** Accessible name when the chip opens something. */
  readonly openLabel?: string;
}

export function AnchorChip({ children, tone = 'neutral', onOpen, openLabel }: Props) {
  const className = `bk-chip bk-chip--${tone}`;
  if (!onOpen) return <code className={className}>{children}</code>;
  return (
    <button type="button" className={`${className} bk-chip--link`} onClick={onOpen} aria-label={openLabel}>
      <code>{children}</code>
    </button>
  );
}
