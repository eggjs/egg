import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: {
      index: 'src/index.ts',
    },
    copy: [
      {
        from: 'src/templates',
        to: 'dist/templates',
      },
    ],
  },
});
