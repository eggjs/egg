import { defineConfig } from 'vite-plus';

export default defineConfig({
  test: {
    // app.ready() loads 5 plugins and can take >10s under heavy parallel load
    hookTimeout: 30000,
  },
});
