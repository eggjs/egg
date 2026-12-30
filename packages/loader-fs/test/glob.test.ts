import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { afterAll, beforeAll, describe, it } from 'vite-plus/test';

import { createFileMatcher, escapeGlob, globFiles, type GlobFilesOptions } from '../src/glob.ts';
import { hasWildcard } from '../src/glob_pattern.ts';

const FILES = [
  '!draft.txt',
  '.hidden/a.js',
  '.hidden.js',
  'README.md',
  'dist/user.js',
  'lib/dist/util.js',
  'lib/util.js',
  'node_modules/foo/index.js',
  'user-profile/index.js',
  'user.d.ts',
  'user.js',
  'user.mjs',
  'user.ts',
  'user/profile.js',
  'user/profile/avatar.js',
];

describe('test/glob.test.ts', () => {
  let cwd: string;

  beforeAll(async () => {
    cwd = await fs.mkdtemp(path.join(os.tmpdir(), 'egg-loader-fs-glob-'));
    for (const file of FILES) {
      await fs.mkdir(path.join(cwd, path.dirname(file)), { recursive: true });
      await fs.writeFile(path.join(cwd, file), '');
    }
  });

  afterAll(async () => {
    await fs.rm(cwd, { recursive: true, force: true });
  });

  function assertFiles(patterns: string | string[], expected: string[], options?: GlobFilesOptions) {
    assert.deepEqual(globFiles(patterns, { cwd, ...options }), expected);
    // the same rules without the file system
    const matched = FILES.filter(createFileMatcher(patterns, { cwd, ...options }));
    assert.deepEqual(matched.sort(), [...expected].sort());
  }

  it('should return files of a parent directory before its subdirectories', () => {
    assertFiles('**/*.js', [
      'user.js',
      'dist/user.js',
      'lib/util.js',
      'user/profile.js',
      'user-profile/index.js',
      'lib/dist/util.js',
      'node_modules/foo/index.js',
      'user/profile/avatar.js',
    ]);
  });

  it('should leave out everything in an ignored directory', () => {
    const expected = ['user.js', 'lib/util.js', 'user/profile.js', 'user-profile/index.js', 'user/profile/avatar.js'];
    assertFiles(['**/*.js', '!**/dist', '!node_modules'], expected);
    assertFiles(['**/*.js', '!**/dist/', '!node_modules/'], expected);
    assertFiles(['**/*.js', '!**/dist/**', '!node_modules/**'], expected);
    assertFiles(['**/*.js', '!**/{dist,node_modules}'], expected);
    assertFiles(['**/*.js', '!**/{dist,node_*}', '!node_modules'], expected);
    assertFiles(['**/*.js', '!**/{dist,*.d.ts}', '!node_modules'], expected);
    assertFiles(['**/*.js', '!**/dist'], expected, { ignore: ['node_modules'] });
    assertFiles(['**/*.js', '!(**/dist|node_modules)'], expected);
    // a second `!` has no effect
    assertFiles(['**/*.js', '!**/dist'], expected, { ignore: ['!node_modules'] });
  });

  it('should not ignore a directory by a wildcard name', () => {
    assertFiles(['user*/**', '!user*'], ['user/profile.js', 'user-profile/index.js', 'user/profile/avatar.js']);
  });

  it('should only ignore files found by the patterns before the negative one', () => {
    assertFiles(['lib/**', '!lib/**/util.js', 'lib/util.js'], ['lib/util.js']);
    assertFiles(['lib/util.js', '!lib/**/util.js'], []);
    assertFiles('!lib/**', []);
  });

  it('should return files in the order of the patterns', () => {
    assertFiles(['user/*.js', 'lib/*.js', 'user/**'], ['user/profile.js', 'lib/util.js', 'user/profile/avatar.js']);
  });

  it('should find all files in a directory', () => {
    assertFiles('lib', ['lib/util.js', 'lib/dist/util.js']);
    assertFiles('./lib/', ['lib/util.js', 'lib/dist/util.js']);
    assertFiles('lib/dist', ['lib/dist/util.js']);
    assertFiles('{lib,user}/', ['lib/util.js', 'user/profile.js', 'lib/dist/util.js', 'user/profile/avatar.js']);
    assertFiles(['**/*.js', '!*/'], ['user.js']);
    for (const pattern of ['.', './', '']) {
      assert.equal(globFiles(pattern, { cwd }).length, FILES.length - 2, pattern);
    }
  });

  it('should normalize patterns', () => {
    assertFiles(['lib//./*.js', 'user/../user.js'], ['lib/util.js', 'user.js']);
    // `**` before a name matches in all directories
    assertFiles(['lib/**', '!**.js'], []);
    assertFiles('**.d.ts', ['user.d.ts']);
    assertFiles('**vatar.js', ['user/profile/avatar.js']);
  });

  it('should support names that start with a !', () => {
    assertFiles('./!*', ['!draft.txt']);
    assertFiles('\\!*', ['!draft.txt']);
    assertFiles(['*.txt', '!\\!draft.txt'], []);
    assert.deepEqual(globFiles('../!*', { cwd: path.join(cwd, 'user') }), ['../!draft.txt']);
  });

  it('should support patterns outside of cwd', () => {
    const dir = path.join(cwd, 'user');
    assert.deepEqual(globFiles(['../lib/*.js', '*.js'], { cwd: dir }), ['../lib/util.js', 'profile.js']);
    assert.deepEqual(globFiles('../lib/*.js', { cwd: dir, absolute: true }), [path.join(cwd, 'lib/util.js')]);
    assert.deepEqual(globFiles(['../*/*.js', '!*.js', '!../dist', '!../../lib'], { cwd: dir }), [
      '../lib/util.js',
      '../user-profile/index.js',
    ]);
    assert.deepEqual(globFiles('..', { cwd: dir }).length, FILES.length - 2);
    assertFiles(['lib/*.js', '!../lib', '!/lib'], ['lib/util.js']);
  });

  it('should support absolute patterns', () => {
    const dir = cwd.replaceAll(path.sep, '/');
    assertFiles([`${dir}/lib/**`, `!${dir}/lib/dist`], ['lib/util.js']);
    assertFiles(`{${dir}/lib,${dir}/user}/*.js`, ['lib/util.js', 'user/profile.js']);
    assertFiles('**/util.js', ['lib/util.js'], { ignore: [path.join(cwd, 'lib/dist').replaceAll(path.sep, '/')] });
    assert.deepEqual(globFiles(`${dir}/lib/*.js`, { cwd: path.join(cwd, 'user') }), ['../lib/util.js']);
    // a wildcard can match the name of `cwd` too
    for (const ignore of [`${dir}/*/dist`, `${dir}/**/dist/*.js`]) {
      assert.deepEqual(globFiles('**/*.js', { cwd: path.join(cwd, 'lib'), ignore: [ignore] }), ['util.js']);
      const isMatch = createFileMatcher('**/*.js', { cwd: path.join(cwd, 'lib'), ignore: [ignore] });
      assert.equal(isMatch('util.js'), true);
      assert.equal(isMatch('dist/util.js'), false);
    }
  });

  it('should support empty alternatives in braces', () => {
    assertFiles('lib/{dist,}/*.js', ['lib/util.js', 'lib/dist/util.js']);
    assertFiles('lib/{{,dist},x}/{,y}/*.js', ['lib/util.js', 'lib/dist/util.js']);
    assertFiles('{,user/}*.js', ['user.js', 'user/profile.js']);
    // not `/*.js`, `lib/` or everything
    assertFiles('{lib,}/*.js', ['lib/util.js']);
    assertFiles(['lib/**', '!lib/{dist,}'], ['lib/util.js']);
    assertFiles(['lib/**', '!{lib/dist,}'], ['lib/util.js']);
  });

  it('should support alternation groups', () => {
    assertFiles('*.(js|mjs)', ['user.js', 'user.mjs']);
    assertFiles('*.@(js|mjs)', ['user.js', 'user.mjs']);
    assertFiles('*.?(m)js', ['user.js', 'user.mjs']);
    assertFiles('*.(js|(mjs|ts))', ['user.d.ts', 'user.js', 'user.mjs', 'user.ts']);
    assertFiles(['*.(js|mjs)', '!*.@(mjs)'], ['user.js']);
    assertFiles('*.(ts)', ['user.d.ts', 'user.ts']);
    assertFiles('*?(.d).ts', ['user.d.ts', 'user.ts']);
    assertFiles('**/*@(vatar|til).js', ['lib/util.js', 'lib/dist/util.js', 'user/profile/avatar.js']);
    assertFiles(['*.ts', '!*@(.d|.test).ts'], ['user.ts']);
    // not `/util.js`, `lib//util.js` or `user/`
    assertFiles('?(lib)/util.js', ['lib/util.js']);
    assertFiles('lib/?(dist)/util.js', ['lib/dist/util.js']);
    assertFiles('user/?(profile)', ['user/profile/avatar.js']);
  });

  it('should throw on unsupported patterns', () => {
    const patterns = [
      '*.+(js)',
      '*.*(js)',
      'lib/!(dist)',
      '*.(d.)?ts',
      '*.js|*.ts',
      '*.(js',
      '*.{js',
      'user{1..3}.js',
      '[[:alpha:]].js',
      '[![:alpha:]].js',
    ];
    for (const pattern of patterns) {
      assert.throws(() => globFiles(pattern, { cwd }), /TypeError: Unsupported glob pattern/, pattern);
      assert.throws(() => globFiles(['**/*.js', `!${pattern}`], { cwd }), /TypeError: Unsupported glob pattern/);
      assert.throws(() => createFileMatcher(pattern), /TypeError: Unsupported glob pattern/);
    }
    // not the same as `!(user).js` in the list of patterns, globby found only `user.js`
    assert.throws(() => globFiles('*.js', { cwd, ignore: ['!(user).js'] }), /TypeError: Unsupported glob pattern/);
  });

  it('should not be slow on a long pattern', () => {
    assert.throws(() => createFileMatcher(`[${'[.'.repeat(200_000)}`), /GlobError/);
  });

  it('should read special characters in a class or after a backslash as they are', () => {
    const isMatch = (pattern: string, file: string) => createFileMatcher(pattern)(file);
    assert(isMatch('[(|)]a.js', '(a.js'));
    assert(isMatch('[id]/*.js', 'i/a.js'));
    assert(!isMatch('[id]/*.js', '[id]/a.js'));
    assert(isMatch('\\[id\\]/*.js', '[id]/a.js'));
    assert(isMatch('{a}.js', '{a}.js'));
    assert(isMatch('(a,b|c).js', 'a,b.js'));
    assert(isMatch('\\(a\\).js', '(a).js'));
    const file = '[id]/{a,b}/c++(x|y)/*?/!@.js';
    assert(isMatch(escapeGlob(file), file));
    assert(isMatch(escapeGlob('!(a).js'), '!(a).js'));
    assert.equal(hasWildcard('a\\*'), false);
    assert.equal(hasWildcard('a\\\\*'), true);
    assert.equal(escapeGlob('/node_modules/@eggjs/c++/a!.js'), '/node_modules/@eggjs/c++/a!.js');
  });

  it('should support options.dot', () => {
    assertFiles('*.js', ['user.js']);
    assertFiles('*.js', ['.hidden.js', 'user.js'], { dot: true });
    assertFiles('.hidden/*.js', ['.hidden/a.js']);
    // wildcards of a negative pattern always match
    assertFiles(['.hidden/*.js', '!**/*.js'], []);
  });

  it('should support options.caseSensitiveMatch', () => {
    assert.deepEqual(globFiles('*.MD', { cwd }), []);
    assert.deepEqual(globFiles('*.MD', { cwd, caseSensitiveMatch: false }), ['README.md']);
    assertFiles('*.MD', ['README.md'], { caseSensitiveMatch: false });
  });

  it('should support options.deep', () => {
    assertFiles('**/*.js', ['user.js'], { deep: 0 });
    assertFiles('**/*.js', ['user.js'], { deep: 1 });
    assertFiles('**/util.js', ['lib/util.js'], { deep: 2 });
    // counted from the first wildcard
    assertFiles('lib/**/*.js', ['lib/util.js'], { deep: 1 });
    assertFiles('user/profile/avatar.js', ['user/profile/avatar.js'], { deep: 1 });
    assertFiles('{lib,user/profile}/**/*.js', ['lib/util.js', 'user/profile/avatar.js'], { deep: 1 });
    assertFiles('lib/**', ['lib/util.js', 'lib/dist/util.js'], { deep: Number.MAX_SAFE_INTEGER });
    const dir = path.join(cwd, 'user');
    assert.deepEqual(globFiles('../lib/**/*.js', { cwd: dir, deep: 1 }), ['../lib/util.js']);
    // with the separator of the platform
    assert.equal(createFileMatcher('**/*.js', { deep: 1 })(path.join('lib', 'util.js')), false);
    assert.equal(createFileMatcher('**/*.js', { deep: 2 })(path.join('lib', 'util.js')), true);
  });

  // root can read every directory
  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'should not read directories deeper than options.deep',
    async () => {
      const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'egg-loader-fs-glob-deep-'));
      const locked = path.join(dir, 'a/locked');
      try {
        await fs.mkdir(locked, { recursive: true });
        await fs.writeFile(path.join(dir, 'a/a.js'), '');
        await fs.chmod(locked, 0);
        assert.throws(() => globFiles('**/*.js', { cwd: dir, deep: 3 }), /EACCES/);
        assert.deepEqual(globFiles('**/*.js', { cwd: dir, deep: 2 }), ['a/a.js']);
        assert.deepEqual(globFiles('a/**/*.js', { cwd: dir, deep: 1 }), ['a/a.js']);
      } finally {
        await fs.chmod(locked, 0o700);
        await fs.rm(dir, { recursive: true, force: true });
      }
    },
  );

  it('should support options.absolute', () => {
    assert.deepEqual(globFiles('lib/*.js', { cwd, absolute: true }), [path.join(cwd, 'lib/util.js')]);
  });

  it('should return an empty list when cwd not exists', () => {
    assert.deepEqual(globFiles('**/*.js', { cwd: path.join(cwd, 'not-exists') }), []);
  });

  it('should match absolute paths', () => {
    const isMatch = createFileMatcher(['**', '!**/*.css', `!${cwd.replaceAll(path.sep, '/')}/app/public`]);
    assert.equal(isMatch(path.join(cwd, 'app/a.js')), true);
    assert.equal(isMatch(path.join(cwd, 'app/a.css')), false);
    assert.equal(isMatch(path.join(cwd, 'app/public/a.js')), false);
  });

  it.skipIf(process.platform === 'win32')('should follow links and stop at a cycle', async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'egg-loader-fs-glob-link-'));
    try {
      await fs.symlink(path.join(cwd, 'lib'), path.join(dir, 'lib'));
      await fs.symlink(path.join(cwd, 'user.js'), path.join(dir, 'user.js'));
      await fs.symlink(path.join(cwd, 'not-exists.js'), path.join(dir, 'broken.js'));
      await fs.symlink('.', path.join(dir, 'loop'));
      assert.deepEqual(globFiles(['**/*.js', '!loop'], { cwd: dir }), ['user.js', 'lib/util.js', 'lib/dist/util.js']);
      assert.equal(globFiles('**/user.js', { cwd: dir }).length, 2);
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
