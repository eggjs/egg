import path from 'node:path';

import { describe, it } from 'vite-plus/test';

import coffee from '../coffee.ts';
import { getFixtures, getRootDirname } from '../helper.ts';

describe('test/commands/debug.test.ts', () => {
  const eggBin = path.join(getRootDirname(), 'bin/run.js');
  const cwd = getFixtures('demo-app-debug');

  it('should startCluster success', () => {
    return (
      coffee
        .fork(eggBin, ['dev', '--inspect'], { cwd, env: { NODE_OPTIONS: '--inspect-port=0' } })
        // .debug()
        .expect('stdout', /"workers":1/)
        .expect('stdout', /"baseDir":".*?demo-app-debug"/)
        .expect('stdout', /"framework":".*?aliyun-egg"/)
        .expect('stdout', /NODE_ENV: development/)
        .expect('stderr', /Debugger listening/)
        .expect('code', 0)
        .end()
    );
  });
});
