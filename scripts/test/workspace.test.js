import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { glob } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import ts from 'typescript';

import { generateUtooToml } from '../gen-utoo-catalog.mjs';
import { getCatalogs, getPublishablePackages, getWorkspaceVersionMap, resolveWorkspaceProtocols } from '../utils.js';

const root = path.resolve(import.meta.dirname, '../..');

test('native configuration resolves every workspace dependency without pnpm metadata', async () => {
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

test('release helpers resolve native default/named catalogs and discover private workspaces', () => {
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

test('workspace tsc commands resolve to TypeScript 7, including local bin directories', async () => {
  const manifest = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
  const directories = [root];
  for (const pattern of manifest.workspaces) {
    for await (const file of glob(`${pattern}/package.json`, { cwd: root })) {
      const pkg = JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));
      if (pkg.scripts?.typecheck?.startsWith('tsc ')) directories.push(path.dirname(path.join(root, file)));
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

const packages = getPublishablePackages(root).map(({ directory, folder }) => path.join(root, directory, folder));
const libraries = packages.filter((dir) => fs.existsSync(path.join(dir, 'src')));

test('published packages pin internal dependencies to their workspace', () => {
  const versionMap = getWorkspaceVersionMap(root);
  for (const dir of packages) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies']) {
      for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
        if (Object.hasOwn(versionMap, name)) {
          assert.equal(spec, 'workspace:*', `${manifest.name} ${field}.${name}`);
        }
      }
    }
  }
});

test('library TypeScript projects extend the root config', () => {
  for (const dir of libraries) {
    const file = path.join(dir, 'tsconfig.json');
    const { config, error } = ts.readConfigFile(file, ts.sys.readFile);
    assert.ok(!error, error && ts.flattenDiagnosticMessageText(error.messageText, '\n'));
    const bases = [config.extends].flat();
    assert.ok(
      bases.some((base) => typeof base === 'string' && path.resolve(dir, base) === path.join(root, 'tsconfig.json')),
      file,
    );
  }
});

function* sources() {
  for (const dir of libraries) {
    const src = path.join(dir, 'src');
    for (const file of fs.globSync('**/*.{ts,tsx,cts,mts}', {
      cwd: src,
      exclude: ['templates/**', '**/node_modules/**'],
    })) {
      const filename = path.join(src, file);
      const source = fs.readFileSync(filename, 'utf8');
      if (!source.includes('global') && !source.includes('TeggScope')) continue;
      const ast = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest);
      yield { dir, file, ast };
    }
  }
}

test('global augmentations live in a dedicated module at the root of src', () => {
  for (const { file, ast } of sources()) {
    if (ast.statements.some((node) => ts.isModuleDeclaration(node) && node.flags & ts.NodeFlags.GlobalAugmentation)) {
      assert.ok(
        file === 'global.ts' || file === 'global.d.ts',
        `Move ${ast.fileName}'s global declarations to src/global.ts`,
      );
      assert.ok(ts.isExternalModule(ast), `Add an import or export to ${ast.fileName}`);
    }
  }
});

test('TeggScope comes from a direct runtime dependency', () => {
  for (const { dir, ast } of sources()) {
    for (const node of ast.statements) {
      if (!ts.isImportDeclaration(node) || node.importClause?.isTypeOnly) continue;
      const bindings = node.importClause?.namedBindings;
      if (!bindings || !ts.isNamedImports(bindings)) continue;
      if (!bindings.elements.some((spec) => !spec.isTypeOnly && (spec.propertyName ?? spec.name).text === 'TeggScope'))
        continue;
      const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
      if (pkg.name === '@eggjs/tegg-types') continue;
      assert.equal(node.moduleSpecifier.text, '@eggjs/tegg-types', ast.fileName);
      assert.ok(pkg.dependencies?.['@eggjs/tegg-types'], `Declare @eggjs/tegg-types in ${pkg.name} dependencies`);
    }
  }
});
