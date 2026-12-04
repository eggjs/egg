import { defineConfig, type UserConfig } from 'vite-plus';

const config: UserConfig = defineConfig({
  pack: {
    unused: {
      level: 'error',
      ignore: ['@eggjs/tegg-plugin', 'egg'],
    },
  },
});

export default config;
