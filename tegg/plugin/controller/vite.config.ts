import { defineConfig, type UserConfig } from 'vite-plus';

const config: UserConfig = defineConfig({
  pack: {
    unused: {
      // The published context declaration imports WebSocket from ws.
      ignore: ['@types/ws'],
    },
  },
});
export default config;
