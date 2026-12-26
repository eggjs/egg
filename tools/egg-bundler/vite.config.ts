import { defineConfig } from 'vite-plus';

export default defineConfig({
  pack: {
    entry: 'src/**/*.ts',
    unbundle: true,
    fixedExtension: false,
    deps: { neverBundle: [/^@eggjs\//, 'egg', '@utoo/pack', /\.node$/] },
    copy: [
      { from: 'src/scripts/generate-manifest.mjs', to: 'dist/scripts/' },
      { from: 'src/compat/leoric/runtime-require-loader.cjs', to: 'dist/compat/leoric/' },
    ],
    unused: {
      level: 'warning',
      ignore: ['@utoo/pack', 'egg', '@oxc-node/core', '@eggjs/core'],
    },
  },
  test: {
    testTimeout: 20000,
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/dist/**'],
  },
});
