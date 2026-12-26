import { mm, type MockClusterApplication } from '@eggjs/mock';
import { describe, it, afterEach, beforeEach, expect, vi } from 'vite-plus/test';

import { getFixtures, getLogContent, contains } from './utils.ts';

// FIXME: flaky test on windows, Hook timed out in 20000ms
describe.skipIf(process.platform === 'win32')('test/customTypeError.test.ts', () => {
  let app: MockClusterApplication;
  beforeEach(async () => {
    app = mm.cluster({
      baseDir: getFixtures('customTypeError'),
      workers: 2,
      // This strategy does not use the file watcher or its shared port.
      plugins: { watcher: false },
    });
    await app.ready();
  });
  afterEach(() => app.close());

  it('should run the task with a custom schedule strategy', async () => {
    expect(app.port).toBeGreaterThan(0);
    await vi.waitFor(
      () => {
        expect(contains(getLogContent('customTypeError'), 'cluster_log')).toBeGreaterThanOrEqual(1);
      },
      { timeout: 10000, interval: 100 },
    );
  });
});
