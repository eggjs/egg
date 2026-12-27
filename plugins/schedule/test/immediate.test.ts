import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect, vi } from 'vite-plus/test';

import { contains, getFixtures, getLogContent, getScheduleLogContent, waitForStable } from './utils.ts';

// TODO: flaky test on windows, Hook timed out in 20000ms
describe.skipIf(process.platform === 'win32')('cluster - immediate', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({ baseDir: getFixtures('immediate'), workers: 1 });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should work', async () => {
    await vi.waitFor(
      () => {
        const log = getLogContent('immediate');
        expect(contains(log, 'immediate-interval')).toBeGreaterThanOrEqual(2);
        expect(contains(log, 'immediate-cron')).toBeGreaterThanOrEqual(2);

        // The first run does not wait for the interval or the cron time.
        const scheduleLog = getScheduleLogContent('immediate').split('\n');
        for (const file of ['immediate-interval.js', 'immediate-cron.js']) {
          const lines = scheduleLog.filter((line) => line.includes(file));
          const triggered = lines.findIndex((line) => line.includes(' triggered, '));
          const waited = lines.findIndex((line) => line.includes('next time will execute after'));
          expect(triggered).toBeGreaterThanOrEqual(0);
          expect(waited).toBeGreaterThan(triggered);
        }
      },
      { timeout: 5000, interval: 100 },
    );
  });
});

describe.skipIf(process.platform === 'win32')('cluster - immediate-onlyonce', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({
      baseDir: getFixtures('immediate-onlyonce'),
      workers: 1,
    });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should work', async () => {
    await waitForStable(() => {
      const log = getLogContent('immediate-onlyonce');
      expect(contains(log, 'immediate-onlyonce')).toBe(1);
    });
  });
});
