import { readFileSync } from 'node:fs';
import path from 'node:path';

import type { TestSequencer, TestSpecification, Vitest } from 'vite-plus/test/node';

import { orderFiles, splitShards } from './ci-shards.js';

// Refresh the table with `node scripts/ci-test-durations.js`. A stale entry only makes the shards less even.
const table = JSON.parse(readFileSync(path.join(import.meta.dirname, 'ci-test-durations.json'), 'utf8'));
// Pull requests run the main suite on every system with Node.js 24, so that entry is always there.
const nodeMajor = process.versions.node.split('.')[0];
const durations: Record<string, number> =
  table[`${process.platform}-${nodeMajor}`] ?? table[`${process.platform}-24`] ?? {};

// vite.config.ts imports this file for every command, so do not load Vitest here.
export default class CiSequencer implements TestSequencer {
  readonly #vitest: Vitest;

  constructor(vitest: Vitest) {
    this.#vitest = vitest;
  }

  async shard(specs: TestSpecification[]): Promise<TestSpecification[]> {
    const { index, count } = this.#vitest.config.shard!;
    return splitShards(this.#describe(specs), count, durations)[index - 1].map(({ spec }) => spec);
  }

  async sort(specs: TestSpecification[]): Promise<TestSpecification[]> {
    const ordered = orderFiles(this.#describe(specs), durations).map(({ spec }) => spec);
    const groupOrder = (spec: TestSpecification) => spec.project.config.sequence.groupOrder;
    return ordered.sort((a, b) => groupOrder(a) - groupOrder(b));
  }

  #describe(specs: TestSpecification[]) {
    const { root } = this.#vitest.config;
    return specs.map((spec) => ({
      spec,
      project: spec.project.name,
      path: path.relative(root, spec.moduleId).split(path.sep).join('/'),
    }));
  }
}
