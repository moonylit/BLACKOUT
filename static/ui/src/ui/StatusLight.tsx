import type { ReactNode } from 'react';
import { STATUS_LABEL, type Status } from './status';

// A status mark: shape and colour together, with words for assistive technology (or on screen).

const GLYPH: Readonly<Record<Status, ReactNode>> = {
  pass: (
    <>
      <circle cx="8" cy="8" r="7" className="bk-light__fill" />
      <path d="M4.9 8.2l2.1 2.1 4.1-4.5" className="bk-light__mark" />
    </>
  ),
  fail: (
    <>
      <circle cx="8" cy="8" r="7" className="bk-light__fill" />
      <path d="M5.5 5.5l5 5M10.5 5.5l-5 5" className="bk-light__mark" />
    </>
  ),
  gap: (
    <>
      <circle cx="8" cy="8" r="6" className="bk-light__ring" />
      <path d="M8 2a6 6 0 0 1 0 12z" className="bk-light__fill" />
    </>
  ),
  review: (
    <>
      <path d="M8 1.5l6.6 12.2H1.4z" className="bk-light__fill" />
      <path d="M8 6v3.4M8 11.6v.1" className="bk-light__mark" />
    </>
  ),
  remediation: <path d="M8 1.2l6.8 6.8L8 14.8 1.2 8z" className="bk-light__fill" />,
  pending: <circle cx="8" cy="8" r="6" className="bk-light__ring bk-light__ring--dashed" />,
  none: <circle cx="8" cy="8" r="6" className="bk-light__ring" />,
};

interface Props {
  readonly status: Status;
  /** Visible text after the mark; without it the status is read out but not shown. */
  readonly label?: ReactNode;
  readonly size?: 'small' | 'medium';
}

export function StatusLight({ status, label, size = 'small' }: Props) {
  return (
    <span className={`bk-light bk-light--${status} bk-light--${size}`}>
      <svg viewBox="0 0 16 16" aria-hidden="true" className="bk-light__glyph">
        {GLYPH[status]}
      </svg>
      {label === undefined ? <span className="bk-sr">{STATUS_LABEL[status]}</span> : <span>{label}</span>}
    </span>
  );
}
