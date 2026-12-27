import { setTimeout as sleep } from 'node:timers/promises';

import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect } from 'vite-plus/test';

import { contains, getFixtures, getLogContent, waitForStable } from './utils.ts';

// TODO: flaky test on windows, Hook timed out in 20000ms
describe.skipIf(process.platform === 'win32')('cluster', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({ baseDir: getFixtures('dynamic-cluster'), workers: 2 });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should support dynamic disable', async () => {
    await waitForStable(() => {
      const log = getLogContent('dynamic-cluster');
      expect(contains(log, 'interval')).toBe(0);
      // The disabled task has the same period, so two cron runs prove that it did not start.
      expect(contains(log, 'cron')).toBeGreaterThanOrEqual(2);
    });
  });
});

// Error: [vitest-pool]: Unexpected call to process.send(). Make sure your test cases are not interfering with process's channel.
// Received value: {"action":"egg-schedule","data":{"key":"~/egg/plugins/schedule/test/fixtures/dynamic-app/app/schedule/sub/cron.js","id":"17588831550011801537483853751","args":[],"success":true,"workerId":20497,"rt":0},"to":"agent"}
describe.skip('app', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.app({ baseDir: getFixtures('dynamic-app') });
    await app.ready();
  });
  afterAll(() => app.close());

  it('should support run disabled dynamic schedule', async () => {
    await app.runSchedule('interval');
    await sleep(1000);
    const log = getLogContent('dynamic-app');
    // console.log(log);
    expect(contains(log, 'interval')).toBe(1);
  });
});
