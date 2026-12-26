import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    unbundle: false,
    entry: ['src/index.ts', 'src/cli.ts'],
    copy: [
      {
        from: 'src/templates',
        to: 'dist',
      },
    ],
  },
  test: {
    testTimeout: 20000,
    exclude: ['**/node_modules/**', '**/dist/**', '**/templates/**/test/**'],
  },
});
