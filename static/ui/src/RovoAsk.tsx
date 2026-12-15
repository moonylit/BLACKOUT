import { useState } from 'react';
import { askRovo, useRovoEnabled } from './rovoAgent';

// Ask the BLACKOUT agent about a result. Where Rovo is not available, the same prompt is shown
// to copy into any Rovo chat later.

interface Props {
  readonly prompt: string;
  readonly label?: string;
  readonly primary?: boolean;
}

export function RovoAsk({ prompt, label = 'Ask Rovo', primary = false }: Props) {
  const enabled = useRovoEnabled();
  const [showPrompt, setShowPrompt] = useState(false);
  const [copied, setCopied] = useState(false);
  const className = primary ? 'bk-button--primary' : undefined;
  if (enabled) {
    return (
      <button
        type="button"
        className={className}
        onClick={() => {
          askRovo(prompt);
        }}
      >
        {label}
      </button>
    );
  }
  return (
    <span className="bk-rovo">
      <button
        type="button"
        className={className}
        aria-expanded={showPrompt}
        onClick={() => {
          setShowPrompt((v) => !v);
        }}
      >
        {label}
      </button>
      {showPrompt && (
        <span className="bk-rovo__prompt">
          <span className="bk-muted">Rovo is not available here. Copy this prompt into Rovo Chat:</span>
          <code>{prompt}</code>
          <button
            type="button"
            className="bk-button--subtle"
            onClick={() => {
              void navigator.clipboard
                .writeText(prompt)
                .then(() => {
                  setCopied(true);
                })
                .catch(() => {
                  setCopied(false);
                });
            }}
          >
            {copied ? 'Copied' : 'Copy prompt'}
          </button>
        </span>
      )}
    </span>
  );
}
