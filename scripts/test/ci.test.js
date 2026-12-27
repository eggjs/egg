import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { compiledCacheKey } from '../ci-cache-key.js';
import { validateShards } from '../ci-coverage.js';
import { checkResults, createPlan, parseFilePages } from '../ci-plan.js';
import { orderFiles, splitShards } from '../ci-shards.js';
import { summarizeProjectOption } from '../ci-test-benchmark/environment.js';

const pr = { pull_request: { labels: [] } };

const testEntries = (plan) => [...plan.matrix.include, ...plan['coverage-matrix'].include];

await test('PR shards preserve all Node versions and operating systems', () => {
  const plan = createPlan('pull_request', pr, ['packages/egg/src/index.ts']);
  assert.equal(plan.tests, true);
  const entries = testEntries(plan);
  const shards = {
    'ubuntu-latest/22': 2,
    'ubuntu-latest/24': 2,
    'ubuntu-latest/26': 1,
    'ubuntu-latest/27': 1,
    'macos-latest/24': 3,
    'windows-latest/24': 2,
  };
  assert.deepEqual(
    entries.map(({ os, node, shardIndex, shardTotal }) => `${os}/${node} ${shardIndex}/${shardTotal}`).sort(),
    Object.entries(shards)
      .flatMap(([target, total]) => Array.from({ length: total }, (_, index) => `${target} ${index + 1}/${total}`))
      .sort(),
  );
});

await test('only the Linux shards for Node 24 measure coverage, in their own matrix', () => {
  for (const eventName of ['pull_request', 'merge_group']) {
    const plan = createPlan(eventName, pr, []);
    assert.ok(plan['coverage-matrix'].include.length > 0);
    for (const entry of testEntries(plan)) {
      const measured = entry.os === 'ubuntu-latest' && entry.node === '24';
      assert.equal(entry.coverage, measured);
      assert.equal(plan['coverage-matrix'].include.includes(entry), measured);
    }
  }
});

await test('merge queue, branch pushes, manual runs and full PRs retain the complete matrix', () => {
  for (const [eventName, event] of [
    ['merge_group', {}],
    ['push', {}],
    ['workflow_dispatch', {}],
    ['pull_request', { pull_request: { labels: [{ name: 'ci:full' }] } }],
  ]) {
    const plan = createPlan(eventName, event, ['README.md', 'package.json']);
    assert.equal(plan.tests, true);
    const entries = testEntries(plan);
    assert.ok(entries.every((entry) => entry.shardTotal === (entry.os === 'windows-latest' ? 2 : 1)));
    for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) {
      for (const node of ['22', '24', '26', '27']) {
        const matching = entries.filter((entry) => entry.os === os && entry.node === node);
        assert.deepEqual(
          matching.map((entry) => entry.shardIndex),
          os === 'windows-latest' ? [1, 2] : [1],
        );
      }
    }
  }
});

await test('planning checks both names of renamed files across GitHub API pages', () => {
  const first = ['README.md', 'site/docs/line\nbreak.md'];
  const second = ['site/docs/moved.md', 'packages/egg/src/moved.ts'];
  const files = parseFilePages(`${JSON.stringify(first)}\n${JSON.stringify(second)}\n`);
  assert.deepEqual(files, [...first, ...second]);
  assert.equal(createPlan('pull_request', pr, files).tests, true);
  assert.deepEqual(parseFilePages(''), []);
});

await test('only known documentation changes can skip tests', () => {
  assert.equal(createPlan('pull_request', pr, ['README.md', 'site/docs/index.md']).tests, false);
  assert.equal(
    createPlan(
      'pull_request',
      {
        pull_request: { labels: [{ name: 'ci:full' }] },
      },
      ['README.md'],
    ).tests,
    true,
  );
  for (const files of [
    [],
    ['site/package.json'],
    ['unknown'],
    ['README.md', 'vite.config.ts'],
    Array(3000).fill('README.md'),
  ]) {
    assert.equal(createPlan('pull_request', pr, files).tests, true);
  }
});

await test('the final gate rejects failed, cancelled, missing and unexpectedly skipped work', () => {
  const names = ['test', 'test-coverage', 'coverage', 'test-tools', 'typecheck'];
  const needs = Object.fromEntries(names.map((name) => [name, { result: 'success' }]));
  needs.plan = { result: 'success', outputs: { tests: 'true' } };
  checkResults(needs);
  for (const result of ['failure', 'cancelled', 'skipped', undefined]) {
    assert.throws(() => checkResults({ ...needs, test: { result } }));
  }
  assert.throws(() => checkResults({ ...needs, plan: { result: 'failure' } }));
  for (const name of names.filter((name) => name !== 'typecheck')) needs[name].result = 'skipped';
  needs.plan.outputs.tests = 'false';
  checkResults(needs);
});

await test('shards hold every file once and take about the same time', () => {
  const files = [];
  const durations = {};
  for (let index = 0; index < 400; index++) {
    const path = `packages/p${index % 40}/test/${index}.test.ts`;
    files.push({ project: `p${index % 40}`, path });
    if (index % 40 < 4) durations[path] = 1 + ((index * 7) % 23);
  }
  const seconds = (shard) => shard.reduce((total, file) => total + (durations[file.path] ?? 0.2), 0);
  for (const count of [1, 2, 3, 4]) {
    const shards = splitShards(files, count, durations);
    assert.equal(shards.length, count);
    assert.deepEqual(
      shards.flatMap((shard) => shard.map((file) => file.path)).sort(),
      files.map((file) => file.path).sort(),
    );
    // Every shard runs the split on its own, and the file system decides the order of the files.
    assert.deepEqual(splitShards(files.toReversed(), count, durations), shards);
    const times = shards.map(seconds);
    assert.ok(Math.max(...times) - Math.min(...times) < 30, `Uneven shards: ${times.join(', ')}`);
  }
  assert.equal(splitShards(files.slice(0, 1), 2, {}).flat().length, 1);
});

await test('slow files start first and the files of a project stay together', () => {
  const files = ['a/1', 'b/1', 'a/2', 'c/1', 'b/2'].map((path) => ({ project: path[0], path }));
  const ordered = orderFiles(files, { 'b/2': 9, 'a/2': 3 });
  assert.deepEqual(
    ordered.map((file) => file.path),
    ['b/2', 'b/1', 'a/2', 'a/1', 'c/1'],
  );
});

await test('coverage requires a complete, disjoint inventory from successful matching shards', () => {
  const base = {
    success: true,
    coveredFiles: 1,
    commit: 'sha',
    node: 'v24',
    os: 'linux',
    arch: 'x64',
    vitest: '5',
    expected: ['a', 'b'],
  };
  const reports = [
    { ...base, shard: { index: 1, count: 2 }, files: [{ key: 'a', state: 'passed' }] },
    { ...base, shard: { index: 2, count: 2 }, files: [{ key: 'b', state: 'skipped' }] },
  ];
  validateShards(reports);
  assert.throws(() => validateShards([]));
  assert.throws(() => validateShards(reports.slice(0, 1)));
  for (const override of [
    { success: false },
    { coveredFiles: 0 },
    { commit: 'different' },
    { shard: { index: 1, count: 2 } },
    { files: [] },
    { files: [{ key: 'a', state: 'passed' }] },
    { files: [{ key: 'b', state: 'pending' }] },
  ])
    assert.throws(() => validateShards([reports[0], { ...reports[1], ...override }]));
});

await test('the benchmark report shows the Vitest options that projects resolved', () => {
  assert.equal(summarizeProjectOption([{ isolate: false }, { isolate: false }], 'isolate'), false);
  assert.equal(
    summarizeProjectOption([{ pool: 'forks' }, { pool: 'threads' }, { pool: 'forks' }], 'pool'),
    'forks (2 projects), threads (1 project)',
  );
  assert.equal(summarizeProjectOption([{ isolate: true }, {}], 'isolate'), 'true (1 project), n/a (1 project)');
  assert.equal(summarizeProjectOption([{}], 'pool'), null);
  assert.equal(summarizeProjectOption(null, 'pool'), null);
});

await test('the key of compiled TypeScript follows what decides about the path of an import', (t) => {
  const root = mkdtempSync(path.join(tmpdir(), 'egg-ci-cache-key-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, content) => {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), JSON.stringify(content));
  };
  const key = () => compiledCacheKey(root, ['tsconfig.json']);
  const install = (...directories) =>
    write('package-lock.json', { packages: Object.fromEntries(directories.map((directory) => [directory, {}])) });

  write('package.json', { name: 'root' });
  write('tsconfig.json', {});
  write('node_modules/a/package.json', { name: 'a', version: '1.0.0', main: 'index.js' });
  write('node_modules/vitest/package.json', { name: 'vitest', version: '1.0.0' });
  install('', 'node_modules/a', 'node_modules/vitest', 'node_modules/only-on-another-system');
  const first = key();

  write('node_modules/a/package.json', { name: 'a', version: '1.0.1', main: 'index.js' });
  install('node_modules/vitest', 'node_modules/a', '');
  assert.equal(key(), first, 'a new version with the same entry keeps the key');

  const keys = [first];
  write('node_modules/a/package.json', { name: 'a', version: '1.0.1', main: 'other.js' });
  keys.push(key());
  write('packages/b/node_modules/a/package.json', { name: 'a', version: '2.0.0', main: 'index.js' });
  install('', 'node_modules/a', 'node_modules/vitest', 'packages/b/node_modules/a');
  keys.push(key());
  write('node_modules/vitest/package.json', { name: 'vitest', version: '1.0.1' });
  keys.push(key());
  write('tsconfig.json', { compilerOptions: {} });
  keys.push(key());
  assert.equal(new Set(keys).size, keys.length);
});
