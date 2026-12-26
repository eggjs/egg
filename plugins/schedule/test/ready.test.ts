import { mm } from '@eggjs/mock';
import { expect, it } from 'vite-plus/test';

import { getFixtures } from './utils.ts';

it('should load agent and worker schedules before the application is ready', async () => {
  const app = mm.app({ baseDir: getFixtures('slow-load'), cache: false });
  try {
    await app.ready();
    expect(app.agent).toHaveProperty(['schedules', getFixtures('slow-load/app/schedule/slow.js')]);
    expect(await app.runSchedule('slow')).toBe('loaded');
  } finally {
    await app.close();
  }
});
