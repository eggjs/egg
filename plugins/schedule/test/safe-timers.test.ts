import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect, vi } from 'vite-plus/test';

import { contains, getAgentLogContent, getFixtures, getLogContent } from './utils.ts';

// FIXME: flaky test on windows, Hook timed out in 20000ms
describe.skipIf(process.platform === 'win32')('cluster', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({ baseDir: getFixtures('safe-timers'), workers: 2 });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should support interval and cron', async () => {
    await vi.waitFor(
      () => {
        const log = getLogContent('safe-timers');
        expect(contains(log, 'interval')).toBeGreaterThanOrEqual(1);
        expect(contains(log, 'cron')).toBeGreaterThanOrEqual(1);

        const agentLog = getAgentLogContent('safe-timers');
        expect(contains(agentLog, 'reschedule 1234')).toBeGreaterThanOrEqual(2);
        expect(contains(agentLog, 'reschedule')).toBeGreaterThanOrEqual(4);
      },
      { timeout: 10000, interval: 100 },
    );
  });
});
