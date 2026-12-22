import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { glob } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { generateUtooToml } from '../gen-utoo-catalog.mjs';
import { workspacePackages } from '../pack.ts';
import { getCatalogs, getPublishablePackages, getWorkspaceVersionMap, resolveWorkspaceProtocols } from '../utils.js';

const root = path.resolve(import.meta.dirname, '../..');

await test('native configuration resolves every workspace dependency without pnpm metadata', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  assert.ok(manifest.workspaces.length > 0);
  assert.equal(generateUtooToml(root), fs.readFileSync(path.join(root, '.utoo.toml'), 'utf8'));
  const versionMap = getWorkspaceVersionMap(root);
  const catalogs = getCatalogs(root);
  resolveWorkspaceProtocols(manifest, { versionMap, catalogs });
  let count = 0;
  for (const pattern of manifest.workspaces) {
    for await (const file of glob(`${pattern}/package.json`, { cwd: root })) {
      resolveWorkspaceProtocols(JSON.parse(fs.readFileSync(path.join(root, file), 'utf8')), { versionMap, catalogs });
      count++;
    }
  }
  assert.ok(count > 0, 'must validate real workspace manifests');
});

await test('Vite+ packs each library with its workspace settings', async () => {
  const configs = await workspacePackages();
  const packages = new Map(configs.map((config) => [config.name, config]));
  assert.equal(packages.size, configs.length);
  assert.equal(packages.get('@eggjs/scripts').entry, 'src/**/*.ts');
  assert.equal(packages.get('@eggjs/cluster').entry.agent_worker, 'src/agent_worker.ts');
  assert.equal(packages.get('@eggjs/service-worker-controller').entry.runtimeProtos, 'src/runtimeProtos.ts');
  assert.equal(packages.get('egg').copy[0].from, 'src/config/favicon.png');
  assert.equal(packages.get('@eggjs/module-test-util').unbundle, true);
  for (const name of ['@eggjs/skills', '@eggjs/tsconfig', 'site', 'helloworld-tegg']) {
    assert.equal(packages.has(name), false, name);
  }
});

await test('release helpers resolve native default/named catalogs and discover private workspaces', () => {
  const fixture = fs.mkdtempSync(path.join(os.tmpdir(), 'egg-workspace-'));
  try {
    fs.mkdirSync(path.join(fixture, 'packages/public'), { recursive: true });
    fs.mkdirSync(path.join(fixture, 'packages/private'), { recursive: true });
    fs.mkdirSync(path.join(fixture, 'site'));
    fs.writeFileSync(path.join(fixture, 'package.json'), JSON.stringify({ workspaces: ['packages/*', 'site'] }));
    fs.writeFileSync(
      path.join(fixture, '.utoo.toml'),
      '[catalog]\nfoo = "^1.2.3"\n[catalogs.legacy]\nbar = "~2.0.0"\n',
    );
    for (const [dir, name, isPrivate] of [
      ['packages/public', 'public', false],
      ['packages/private', 'private', true],
      ['site', 'site', true],
    ]) {
      fs.writeFileSync(
        path.join(fixture, dir, 'package.json'),
        JSON.stringify({ name, version: '1.0.0', private: isPrivate }),
      );
    }
    const versionMap = getWorkspaceVersionMap(fixture);
    assert.deepEqual(Object.keys(versionMap).sort(), ['private', 'public', 'site']);
    assert.deepEqual(
      getPublishablePackages(fixture).map((pkg) => pkg.name),
      ['public'],
    );
    const catalogs = getCatalogs(fixture);
    const resolved = resolveWorkspaceProtocols(
      { dependencies: { foo: 'catalog:', bar: 'catalog:legacy', public: 'workspace:^' } },
      { versionMap, catalogs },
    );
    assert.deepEqual(resolved.dependencies, { foo: '^1.2.3', bar: '~2.0.0', public: '^1.0.0' });
    assert.throws(
      () => resolveWorkspaceProtocols({ dependencies: { missing: 'catalog:' } }, { versionMap, catalogs }),
      /missing from default catalog/,
    );
  } finally {
    fs.rmSync(fixture, { recursive: true, force: true });
  }
});

await test('workspace tsc commands resolve to TypeScript 7, including local bin directories', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const directories = [root];
  for (const pattern of manifest.workspaces) {
    for await (const file of glob(`${pattern}/tsconfig.json`, { cwd: root })) {
      directories.push(path.dirname(path.join(root, file)));
    }
  }
  for (const cwd of directories) {
    const bins = [];
    for (let dir = cwd; ; dir = path.dirname(dir)) {
      bins.push(path.join(dir, 'node_modules/.bin'));
      if (dir === root) break;
    }
    const result = spawnSync('tsc', ['--version'], {
      cwd,
      env: { ...process.env, PATH: [...bins, process.env.PATH].join(path.delimiter) },
      encoding: 'utf8',
      shell: process.platform === 'win32',
    });
    assert.equal(result.status, 0, `${cwd}: ${result.error ?? result.stderr}`);
    assert.match(result.stdout.trim(), /^Version 7\./, `${cwd}: ${result.stdout}`);
  }
});
