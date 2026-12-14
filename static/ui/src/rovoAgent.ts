import { rovo } from '@forge/bridge';
import { useEffect, useState } from 'react';

// The app's Rovo agent (manifest `rovo:agent` blackout-agent). Opened with a prompt only; every
// answer comes from the agent's actions, which check permissions server-side.

const AGENT = { type: 'forge', agentKey: 'blackout-agent', agentName: 'BLACKOUT' } as const;

/** Whether Rovo is enabled on this site; false until known or when the check fails. */
export function useRovoEnabled(): boolean {
  const [enabled, setEnabled] = useState(false);
  useEffect(() => {
    rovo
      .isEnabled()
      .then(setEnabled)
      .catch(() => {
        setEnabled(false);
      });
  }, []);
  return enabled;
}

export function askRovo(prompt: string): void {
  void rovo.open({ ...AGENT, prompt });
}
