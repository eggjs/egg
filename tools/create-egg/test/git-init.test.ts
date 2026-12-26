import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import * as prompts from '@clack/prompts';
import { spawnSync } from 'cross-spawn';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';

vi.mock('cross-spawn', () => ({ spawnSync: vi.fn() }));
vi.mock('@clack/prompts', () => ({
  confirm: vi.fn(async () => true),
  intro: vi.fn(),
  isCancel: () => false,
  log: { step: vi.fn(), success: vi.fn(), warn: vi.fn() },
  outro: vi.fn(),
}));

const argv = process.argv;
let cwd: string;

beforeEach(() => {
  cwd = fs.mkdtempSync(path.join(tmpdir(), 'create-egg-git-init-'));
  // src/index.ts reads the arguments and the working directory when it loads
  vi.resetModules();
  vi.spyOn(process, 'cwd').mockReturnValue(cwd);
  process.argv = [argv[0], 'create-egg', 'demo', '--template', 'simple-ts'];
});

afterEach(() => {
  process.argv = argv;
  vi.restoreAllMocks();
  vi.clearAllMocks();
  fs.rmSync(cwd, { recursive: true, force: true });
});

test('initializes a git repository in the new project', async () => {
  const { init } = await import('../src/index.ts');
  await init();

  expect(spawnSync).toHaveBeenCalledWith('git', ['init', 'demo'], { stdio: 'pipe' });
  expect(prompts.log.success).toHaveBeenCalledWith('Git repository initialized');
  expect(prompts.log.warn).not.toHaveBeenCalled();
});

test('finishes when cross-spawn rejects the path of the git executable', async () => {
  // cross-spawn throws this error on Windows for a path such as `C:\100%\git.exe`
  vi.mocked(spawnSync).mockImplementationOnce(() => {
    throw new TypeError('The command and the file it resolves to cannot contain ^ or % on Windows');
  });

  const { init } = await import('../src/index.ts');
  await init();

  expect(fs.existsSync(path.join(cwd, 'demo/package.json'))).toBe(true);
  expect(prompts.log.success).not.toHaveBeenCalled();
  expect(prompts.log.warn).toHaveBeenCalledWith(expect.stringContaining('cannot contain ^ or % on Windows'));
  expect(prompts.outro).toHaveBeenCalledWith(expect.stringContaining('Done. Now run:'));
});
