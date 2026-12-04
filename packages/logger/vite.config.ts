import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    testTimeout: 30000,
    include: ['test/**/*.test.ts'],
    exclude: ['**/test/fixtures/**', '**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
  },
});
