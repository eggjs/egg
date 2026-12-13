import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    testTimeout: 30000,
    include: ['test/**/*.test.ts'],
    exclude: ['**/test/fixtures/**', '**/node_modules/**', '**/dist/**'],
    fileParallelism: false,
    // `fileParallelism: false` caps this project at one worker. With `--no-isolate`,
    // Vitest rejects projects with different maxWorkers in the same group, so run
    // this one in its own group after the default group.
    sequence: { groupOrder: 1 },
  },
});
