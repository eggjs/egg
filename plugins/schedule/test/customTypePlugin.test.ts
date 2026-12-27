import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect } from 'vite-plus/test';

import { getFixtures, getLogContent, contains, waitForStable } from './utils.ts';

// TODO: flaky test on windows, Hook timed out in 20000ms
// Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
describe.skipIf(process.platform === 'win32' || process.version.startsWith('v20.'))(
  'test/customTypePlugin.test.ts',
  () => {
    let app: MockApplication;
    beforeAll(async () => {
      app = mm.cluster({ baseDir: getFixtures('customTypePlugin'), workers: 2 });
      // app.debug();
      await app.ready();
    });
    afterAll(() => app.close());

    it('should work', async () => {
      await waitForStable(() => {
        const log = getLogContent('customTypePlugin');
        expect(contains(log, 'cluster_log')).toBe(1);
      });
    });
  },
);
