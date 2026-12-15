import type { ReactNode } from 'react';

// Text quoted from a runbook or incident, with the part a check looks for highlighted.

interface Props {
  readonly text: string;
  readonly highlight?: string | undefined;
  /** Where the text was found, such as the runbook section. */
  readonly source?: ReactNode;
  readonly tone?: 'neutral' | 'fail';
}

function marked(text: string, highlight: string | undefined): ReactNode {
  if (!highlight) return text;
  const at = text.toLowerCase().indexOf(highlight.toLowerCase());
  if (at < 0) return text;
  return (
    <>
      {text.slice(0, at)}
      <mark>{text.slice(at, at + highlight.length)}</mark>
      {text.slice(at + highlight.length)}
    </>
  );
}

export function EvidenceQuote({ text, highlight, source, tone = 'neutral' }: Props) {
  return (
    <figure className={`bk-quote bk-quote--${tone}`}>
      <blockquote>{marked(text, highlight)}</blockquote>
      {source !== undefined && <figcaption>{source}</figcaption>}
    </figure>
  );
}
