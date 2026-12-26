import { describe, it } from 'vite-plus/test';

import coffee from './coffee.ts';
import { getFixtures } from './helper.ts';

describe('test/my-egg-bin.test.ts', () => {
  const eggBin = getFixtures('my-egg-bin/bin/run.js');
  const cwd = getFixtures('test-files-my-egg-bin');

  it('should my-egg-bin test success', () => {
    return coffee
      .fork(eggBin, ['test'], { cwd, env: { TESTS: 'test/a.test.js,test/b/b.test.js,test/ignore.test.js' } })
      .debug()
      .expect('stdout', /a\.test\.js/)
      .expect('stdout', /b\/b\.test\.js/)
      .notExpect('stdout', /\ba\.js/)
      .expect('stdout', /Tests.*passed/)
      .expect('code', 0)
      .end();
  });

  // Each forked `egg-bin` spawn pays a TypeScript loader startup cost (smaller
  // now that the CLI boots via @oxc-node/core/register instead of ts-node/esm,
  // but still non-trivial on Windows CI). Keep these as one fork per case so no
  // single test sums multiple sequential spawns and blows the timeout —
  // splitting was the fix for the flaky `Test bin (windows-latest)` job.
  it('should my-egg-bin nsp -h success', async () => {
    await coffee
      .fork(eggBin, ['nsp', '-h'], { cwd })
      // .debug()
      .expect('stdout', /nsp check/)
      .expect('code', 0)
      .end();
  });

  it('should my-egg-bin nsp success', async () => {
    await coffee
      .fork(eggBin, ['nsp'], { cwd })
      // .debug()
      .expect('stdout', /run nsp check at baseDir: .+test-files-my-egg-bin, with/)
      .expect('code', 0)
      .end();
  });

  it('should my-egg-bin nsp with extra args success', async () => {
    await coffee
      .fork(eggBin, ['nsp', '--foo'], { cwd })
      // .debug()
      .expect('stdout', /run nsp check at baseDir: .+test-files-my-egg-bin, with/)
      .expect('stdout', /foo is true/)
      .expect('code', 0)
      .end();
  });

  it('should show help', async () => {
    await coffee
      .fork(eggBin, ['--help'], { cwd })
      // .debug()
      .expect('stdout', /\$ my-egg-bin \[COMMAND]/)
      .expect('stdout', /COMMANDS/)
      .expect('stdout', /test {2}Run the test/)
      .expect('stdout', /nsp {3}nsp check/)
      .expect('code', 0)
      .end();
  });

  it('should show dev help', async () => {
    await coffee
      .fork(eggBin, ['dev', '-h'], { cwd })
      // .debug()
      .expect('stdout', /Run the development server with my-egg-bin/)
      .expect('stdout', /listening port, default to 7001/)
      .expect('stdout', /TypeScript compiler, like @oxc-node\/core\/register/)
      .expect('code', 0)
      .end();
  });

  it('should my-egg-bin dev success', () => {
    const baseDir = getFixtures('custom-framework-app-my-egg-bin');
    return coffee
      .fork(eggBin, ['dev'], { cwd: baseDir })
      .debug()
      .expect('stdout', /yadan start/)
      .expect('stdout', /this is my-egg-bin dev/)
      .expect('code', 0)
      .end();
  });

  it('should show version 2.3.4', () => {
    return (
      coffee
        .fork(eggBin, ['--version'], { cwd })
        // .debug()
        .expect('stdout', /my-egg-bin\/2\.3\.4 /)
        .expect('code', 0)
        .end()
    );
  });
});
