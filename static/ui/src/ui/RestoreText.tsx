import { useCallback, useEffect, useState } from 'react';
import type { RestorePassage, RestoreView } from '../../../../src/domain/records';
import { call, messageOf } from '../api';
import { compareVersions, editPage } from '../report/navigation';
import { Skeleton } from './EmptyState';

// The restore view of a failing test (D-035): the exact text of the last version where it
// passed, read live from the page's history as the user. BLACKOUT never writes it back; the
// person copies it and edits the page themselves.

interface Props {
  readonly pageId: string;
  readonly testId: string;
  /** The requirement of each check, by check ID, to label the passages. */
  readonly requirements: ReadonlyMap<string, string>;
  readonly canEdit: boolean;
}

/** The text to copy: what is missing now, or everything when nothing is. */
export function copyText(view: Extract<RestoreView, { status: 'READY' }>): string {
  const all = view.checks.flatMap((c) => c.passages);
  const unique = [...new Map(all.map((p) => [p.text, p])).values()];
  const missing = unique.filter((p) => p.presentNow !== true);
  return (missing.length > 0 ? missing : unique).map((p) => p.text).join('\n\n');
}

/** Copies with the Clipboard API; false where the frame blocks it, so the person selects the text. */
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

function Passage({ passage }: { readonly passage: RestorePassage }) {
  return (
    <figure className="bk-quote bk-restore__passage">
      {passage.kind === 'codeBlock' ? (
        <pre className="bk-restore__code">{passage.text}</pre>
      ) : (
        <blockquote>{passage.text}</blockquote>
      )}
      <figcaption className="bk-restore__where">
        {passage.section && <span>{passage.section}</span>}
        {passage.presentNow === false && <span className="bk-chip bk-chip--fail">Missing now</span>}
        {passage.presentNow === true && <span className="bk-chip bk-chip--neutral">Still on the page</span>}
        {passage.truncated && <span>Shortened here; the full text is in the page history.</span>}
      </figcaption>
    </figure>
  );
}

export function RestoreText({ pageId, testId, requirements, canEdit }: Props) {
  const [view, setView] = useState<RestoreView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<'yes' | 'no' | null>(null);

  const load = useCallback(() => {
    setError(null);
    setView(null);
    call<RestoreView>('getRestoreView', { pageId, testId })
      .then(setView)
      .catch((e: unknown) => {
        setError(messageOf(e));
      });
  }, [pageId, testId]);
  useEffect(load, [load]);

  if (error) {
    return (
      <section className="bk-restore" aria-label="Text from the last passing version">
        <p className="bk-caption">Text from the last passing version</p>
        <p role="alert" className="bk-error">
          {error}
        </p>
        <div className="bk-actions">
          <button type="button" className="bk-button--subtle" onClick={load}>
            Try again
          </button>
        </div>
      </section>
    );
  }
  if (!view) {
    return (
      <section className="bk-restore" aria-label="Text from the last passing version">
        <p className="bk-caption">Reading the last passing version…</p>
        <Skeleton lines={2} />
      </section>
    );
  }

  const from = view.lastPassingVersion;
  const to = view.currentVersion;
  const ready = view.status === 'READY' ? view : undefined;
  const hasText = ready?.checks.some((c) => c.passages.length > 0) ?? false;
  return (
    <section className="bk-restore" aria-label={`Text from v${String(from)}`}>
      <p className="bk-caption">Text in v{from}, the last version where this test passed</p>
      {view.status === 'UNREADABLE' && (
        <p className="bk-muted">
          Confluence did not return v{from} of this page. It may have been removed from the page history.
        </p>
      )}
      {view.status === 'NOT_REPRODUCED' && (
        <p className="bk-muted">
          v{from} no longer passes this test as it is approved now, so there is no passing text to show.
          Compare the versions to see what changed.
        </p>
      )}
      {ready && !hasText && (
        <p className="bk-muted">
          There is no text to restore: this test passes when something is absent from the page. Compare the
          versions to find what was added.
        </p>
      )}
      {ready?.checks
        .filter((c) => c.passages.length > 0)
        .map((c) => (
          <div key={c.id} className="bk-restore__check">
            <p className="bk-restore__requirement">{requirements.get(c.id) ?? c.id}</p>
            {c.passages.map((p, i) => (
              <Passage key={`${c.id}-${String(i)}`} passage={p} />
            ))}
          </div>
        ))}
      <div className="bk-actions">
        {ready && hasText && (
          <button
            type="button"
            onClick={() => {
              void copy(copyText(ready)).then((ok) => {
                setCopied(ok ? 'yes' : 'no');
              });
            }}
          >
            {copied === 'yes' ? 'Copied' : 'Copy text'}
          </button>
        )}
        {from !== to && (
          <button
            type="button"
            onClick={() => {
              compareVersions(pageId, from, to);
            }}
          >
            Compare versions
          </button>
        )}
        {canEdit && (
          <button
            type="button"
            className="bk-button--subtle"
            onClick={() => {
              editPage(pageId);
            }}
          >
            Edit page
          </button>
        )}
      </div>
      {copied === 'no' && (
        <p role="status" className="bk-muted">
          Copying is blocked here. Select the text above and copy it instead.
        </p>
      )}
    </section>
  );
}
