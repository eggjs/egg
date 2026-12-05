import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: {
      index: 'src/index.ts',
    },
    unused: {
      ignore: ['@types/content-disposition'],
    },
  },
});
