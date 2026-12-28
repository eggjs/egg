import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    deps: { neverBundle: ['mocha'] },
  },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/fixtures/**', '**/node_modules/**', '**/dist/**'],
    testTimeout: 15000,
    hookTimeout: 20000,
  },
});
