import { execFile, fork } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

import { afterEach, describe, expect, it } from 'vite-plus/test';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SCRIPT_PATH = path.join(__dirname, '..', 'src/scripts/generate-manifest.mjs');

async function createReproApp(): Promise<string> {
  const baseDir = await fs.mkdtemp(path.join(os.tmpdir(), 'egg-bundler-manifest-'));
  await fs.writeFile(
    path.join(baseDir, 'framework.mjs'),
    `
import fs from 'node:fs';
import path from 'node:path';

export async function start(options) {
  fs.writeFileSync(path.join(options.baseDir, 'start-options.json'), JSON.stringify(options, null, 2));
  setInterval(() => {}, 1000);
  return {
    loader: {
      generateManifest() {
        return {
          version: 1,
          generatedAt: new Date().toISOString(),
          invalidation: {
            lockfileFingerprint: 'minimal-repro',
            configFingerprint: 'minimal-repro',
            serverEnv: options.env ?? 'prod',
            serverScope: '',
            typescriptEnabled: true,
          },
          extensions: {},
          resolveCache: {},
          fileDiscovery: {},
        };
      },
    },
    async close() {
      fs.writeFileSync(path.join(options.baseDir, 'app-close-called'), '1');
      fs.writeFileSync(path.join(options.baseDir, 'before-close-called'), '1');
      throw new Error('can not get proto for clazz ChangesStreamService');
    },
  };
}
`,
  );
  return baseDir;
}

describe('generate-manifest subprocess', () => {
  let tmpApp: string | undefined;

  afterEach(async () => {
    if (tmpApp) {
      await fs.rm(tmpApp, { recursive: true, force: true });
      tmpApp = undefined;
    }
  });

  it('starts in metadataOnly mode and exits without app.close side effects', async () => {
    tmpApp = await createReproApp();
    const payload = {
      baseDir: tmpApp,
      frameworkEntry: pathToFileURL(path.join(tmpApp, 'framework.mjs')).href,
      env: 'prod',
    };

    const running = execFileAsync(process.execPath, [SCRIPT_PATH], { timeout: 5_000 });
    running.child.stdin!.end(JSON.stringify(payload));
    await running;

    const startOptions = JSON.parse(await fs.readFile(path.join(tmpApp, 'start-options.json'), 'utf8')) as {
      metadataOnly?: boolean;
    };
    expect(startOptions.metadataOnly).toBe(true);
    await expect(fs.stat(path.join(tmpApp, '.egg/manifest.json'))).resolves.toBeTruthy();
    await expect(fs.stat(path.join(tmpApp, 'app-close-called'))).rejects.toMatchObject({ code: 'ENOENT' });
    await expect(fs.stat(path.join(tmpApp, 'before-close-called'))).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('exits without a manifest when the parent process is gone', async () => {
    tmpApp = await createReproApp();
    const frameworkPath = path.join(tmpApp, 'slow-framework.mjs');
    await fs.writeFile(
      frameworkPath,
      `
import { setTimeout } from 'node:timers/promises';

import { start as startFramework } from './framework.mjs';

export async function start(options) {
  process.send('starting');
  await setTimeout(3000);
  return startFramework(options);
}
`,
    );

    const child = fork(SCRIPT_PATH, { execArgv: [], stdio: ['pipe', 'inherit', 'inherit', 'ipc'] });
    child.stdin!.end(JSON.stringify({ baseDir: tmpApp, frameworkEntry: pathToFileURL(frameworkPath).href }));
    await once(child, 'message');
    const exited = once(child, 'exit');
    // The channel closes in the same way when the parent process dies.
    child.disconnect();

    expect(await exited).toEqual([1, null]);
    await expect(fs.stat(path.join(tmpApp, '.egg/manifest.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  });
});
