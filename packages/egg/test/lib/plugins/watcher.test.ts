import { strict as assert } from 'node:assert';
import fs from 'node:fs';
import { scheduler } from 'node:timers/promises';

import { mm } from '@eggjs/mock';
import { describe, it, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vite-plus/test';

import { cluster, type MockApplication, getFilepath } from '../../utils.ts';

const file_path1 = getFilepath('apps/watcher-development-app/tmp.txt');
const file_path2 = getFilepath('apps/watcher-development-app/tmp/tmp.txt');
const file_path1_agent = getFilepath('apps/watcher-development-app/tmp-agent.txt');

describe('test/lib/plugins/watcher.test.ts', () => {
  describe('default', () => {
    let app: MockApplication;
    beforeEach(() => {
      app = cluster('apps/watcher-development-app');
      app.coverage(false);
      return app.ready();
    });

    afterEach(() => app.close());
    afterEach(mm.restore);

    it('should app watcher work', async () => {
      const getCount = async () => Number((await app.httpRequest().get('/app-msg').expect(200)).text);
      // The agent starts to watch some time after the request returns, so write until it reports a change.
      const waitForChange = async (file: string, lastCount: number) => {
        await vi.waitFor(
          async () => {
            fs.writeFileSync(file, 'aaa');
            await scheduler.wait(100);
            const count = await getCount();
            assert(count > lastCount, `count: ${count}, lastCount: ${lastCount}`);
          },
          { timeout: 10000, interval: 200 },
        );
        // Let the events of the last write arrive, so that they do not count for the next file.
        await scheduler.wait(500);
        return await getCount();
      };

      await app.httpRequest().get('/app-watch').expect(200).expect('app watch success');

      const count = await waitForChange(file_path1, 0);
      await waitForChange(file_path2, count);
    });

    it.skip('should agent watcher work', async () => {
      let count = 0;
      await app.httpRequest().get('/agent-watch').expect(200).expect('agent watch success');

      fs.writeFileSync(file_path1_agent, 'bbb');
      await scheduler.wait(5000);

      await app
        .httpRequest()
        .get('/agent-msg')
        .expect(200)
        .expect((res) => {
          const lastCount = count;
          count = parseInt(res.text);
          assert(count > lastCount);
        });
    });
  });

  describe('config.watcher.type is default', () => {
    let app: MockApplication;
    beforeAll(() => {
      app = cluster('apps/watcher-type-default');
      app.coverage(false);
      return app.ready();
    }, 60000);

    afterAll(() => app.close());

    it('should warn user', async () => {
      const logPath = getFilepath('apps/watcher-type-default/logs/watcher-type-default/egg-agent.log');
      await vi.waitFor(
        () => assert.match(fs.readFileSync(logPath, 'utf8'), /defaultEventSource watcher will NOT take effect/),
        { timeout: 10000, interval: 100 },
      );
    });
  });
});
