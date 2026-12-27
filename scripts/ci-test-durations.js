// Updates ci-test-durations.json from the reports of a CI run:
//   gh run download <run-id> --pattern 'ci-results-*' --dir ci-results
//   node scripts/ci-test-durations.js ci-results/*/execution.json
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const MINIMUM_SECONDS = 1;
const file = path.join(import.meta.dirname, 'ci-test-durations.json');
const table = JSON.parse(readFileSync(file, 'utf8'));

/** @type {Record<string, Record<string, number[]>>} */
const samples = {};
for (const report of process.argv.slice(2)) {
  const { os, files } = JSON.parse(readFileSync(report, 'utf8'));
  for (const { key, duration } of files) {
    const testFile = key.slice(key.indexOf(':') + 1);
    ((samples[os] ??= {})[testFile] ??= []).push(duration / 1000);
  }
}

for (const [os, files] of Object.entries(samples)) {
  const entries = Object.entries(files)
    .map(([testFile, seconds]) => [testFile, seconds.reduce((a, b) => a + b, 0) / seconds.length])
    .filter(([, seconds]) => seconds >= MINIMUM_SECONDS)
    .map(([testFile, seconds]) => [testFile, Math.round(seconds)])
    .sort(([a], [b]) => (a < b ? -1 : 1));
  table[os] = Object.fromEntries(entries);
}
writeFileSync(file, `${JSON.stringify(table, null, 2)}\n`);
