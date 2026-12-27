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
    await vi.waitFor(
      () => {
        const log = getLogContent('worker-ctxStorage');
        expect(contains(log, 'interval')).toBeGreaterThanOrEqual(1);
        expect(contains(log, 'foobar')).toBeGreaterThanOrEqual(1);

        const scheduleLog = getScheduleLogContent('worker-ctxStorage');
        expect(contains(scheduleLog, 'foobar.js executing by app')).toBeGreaterThanOrEqual(1);
        expect(contains(scheduleLog, 'foobar.js execute succeed')).toBeGreaterThanOrEqual(1);
        expect(contains(scheduleLog, 'interval.js executing by app')).toBeGreaterThanOrEqual(1);
        expect(contains(scheduleLog, 'interval.js execute succeed')).toBeGreaterThanOrEqual(1);
      },
      { timeout: 10000, interval: 100 },
    );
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
    await vi.waitFor(
      () => {
        expect(contains(getLogContent('cronOptions'), 'cron-options')).toBeGreaterThanOrEqual(1);
        expect(getScheduleLogContent('cronOptions')).toMatch(/cron-ended\.js reach endDate, will stop/);
      },
      { timeout: 10000, interval: 100 },
    );
    expect(contains(getLogContent('cronOptions'), 'cron-ended')).toBe(0);
  });
});
