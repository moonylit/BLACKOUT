import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Custom UI is served from a sandboxed iframe under a nested path: assets must be relative.
export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: { dedupe: ['react', 'react-dom'] },
  build: { outDir: 'dist', emptyOutDir: true },
});
