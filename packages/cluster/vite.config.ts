import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: {
      index: 'src/index.ts',
      agent_worker: 'src/agent_worker.ts',
      app_worker: 'src/app_worker.ts',
      worker_protocol: 'src/worker_protocol/index.ts',
    },
  },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/fixtures/**', '**/node_modules/**', '**/dist/**'],
    testTimeout: 25000,
    hookTimeout: 25000,
  },
});
