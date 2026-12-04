import { defineConfig } from 'tsdown';

export default defineConfig({
  exports: { exclude: ['global'] },
  copy: [
    {
      from: 'src/config/favicon.png',
      to: 'dist/config',
    },
  ],
});
