import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect, vi } from 'vite-plus/test';

import { contains, getFixtures, getLogContent, getScheduleLogContent } from './utils.ts';

// TODO: flaky test on windows, Hook timed out in 20000ms
describe.skipIf(process.platform === 'win32')('cluster - all', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({ baseDir: getFixtures('all'), workers: 2 });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should support interval and cron', async () => {
    await vi.waitFor(
      () => {
        const log = getLogContent('all');
        expect(contains(log, 'interval')).toBeGreaterThanOrEqual(2);
        expect(contains(log, 'cron')).toBeGreaterThanOrEqual(2);

        const scheduleLog = getScheduleLogContent('all');
        expect(contains(scheduleLog, 'cron.js execute succeed')).toBeGreaterThanOrEqual(2);
        expect(contains(scheduleLog, 'interval.js execute succeed')).toBeGreaterThanOrEqual(2);
      },
      { timeout: 10000, interval: 100 },
    );
  });
});
