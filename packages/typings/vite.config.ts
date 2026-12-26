import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: {
      global: 'src/global.ts',
      index: 'src/index.ts',
    },
    fixedExtension: false,
  },
});
