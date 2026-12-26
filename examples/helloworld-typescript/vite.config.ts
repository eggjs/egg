import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: ['app.ts', 'config/**/*.ts', 'app/**/*.ts'],
    unbundle: true,
    dts: true,
    exports: {
      devExports: true,
    },
    fixedExtension: false,
  },
  test: {
    include: ['test/**/*.test.ts'],
    setupFiles: ['./test/setup.ts'],
  },
});
