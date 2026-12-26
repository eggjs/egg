import { describe, expect, it, vi } from 'vite-plus/test';

import Test from '../../src/commands/test.ts';
import { getFixtures } from '../helper.ts';

// Capture the preloads that egg-bin passes to workers without starting Vitest.
async function dryRun(fixture: string, ...args: string[]) {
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
    delete process.env.EGG_TYPESCRIPT;
    delete process.env.TS_COMPILER;
    await InspectTest.run(['--base', getFixtures(fixture), ...args, '--dry-run']);
    expect(spy).toHaveBeenCalledWith(expect.stringContaining('vitest config'), expect.anything());
    return options;
  } finally {
    spy.mockRestore();
    // Restore the environment for other tests in the shared worker.
    for (const key of Object.keys(process.env)) {
      if (!(key in envSnapshot)) delete process.env[key];
    }
    Object.assign(process.env, envSnapshot);
  }
}

describe('test/commands/test-tscompiler.test.ts', () => {
  const oxc = `--import "${import.meta.resolve('@oxc-node/core/register')}"`;
  const vitePlus = `--import "${import.meta.resolve('vite-plus/register')}"`;
  const tsconfigPaths = `--import "${import.meta.resolve('tsconfig-paths/register.js')}"`;

  it('does not preload a compiler for JavaScript ESM apps', async () => {
    expect(await dryRun('test-demo-app-esm', '--no-typescript')).toEqual([]);
  });

  it('preloads Oxc by default for TypeScript ESM apps', async () => {
    expect(await dryRun('example-ts-test', '--typescript')).toEqual([oxc, tsconfigPaths]);
  });

  it.each([
    { source: '--tscompiler', fixture: 'example-ts-test', args: ['--tscompiler', 'vite-plus/register'] },
    { source: 'egg.tscompiler', fixture: 'example-ts-pkg', args: [] },
  ])('imports vite-plus/register from $source for ESM apps', async ({ fixture, args }) => {
    expect(await dryRun(fixture, ...args)).toEqual([vitePlus, tsconfigPaths, oxc]);
  });
});
