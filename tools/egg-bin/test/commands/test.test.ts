import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';

import { describe, it } from 'vite-plus/test';

import coffee from '../coffee.ts';
import { getFixtures, getRootDirname } from '../helper.ts';

const version = Number(process.version.substring(1, 3));

describe('test/commands/test.test.ts', () => {
  const eggBin = path.join(getRootDirname(), 'bin/run.js');
  const cwd = getFixtures('test-files');

  describe('egg-bin test', () => {
    it('should success js', async () => {
      console.log(eggBin, cwd);
      await coffee
        .fork(eggBin, ['test'], { cwd })
        .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('stdout', /b\/b\.test\.js/)
        .notExpect('stdout', /\ba\.js/)
        .expect('stdout', /Tests.*passed/)
        .expect('code', 0)
        .end();
    });

    it('should work on split test files in parallel CI jobs', async () => {
      await coffee
        .fork(eggBin, ['test'], {
          cwd,
          env: {
            CI_NODE_INDEX: '2',
            CI_NODE_TOTAL: '3',
          },
        })
        // .debug()
        .expect('stdout', /# Split test files in parallel CI jobs: 3\/3, files: 1\/4/)
        .expect('stdout', /no-timeouts\.test\.js/)
        .notExpect('stdout', /a\.test\.js/)
        .expect('stdout', /1 passed/)
        .expect('code', 0)
        .end();
    });

    it('should success with some files', async () => {
      await coffee
        .fork(eggBin, ['test', 'test/a.test.js'], { cwd })
        // .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('stdout', /Tests.*passed/)
        .expect('code', 0)
        .end();
      await coffee
        .fork(eggBin, ['test', 'test/a.test.js,test/ignore.test.js'], { cwd })
        // .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('stdout', /ignore\.test\.js/)
        .expect('code', 0)
        .end();
    });

    // Exception during run: Error [ERR_REQUIRE_ESM]: Must use import to load ES Module: ~/egg/packages/mock/src/bootstrap.ts
    it.skip('should work on auto require @eggjs/mock/register on CommonJS', async () => {
      if (process.platform === 'win32') return;
      await coffee
        .fork(eggBin, ['test'], {
          cwd: getFixtures('test-demo-app'),
        })
        .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('code', 0)
        .end();
    });

    // FIXME: Exception during run: ../../../../../packages/mock/src/index.ts(46,9): error TS7006: Parameter 'env' implicitly has an 'any' type
    it.skip('should work on auto require @eggjs/mock/register on ESM', async () => {
      if (process.platform === 'win32') return;
      await coffee
        .fork(eggBin, ['test'], {
          cwd: getFixtures('test-demo-app-esm'),
        })
        .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('code', 0)
        .end();
    });

    it('should success when no changed files', async () => {
      await coffee
        .fork(eggBin, ['test', '-c'], { cwd })
        // .debug()
        .expect('stdout', /No changed test files/)
        .expect('code', 0)
        .end();
    });

    it('should fail when baseDir not exists', async () => {
      await coffee
        .fork(eggBin, ['test', '--base', path.join(cwd, 'not-exists')], {
          cwd,
        })
        // .debug()
        .expect('stderr', /baseDir: .+ not exists/)
        .expect('code', 1)
        .end();
    });

    it.each([
      { fixture: 'example-ts-test', args: [] },
      { fixture: 'example-ts-pkg', args: ['--pool', 'forks'] },
    ])('runs TypeScript tests in $fixture', async ({ fixture, args }) => {
      await coffee
        .fork(eggBin, ['test', ...args], { cwd: getFixtures(fixture) })
        .debug()
        .expect('stdout', /index\.test\.ts/)
        .expect('stdout', /Tests.*passed/)
        .expect('code', 0)
        .end();
    });

    it('should success on ts with --pool threads and cluster-client', async () => {
      const cwd = getFixtures('example-ts-cluster-client');
      await coffee
        .fork(eggBin, ['test', '--pool', 'threads'], { cwd })
        .debug()
        .expect('stdout', /index\.test\.ts/)
        .expect('stdout', /Tests.*passed/)
        .expect('code', 0)
        .end();
    });

    it('should success with --bail', async () => {
      await coffee
        .fork(eggBin, ['test', '--bail'], { cwd })
        // .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('stdout', /b\/b\.test\.js/)
        .notExpect('stdout', /\ba\.js/)
        .expect('code', 0)
        .end();
    });

    it('should ignore node_modules and fixtures', async () => {
      await coffee
        .fork(eggBin, ['test'], { cwd: getFixtures('test-files-glob') })
        // .debug()
        .expect('stdout', /index\.test\.js/)
        .expect('stdout', /sub\.test\.js/)
        .notExpect('stdout', /no-load\.test\.js/)
        .expect('code', 0)
        .end();
    });

    it('should not read a file name as a pattern', async () => {
      await coffee
        .fork(eggBin, ['test', 'test/[id].test.js'], { cwd: getFixtures('test-files-name') })
        // .debug()
        .expect('stdout', /\[id\]\.test\.js/)
        .notExpect('stdout', /i\.test\.js/)
        .expect('stdout', /1 passed/)
        .expect('code', 0)
        .end();
    });

    it('should only test files specified by TESTS', async () => {
      await coffee
        .fork(eggBin, ['test'], { cwd, env: { TESTS: 'test/a.test.js' } })
        // .debug()
        .expect('stdout', /a\.test\.js/)
        .notExpect('stdout', /b[/\\]b.test.js/)
        .expect('code', 0)
        .end();
    });

    it('should only test files specified by TESTS with multi pattern', async () => {
      await coffee
        .fork(eggBin, ['test'], {
          cwd,
          env: { TESTS: 'test/a.test.js,test/b/b.test.js' },
        })
        // .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('stdout', /b[/\\]b.test.js/)
        .expect('code', 0)
        .end();
    });

    it('should only test files specified by TESTS argv', async () => {
      await coffee
        .fork(eggBin, ['test', 'test/a.test.js'], {
          cwd,
          env: { TESTS: 'test/**/*.test.js' },
        })
        // .debug()
        .expect('stdout', /a\.test\.js/)
        .notExpect('stdout', /b[/\\]b.test.js/)
        .expect('code', 0)
        .end();
    });

    it.skip('should grep pattern without error', async () => {
      await coffee
        .fork(eggBin, ['test', 'test/a.test.js', '--grep', 'should success'], {
          cwd,
        })
        // .debug()
        .expect('stdout', /a\.test\.js/)
        .notExpect('stdout', /should show tmp/)
        .expect('code', 0)
        .end();
    });

    it('should exit when not test files', async () => {
      await coffee
        .fork(eggBin, ['test', 'test/**/*.nth.js'], { cwd })
        // .debug()
        .expect('stdout', /No test files found/)
        .expect('code', 0)
        .end();
    });

    it('should use process.env.TEST_REPORTER', async () => {
      const reportDir = path.join(cwd, '.vitest/json');
      await fs.rm(reportDir, { recursive: true, force: true });
      try {
        await coffee
          .fork(eggBin, ['test'], {
            cwd,
            env: {
              TESTS: 'test/a.test.js,test/b/b.test.js,test/ignore.test.js',
              TEST_REPORTER: 'json',
            },
          })
          .expect('stdout', /JSON report written to/)
          .expect('code', 0)
          .end();
        const report = JSON.parse(await fs.readFile(path.join(reportDir, 'output.json'), 'utf8'));
        assert.equal(report.success, true);
        assert.equal(report.testResults.length, 3);
        assert.equal(report.numPassedTests, 4);
      } finally {
        await fs.rm(reportDir, { recursive: true, force: true });
      }
    });

    it('should use process.env.TEST_TIMEOUT', async () => {
      await coffee
        .fork(eggBin, ['test'], {
          cwd,
          env: {
            TEST_TIMEOUT: '60000',
            TESTS: 'test/a.test.js',
          },
        })
        .expect('stdout', /a\.test\.js/)
        .expect('code', 0)
        .end();
    });

    it('should force exit', async () => {
      // vitest handles exit automatically
      const cwd = getFixtures('no-exit');
      await coffee
        .fork(eggBin, ['test'], { cwd })
        // .debug()
        .expect('code', 0)
        .end();
    });

    it('run not test with dry-run option', async () => {
      const cwd = getFixtures('mocha-test');
      await coffee
        .fork(eggBin, ['test', '--timeout=12345', '--dry-run'], {
          cwd,
          env: {
            TESTS: 'test/foo.test.js',
          },
        })
        // .debug()
        .expect('stdout', /vitest config:/)
        .expect('code', 0)
        .end();
    });

    it('should run test on ts-esm module', async () => {
      const cwd = getFixtures('mocha-test-ts-esm');
      await coffee
        .fork(eggBin, ['test'], {
          cwd,
        })
        .debug()
        .expect('stdout', /\.test\.ts/)
        .expect('stdout', /Tests.*passed/)
        .notExpect('stderr', /ExperimentalWarning/)
        .expect('code', 0)
        .end();
    });

    it('should success js on unhandled-rejection', async () => {
      if (process.env.CI) return;
      await coffee
        .fork(eggBin, ['test'], {
          cwd: getFixtures('test-unhandled-rejection'),
        })
        .debug()
        .expect('stderr', /Unhandled Errors/)
        .expect('stderr', /mock error/)
        .expect('code', 1)
        .end();
    });

    it.skip('test parallel', async () => {
      if (process.platform === 'win32') return;
      await coffee
        .fork(eggBin, ['test', '--parallel'], {
          cwd: getFixtures('test-demo-app'),
        })
        .debug()
        .expect('stdout', /a\.test\.js/)
        .expect('code', 0)
        .end();
    });

    it.skip('env.MOCHA_FILE should work', async () => {
      // MOCHA_FILE is mocha-specific, not supported in vitest
    });
  });

  describe('run test/.setup.js|ts first', () => {
    it('should auto require test/.setup.js', async () => {
      await coffee
        .fork(eggBin, ['test', '--no-typescript'], {
          cwd: getFixtures('setup-js'),
          env: {
            TESTS: 'test/a.test.js',
          },
        })
        // .debug()
        .expect('stdout', /this is a before function/)
        .expect('stdout', /hello egg/)
        .expect('stdout', /is end!/)
        .expect('code', 0)
        .end();
    });

    it('should auto require test/.setup.ts', async () => {
      await coffee
        .fork(eggBin, ['test', '--typescript'], {
          cwd: getFixtures('setup-ts'),
          env: {
            TESTS: 'test/a.test.ts',
          },
        })
        // .debug()
        .expect('stdout', /this is a before function/)
        .expect('stdout', /hello egg/)
        .expect('stdout', /is end!/)
        .expect('code', 0)
        .end();
    });
  });

  describe('no-timeouts', () => {
    it('should timeout', async () => {
      await coffee
        .fork(eggBin, ['test'], {
          cwd,
          env: {
            TEST_TIMEOUT: '5000',
            TESTS: 'test/**/no-timeouts.test.js',
          },
        })
        // .debug()
        .expect('stdout', /timeout: 5000/)
        .expect('code', 0)
        .end();
    });

    it('should support --no-timeout', async () => {
      await coffee
        .fork(eggBin, ['test', '--no-timeout'], {
          cwd,
          env: {
            TEST_TIMEOUT: '5000',
            TESTS: 'test/**/no-timeouts.test.js',
          },
        })
        // .debug()
        .expect('stdout', /timeout: 0/)
        .expect('code', 0)
        .end();
    });

    it('should no-timeout at inspect mode', async () => {
      await coffee
        .fork(eggBin, ['test', '--inspect'], {
          cwd,
          env: {
            TESTS: 'test/**/no-timeouts.test.js',
          },
        })
        // .debug()
        .expect('stdout', /timeout: 0/)
        .expect('code', 0)
        .end();
    });

    it('should no-timeout at WebStorm debug mode', async () => {
      await coffee
        .fork(eggBin, ['test'], {
          cwd,
          env: {
            TESTS: 'test/**/no-timeouts.test.js',
            JB_DEBUG_FILE: eggBin,
          },
        })
        // .debug()
        .expect('stdout', /timeout: 0/)
        .expect('code', 0)
        .end();
    });

    it('should support egg.revert', async () => {
      if (version !== 20) return;
      await coffee
        .fork(eggBin, ['test'], {
          cwd: getFixtures('egg-revert'),
        })
        .debug()
        .expect('stdout', /SECURITY WARNING: Reverting CVE-2023-46809: Marvin attack on PKCS#1 padding/)
        .expect('code', 0)
        .end();
    });
  });

  describe('work on special path', () => {
    it('should work with space in path', async () => {
      await coffee
        .fork(eggBin, ['test'], {
          cwd: getFixtures('test path with space/test-files'),
        })
        // .debug()
        .expect('stdout', /Tests.*passed/)
        .expect('code', 0)
        .end();
    });
  });
});
