import { scheduler } from 'node:timers/promises';

import { mm } from '@eggjs/mock';
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vite-plus/test';

import { type MockApplication, cluster } from '../utils.js';

// node v24 will hang when test this file
// FIXME: should enable this test after node v24 is stable
describe.skipIf(process.version.startsWith('v24'))('test/cluster2/master.test.ts', () => {
  afterEach(mm.restore);

  describe.skip('app worker die', () => {
    let app: MockApplication;
    beforeAll(() => {
      mm.env('default');
      app = cluster('apps/app-die');
      app.coverage(false);
      return app.ready();
    });
    afterAll(() => app.close());

    it('should restart after app worker exit', async () => {
      try {
        await app.httpRequest().get('/exit');
      } catch {
        // do nothing
      }

      // wait for app worker restart
      await scheduler.wait(20000);

      // error pipe to console
      app.expect('stdout', /app_worker#1:\d+ disconnect/);
      app.expect('stderr', /nodejs\.AppWorkerDiedError: \[master]/);
      app.expect('stderr', /app_worker#1:\d+ died/);
      app.expect('stdout', /app_worker#2:\d+ started/);
    });

    it('should restart when app worker throw uncaughtException', async () => {
      try {
        await app.httpRequest().get('/uncaughtException');
      } catch {
        // do nothing
      }

      // wait for app worker restart
      await scheduler.wait(20000);

      app.expect('stderr', /\[graceful:worker:\d+:uncaughtException] throw error 1 times/);
      app.expect('stdout', /app_worker#\d:\d+ started/);
    });
  });

  // TODO: flaky test on windows, Hook timed out in 20000ms
  describe.skipIf(process.platform === 'win32')(
    'app worker should not die with matched serverGracefulIgnoreCode',
    () => {
      let app: MockApplication;
      beforeAll(() => {
        mm.env('default');
        app = cluster('apps/app-die-ignore-code');
        app.coverage(false);
        return app.ready();
      });
      afterAll(() => app.close());

      const requestUncaughtException = async () => {
        const countIgnored = () => app.stderr.split('matches ignore list').length - 1;
        const count = countIgnored();
        try {
          await app.httpRequest().get('/uncaughtException');
        } catch {
          // do nothing
        }
        await vi.waitFor(() => expect(countIgnored()).toBeGreaterThan(count), { timeout: 10000, interval: 100 });
        // A worker that is about to exit disconnects right after this log.
        await scheduler.wait(1000);
      };

      it('should not restart when matched uncaughtException happened', async () => {
        await requestUncaughtException();

        // error pipe to console
        app.notExpect('stdout', /app_worker#1:\d+ disconnect/);
      });

      it('should still log uncaughtException when matched uncaughtException happened', async () => {
        await requestUncaughtException();

        app.expect('stderr', /\[graceful:worker:\d+:uncaughtException] throw error 1 times/);
        app.expect('stderr', /matches ignore list/);
        app.notExpect('stdout', /app_worker#1:\d+ disconnect/);
      });
    },
  );

  describe('Master start fail', () => {
    let master: MockApplication;

    afterAll(() => master.close());

    it('should master exit with 1', async () => {
      mm.consoleLevel('NONE');
      master = cluster('apps/worker-die');
      master.coverage(false);
      await master.expect('code', 1).end();
    });
  });
});
