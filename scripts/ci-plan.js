import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// The organization can run 20 jobs at a time, and five of them on macOS. More shards than this make
// one pull request slower, because its last jobs wait for a runner.
const SHARDS = {
  pr: { 'ubuntu-latest/22': 2, 'ubuntu-latest/24': 2, 'macos-latest': 3, 'windows-latest': 2 },
  full: { 'windows-latest': 2 },
};

export function parseFilePages(output) {
  return output
    .split(/\r?\n/)
    .filter(Boolean)
    .flatMap((page) => JSON.parse(page));
}

export function createPlan(eventName, event, files = []) {
  const profile =
    eventName === 'pull_request' && !event.pull_request.labels.some((label) => label.name === 'ci:full')
      ? 'pr'
      : 'full';
  const docsOnly =
    profile === 'pr' &&
    files.length > 0 &&
    files.length < 3000 &&
    files.every((file) => file.endsWith('.md') || file.startsWith('site/docs/') || file.startsWith('site/public/'));
  const include = [];
  const coverage = [];
  for (const os of ['ubuntu-latest', 'macos-latest', 'windows-latest']) {
    for (const node of ['22', '24', '26', '27']) {
      if (profile === 'pr' && os !== 'ubuntu-latest' && node !== '24') continue;
      const shardTotal = SHARDS[profile][`${os}/${node}`] ?? SHARDS[profile][os] ?? 1;
      for (let shardIndex = 1; shardIndex <= shardTotal; shardIndex++) {
        const measured = os === 'ubuntu-latest' && node === '24';
        (measured ? coverage : include).push({ os, node, coverage: measured, shardIndex, shardTotal });
      }
    }
  }
  return { profile, tests: !docsOnly, matrix: { include }, 'coverage-matrix': { include: coverage } };
}

export function checkResults(needs) {
  assert.equal(needs.plan?.result, 'success', 'CI planning must succeed');
  assert.equal(needs.typecheck?.result, 'success', 'Static checks must succeed');
  const tests = needs.plan.outputs.tests;
  assert.ok(tests === 'true' || tests === 'false', 'The test plan must be explicit');
  for (const name of ['test', 'test-coverage', 'coverage', 'test-tools']) {
    assert.equal(needs[name]?.result, tests === 'true' ? 'success' : 'skipped', `Unexpected result for ${name}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv[2] === 'check') {
    checkResults(JSON.parse(process.env.CI_NEEDS));
  } else {
    const event = JSON.parse(readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
    let files = [];
    if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
      // Keep patches out of the subprocess buffer. Encode each page as one JSON
      // line so renamed files and paths that contain newlines stay intact.
      const output = execFileSync(
        'gh',
        [
          'api',
          '--paginate',
          '--jq',
          '[.[] | .filename, (.previous_filename // empty)] | @json',
          `repos/${process.env.GITHUB_REPOSITORY}/pulls/${event.number}/files?per_page=100`,
        ],
        { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 },
      );
      files = parseFilePages(output);
    }
    const plan = createPlan(process.env.GITHUB_EVENT_NAME, event, files);
    for (const [key, value] of Object.entries(plan)) {
      appendFileSync(
        process.env.GITHUB_OUTPUT,
        `${key}=${typeof value === 'object' ? JSON.stringify(value) : value}\n`,
      );
    }
    console.log(JSON.stringify(plan, null, 2));
  }
}
