/// <reference types="node" />
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Local preview harness: the real UI with @forge/bridge replaced by fixtures. Development only;
// the deployed bundle is built by vite.config.ts and never includes the preview folder.
export default defineConfig({
  plugins: [react()],
  resolve: {
    dedupe: ['react', 'react-dom'],
    alias: { '@forge/bridge': fileURLToPath(new URL('./preview/bridge.ts', import.meta.url)) },
  },
  server: { host: '127.0.0.1', port: 5181, strictPort: true, open: '/preview/' },
});
