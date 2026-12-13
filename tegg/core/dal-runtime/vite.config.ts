import { readFileSync } from 'node:fs';

import { defineConfig } from 'vite-plus';

const license = readFileSync(new URL('LICENSE', import.meta.resolve('es-toolkit/package.json')), 'utf8');

export default defineConfig({
  pack: {
    unbundle: false,
    deps: { onlyBundle: ['es-toolkit'] },
    banner: { js: `/*! es-toolkit\n${license}*/` },
    entry: {
      index: 'src/index.ts',
    },
    copy: [
      {
        from: 'src/templates/*.njk',
        to: 'dist/templates',
      },
    ],
  },
});
