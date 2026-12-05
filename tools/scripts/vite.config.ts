import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    // oclif's engine range excludes Node.js prereleases, which adds a warning to CLI stderr.
    env: process.versions.node.includes('-') ? { OCLIF_DISABLE_ENGINE_WARNING: '1' } : {},
    testTimeout: 60000,
    hookTimeout: 60000,
    include: ['test/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      exclude: ['**/test/**'],
    },
  },
});
