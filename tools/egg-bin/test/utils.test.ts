import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, it } from 'vite-plus/test';

import { findTestFiles } from '../src/utils.ts';

describe('test/utils.test.ts', () => {
  describe('findTestFiles()', () => {
    const a = 'app/test/a.test.js';
    const b = 'app/test/b.test.ts';
    const c = 'app/test/sub/c.test.ts';
    const d = 'lib/test/d.test.ts';

    let root: string;
    let base: string;

    beforeAll(async () => {
      root = await fs.mkdtemp(path.join(os.tmpdir(), 'egg-bin-find-test-files-'));
      base = path.join(root, 'app');
      for (const file of [a, b, c, d]) {
        await fs.mkdir(path.join(root, path.dirname(file)), { recursive: true });
        await fs.writeFile(path.join(root, file), '');
      }
    });

    afterAll(async () => {
      await fs.rm(root, { recursive: true, force: true });
    });

    function assertFiles(patterns: string[], expected: string[]) {
      assert.deepEqual(
        findTestFiles(patterns, base),
        expected.map((file) => path.join(root, file)),
      );
    }

    it('should find files in the base directory', () => {
      assertFiles(['test/**/*.test.ts'], [b, c]);
      assertFiles(['test/**/*.test.(js|ts)', '!test/sub'], [a, b]);
      assertFiles(['./test/sub/c.test.ts', 'test/a.test.js'], [a, c]);
      assertFiles(['test/sub'], [c]);
      assertFiles(['test/not-exists.test.ts'], []);
    });

    it('should support absolute patterns', () => {
      const dir = base.replaceAll(path.sep, '/');
      assertFiles([`${dir}/test/a.test.js`, 'test/b.test.ts'], [a, b]);
      assertFiles([`${dir}/test/**/*.ts`, `!${dir}/test/b.test.ts`], [c]);
    });

    it('should support files outside of the base directory', () => {
      const dir = root.replaceAll(path.sep, '/');
      assertFiles(['../lib/**/*.test.ts', 'test/b.test.ts'], [b, d]);
      assertFiles([`${dir}/lib/test/d.test.ts`], [d]);
      assertFiles(['../lib/test'], [d]);
      assertFiles(['../lib/test/*.ts', '!../lib/test/d.test.ts'], []);
      assertFiles([`${dir}/**/*.test.ts`, '!test/sub', '!../lib'], [b]);
      assertFiles(['test/../../lib/**/*.ts'], [d]);
    });

    it('should not read the path of an existing file as a pattern', async () => {
      const files = ['app/test/[id].test.ts', 'app/test/c++(x).test.ts', 'app/test/i.test.ts', 'app/(a).test.ts'];
      try {
        for (const file of files) await fs.writeFile(path.join(root, file), '');
        assertFiles(['test/[id].test.ts', path.join(root, files[1])], [files[0], files[1]]);
        assertFiles(['(a).test.ts'], [files[3]]);
      } finally {
        for (const file of files) await fs.rm(path.join(root, file), { force: true });
      }
    });
  });
});
