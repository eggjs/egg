import { setTimeout as sleep } from 'node:timers/promises';

import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect, vi } from 'vite-plus/test';

import type Agent from '../src/app/extend/agent.ts';
import { Scheduler } from '../src/lib/schedule.ts';
import { BaseStrategy } from '../src/lib/strategy/base.ts';
import { getFixtures, getLogContent, contains } from './utils.ts';

it('propagates asynchronous strategy startup errors', async () => {
  class FailingStrategy extends BaseStrategy {
    async start() {
      throw new Error('strategy startup failed');
    }
  }

  const agent: Partial<Agent> = { getLogger: vi.fn() };
  const scheduler = new Scheduler(agent as Agent);
  scheduler.use('worker', FailingStrategy);
  scheduler.registerSchedule({
    key: 'failing',
    schedule: { type: 'worker' },
    scheduleQueryString: '',
    task: async () => {},
  });
  await expect(scheduler.start()).rejects.toThrow('strategy startup failed');
});

// FIXME: flaky test on Window, Hook timed out in 20000ms
describe.skipIf(process.platform === 'win32')('test/customType.test.ts', () => {
  let app: MockApplication;
  beforeAll(async () => {
    app = mm.cluster({ baseDir: getFixtures('customType'), workers: 2 });
    // app.debug();
    await app.ready();
  });
  afterAll(() => app.close());

  it('should work', async () => {
    await sleep(5000);
    const log = getLogContent('customType');
    // console.log(log);
    expect(contains(log, 'cluster_log')).toBe(1);
  });
});
