import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    copy: [
      {
        from: 'src/config/favicon.png',
        to: 'dist/config',
      },
    ],
  },
  test: {
    testTimeout: 20000,
    hookTimeout: 20000,
    include: ['test/**/*.test.ts'],
    exclude: ['test/fixtures/**', 'test/bench/**', '**/node_modules/**', '**/dist/**'],
  },
});
