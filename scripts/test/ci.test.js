import assert from 'node:assert/strict';
import { test } from 'node:test';

import { validateShards } from '../ci-coverage.js';
import { checkResults, createPlan, parseFilePages } from '../ci-plan.js';
import { summarizeProjectOption } from '../ci-test-benchmark/environment.js';

const pr = { pull_request: { labels: [] } };

await test('PR shards preserve all Node versions and operating systems', () => {
  const plan = createPlan('pull_request', pr, ['packages/egg/src/index.ts']);
  assert.equal(plan.tests, true);
  assert.equal(plan.matrix.include.length, 10);
  assert.deepEqual(
    Object.fromEntries(plan.matrix.include.map(({ os, node, shardTotal }) => [`${os}/${node}`, shardTotal])),
    {
      'ubuntu-latest/22': 2,
      'ubuntu-latest/24': 2,
      'ubuntu-latest/26': 1,
      'ubuntu-latest/27': 1,
      'macos-latest/24': 2,
      'windows-latest/24': 2,
    },
  );
  assert.equal(plan.matrix.include.filter((entry) => entry.coverage).length, 2);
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
    assert.equal(plan.matrix.include.length, 12);
    assert.ok(plan.matrix.include.every((entry) => entry.shardTotal === 1));
    for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) {
      assert.deepEqual(
        plan.matrix.include.filter((entry) => entry.os === os).map((entry) => entry.node),
        ['22', '24', '26', '27'],
      );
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
  const names = ['test', 'coverage', 'test-egg-bin', 'test-egg-scripts', 'test-tegg-vitest', 'typecheck'];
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
