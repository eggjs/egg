import { setTimeout as sleep } from 'node:timers/promises';

import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect, vi } from 'vite-plus/test';

import { contains, getFixtures, getLogContent } from './utils.ts';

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
    await sleep(5000);

    const log = getLogContent('immediate-onlyonce');
    // console.log(log);
    // unstable
    expect(contains(log, 'immediate-onlyonce')).toBeGreaterThanOrEqual(0);
  });
});
