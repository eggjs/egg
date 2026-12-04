import { describe, expect, it, vi } from 'vite-plus/test';

import Test from '../../src/commands/test.ts';
import { getFixtures } from '../helper.ts';

/**
 * Cover the legacy (non-oxc) `--tscompiler` branch in `BaseCommand#afterInit`.
 *
 * The default compiler is now `@oxc-node/core/register`, so the ts-node / swc /
 * esbuild CJS-register path only runs when a compiler is explicitly requested.
 * `--dry-run` exercises that init path in-process (so it is covered) without
 * actually booting a vitest run.
 */
describe('test/commands/test-tscompiler.test.ts', () => {
  const baseDir = getFixtures('example-ts-test');

  it('resolves an explicit non-oxc tscompiler via its CJS register entry', async () => {
    const envSnapshot = { ...process.env };
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      await Test.run(['--base', baseDir, '--typescript', '--tscompiler', '@swc-node/register', '--dry-run']);
    } finally {
      spy.mockRestore();
      // Test.run mutates a few NODE_ENV / EGG_* process.env keys; restore them so
      // the shared (isolate:false) worker stays clean for sibling tests.
      for (const key of Object.keys(process.env)) {
        if (!(key in envSnapshot)) delete process.env[key];
      }
      Object.assign(process.env, envSnapshot);
    }
    // --dry-run prints the resolved vitest config and returns before running.
    expect(logs.join('\n')).toContain('vitest config');
  });

  it.each(['javascript', 'oxc', 'swc'])('initializes ESM with %s without ts-node', async (compiler) => {
    const typescript = compiler !== 'javascript';
    const envSnapshot = { ...process.env };
    const options: string[] = [];
    class InspectTest extends Test<typeof Test> {
      protected override addNodeOptions(option: string) {
        options.push(option);
        super.addNodeOptions(option);
      }
    }
    const spy = vi.spyOn(console, 'log').mockImplementation(() => {});
    try {
      await InspectTest.run([
        '--base',
        getFixtures('test-demo-app-esm'),
        typescript ? '--typescript' : '--no-typescript',
        ...(compiler === 'swc' ? ['--tscompiler', '@swc-node/register'] : []),
        '--dry-run',
      ]);
      expect(options.join(' ')).not.toContain('ts-node');
      if (typescript) {
        expect(options.filter((option) => option.includes('@oxc-node'))).toHaveLength(1);
        expect(options.join(' ')).toContain('register.mjs');
      } else {
        expect(options).toHaveLength(0);
      }
    } finally {
      spy.mockRestore();
      for (const key of Object.keys(process.env)) {
        if (!(key in envSnapshot)) delete process.env[key];
      }
      Object.assign(process.env, envSnapshot);
    }
  });
});
