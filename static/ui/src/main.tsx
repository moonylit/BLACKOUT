import '@atlaskit/css-reset';
import '@fontsource-variable/jetbrains-mono';
import './styles/base.css';
import './ui/shell.css';
import './ui/components.css';
import './ui/timeline.css';
import './screens.css';
import { view } from '@forge/bridge';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';

// The theme is applied before the first render, so a dark site never flashes light content.
async function start(): Promise<void> {
  await view.theme.enable().catch(() => undefined);
  const root = document.getElementById('root');
  if (!root) return;
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}

void start();
