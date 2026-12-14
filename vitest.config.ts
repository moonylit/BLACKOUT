import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'test/**/*.test.ts', 'static/ui/src/**/*.test.ts'],
    // The persistent module cache served a corrupted transform ("reading 'config'") during collection.
    fsModuleCache: false,
  },
});
