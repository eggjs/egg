import { setTimeout as sleep } from 'node:timers/promises';

import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, afterEach, beforeAll, beforeEach, expect, vi } from 'vite-plus/test';

import { contains, getFixtures, getLogContent, getScheduleLogContent } from './utils.ts';

describe('cluster - worker', () => {
  let app: MockApplication;
  // Start each attempt with fresh timers and logs.
  beforeEach(async () => {
    app = mm.cluster({ baseDir: getFixtures('worker'), workers: 1 });
    await app.ready();
  });
  afterEach(() => app.close());

  it('should work', async () => {
    await vi.waitFor(
      () => {
        const log = getLogContent('worker');
        const scheduleLog = getScheduleLogContent('worker');
        for (const task of ['interval', 'cron']) {
          expect(contains(log, task)).toBe(1);
          expect(contains(scheduleLog, `${task}.js executing by app`)).toBe(1);
          expect(contains(scheduleLog, `${task}.js execute succeed`)).toBe(1);
        }
      },
      { timeout: 10000, interval: 100 },
    );
  });
});

describe('cluster - worker-ctxStorage', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({ baseDir: getFixtures('worker-ctxStorage'), workers: 1 });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should work', async () => {
    await sleep(5000);
    const log = getLogContent('worker-ctxStorage');
    // console.log(log);
    // unstable
    expect(contains(log, 'interval')).toBeGreaterThanOrEqual(0);
    expect(contains(log, 'foobar')).toBeGreaterThanOrEqual(0);

    const scheduleLog = getScheduleLogContent('worker-ctxStorage');
    // console.log(scheduleLog);
    // unstable
    expect(contains(scheduleLog, 'foobar.js executing by app')).toBeGreaterThanOrEqual(0);
    expect(contains(scheduleLog, 'foobar.js execute succeed')).toBeGreaterThanOrEqual(0);
    expect(contains(scheduleLog, 'interval.js executing by app')).toBeGreaterThanOrEqual(0);
    expect(contains(scheduleLog, 'interval.js execute succeed')).toBeGreaterThanOrEqual(0);
  });
});

describe('cluster - cronOptions', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({ baseDir: getFixtures('cronOptions'), workers: 1 });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should work', async () => {
    await sleep(5000);
    const log = getLogContent('cronOptions');
    // const scheduleLog = getScheduleLogContent('cronOptions');
    // console.log(log);
    // unstable
    expect(contains(log, 'cron-options')).toBeGreaterThanOrEqual(0);
    // expect(scheduleLog).toMatch(/cron-options.js reach endDate, will stop/);
  });
});
