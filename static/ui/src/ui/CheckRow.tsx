import type { ReactNode } from 'react';
import { StatusLight } from './StatusLight';
import type { Status } from './status';

// One line of a checks list, in the grammar of CI checks: status, name, a quiet note and the ID.
// With details it expands in place.

interface Props {
  readonly status: Status;
  readonly title: ReactNode;
  readonly note?: ReactNode;
  readonly id?: string;
  readonly children?: ReactNode;
  readonly open?: boolean;
}

export function CheckRow({ status, title, note, id, children, open }: Props) {
  const head = (
    <>
      <StatusLight status={status} />
      <span className="bk-check__title">{title}</span>
      {note !== undefined && <span className="bk-check__note">{note}</span>}
      {id !== undefined && <code className="bk-check__id">{id}</code>}
    </>
  );
  if (children === undefined)
    return (
      <li className="bk-check">
        <div className="bk-check__head">{head}</div>
      </li>
    );
  return (
    <li className="bk-check">
      <details open={open}>
        <summary className="bk-check__head">{head}</summary>
        <div className="bk-check__body">{children}</div>
      </details>
    </li>
  );
}
