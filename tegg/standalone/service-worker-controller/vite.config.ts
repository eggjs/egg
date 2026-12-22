import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: {
      index: 'src/index.ts',
      // The module scanner discovers these providers without importing them from index.
      runtimeProtos: 'src/runtimeProtos.ts',
    },
  },
});
