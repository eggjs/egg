import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    testTimeout: 60000,
    hookTimeout: 20000,
  },
});
