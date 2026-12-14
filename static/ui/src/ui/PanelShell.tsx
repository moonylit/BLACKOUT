import type { ReactNode } from 'react';
import { Logo } from './Logo';

// One frame for the three places BLACKOUT appears. The context sets the outer padding and width;
// inner layouts respond to the frame's own width (container queries), not the window's.

export type ShellContext = 'dialog' | 'panel' | 'page';

interface Props {
  readonly context: ShellContext;
  /** What this surface is about, after the logo. */
  readonly title?: ReactNode;
  /** One quiet line under the title: version, time, counts. */
  readonly meta?: ReactNode;
  /** Buttons at the end of the header. */
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}

export function PanelShell({ context, title, meta, actions, children }: Props) {
  return (
    <div className={`bk-shell bk-shell--${context}`}>
      <div className="bk-shell__frame">
        <header className="bk-shell__header">
          <div className="bk-shell__identity">
            <Logo wordmark={context !== 'panel' || title === undefined} />
            {title !== undefined && <h1 className="bk-shell__title">{title}</h1>}
            {meta !== undefined && <p className="bk-shell__meta">{meta}</p>}
          </div>
          {actions !== undefined && <div className="bk-shell__actions">{actions}</div>}
        </header>
        <main className="bk-shell__body">{children}</main>
      </div>
    </div>
  );
}
