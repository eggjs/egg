import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    testTimeout: 20000,
    hookTimeout: 20000,
  },
});
