import fs from 'node:fs';
import path from 'node:path';

import { compileMatcher } from '@globstar/core';
import { globSync } from '@globstar/walk';

import { escapeGlob, expandPattern, hasWildcard } from './glob_pattern.ts';

export { escapeGlob };

export interface FileMatcherOptions {
  /** The directory that files and patterns are relative to */
  cwd?: string;
  /** Let wildcards match names that start with a `.`, default to `false` */
  dot?: boolean;
  /** Patterns of files to leave out, same as `!` patterns at the end of the list */
  ignore?: string[];
  /** Default to `true` */
  caseSensitiveMatch?: boolean;
  /** How many directory levels to search, counted from the first wildcard of a pattern, default to `Infinity` */
  deep?: number;
}

export interface GlobFilesOptions extends FileMatcherOptions {
  /** The directory to search, default to `process.cwd()` */
  cwd?: string;
  /** Return absolute paths with the separator of the platform instead of paths relative to `cwd`, default to `false` */
  absolute?: boolean;
}

interface GlobTask {
  include: string[];
  ignore: string[];
}

/**
 * Find the files that match the patterns, `user.js` comes before `user/profile.js`.
 *
 * On top of the globstar syntax:
 * - A `!` pattern leaves out files that the patterns before it match.
 * - A directory stands for all files in it, e.g. `!**\/dist` leaves out everything below any `dist`.
 * - `(a|b)`, `@(a|b)` and `?(a|b)` work like braces. Other extended globs throw a `TypeError`.
 * - Patterns can be absolute or point outside of `cwd`.
 */
export function globFiles(patterns: string | string[], options: GlobFilesOptions = {}): string[] {
  const { cwd = process.cwd(), ignore, caseSensitiveMatch = true, deep, absolute, ...rest } = options;
  const tasks = createTasks(patterns, ignore, cwd);
  if (!fs.existsSync(cwd)) return [];

  const files = new Set<string>();
  for (const task of tasks) {
    const maxLevels = getMaxLevels(task, deep);
    // globstar can't leave the directory to search, so start from a parent directory for `../`
    const parent = task.include
      .map((pattern) => /^(?:\.\.\/)*/.exec(pattern)![0])
      .sort()
      .at(-1)!;
    const root = path.resolve(cwd, parent);
    const found = globSync(rebase(task.include, cwd, root), {
      ...rest,
      cwd: root,
      ignore: rebase(task.ignore, cwd, root),
      caseInsensitive: !caseSensitiveMatch,
    });
    for (const name of sortByLevel(found)) {
      const file = parent ? toRelative(path.join(root, name), cwd) : name;
      if (countLevels(file) <= maxLevels) files.add(absolute ? path.resolve(cwd, file) : file);
    }
  }
  return [...files];
}

/**
 * Create a function that checks a path by the same rules as {@link globFiles}, without reading the file system.
 */
export function createFileMatcher(
  patterns: string | string[],
  options: FileMatcherOptions = {},
): (file: string) => boolean {
  const { cwd, dot = false, ignore, caseSensitiveMatch = true, deep, ...rest } = options;
  const caseInsensitive = !caseSensitiveMatch;
  const matchers = createTasks(patterns, ignore, cwd).map((task) => ({
    maxLevels: getMaxLevels(task, deep),
    include: compileMatcher(task.include, { ...rest, dot, caseInsensitive }),
    ignore: task.ignore.length > 0 ? compileMatcher(task.ignore, { ...rest, dot: true, caseInsensitive }) : undefined,
  }));
  return (file) =>
    matchers.some(({ maxLevels, include, ignore }) => {
      return countLevels(file) <= maxLevels && include.match(file) && !ignore?.match(file);
    });
}

const EMPTY_SEGMENT = /^(?:\/|$)|\/(?:\/|$)/;

function createTasks(patterns: string | string[], ignore: string[] = [], cwd?: string): GlobTask[] {
  const tasks: GlobTask[] = [];
  let ignored: string[] = [];
  const list = [patterns, [ignore].flat().map((pattern) => `!${pattern}`)].flat();
  for (const pattern of list.reverse()) {
    const body = pattern.replace(/^!+/, '');
    const expanded = expandPattern(body)
      // `?(a)/b` => `/b` and `a/b`, there is no path without a name before the `/`
      .filter((item) => !EMPTY_SEGMENT.test(item) || EMPTY_SEGMENT.test(body))
      .map((item) => normalizePattern(item, cwd));
    if (pattern.startsWith('!')) {
      const patterns = expanded.flatMap((item) => (hasWildcard(path.posix.basename(item)) ? item : withFiles(item)));
      ignored = [...patterns, ...ignored];
    } else if (expanded.length > 0) {
      const isPath = expanded.length === 1 && !hasWildcard(expanded[0]);
      tasks.unshift({ include: isPath ? withFiles(expanded[0]) : expanded, ignore: ignored });
    }
  }
  return tasks;
}

function normalizePattern(pattern: string, cwd?: string): string {
  const relative = cwd !== undefined && path.isAbsolute(pattern) ? toRelative(pattern, cwd) : pattern;
  return path.posix
    .normalize(relative)
    .replace(/(?<=.)\/$/, '')
    .replace(/^\*\*(?=[^/*])/, '**/*');
}

/** `dist` => `dist` and `dist/**` */
function withFiles(pattern: string): string[] {
  const files = path.posix.join(pattern, '**');
  return /(?:^|\/)\.\.?$/.test(pattern) ? [files] : [pattern, files];
}

/** Make patterns relative to `root` instead of `cwd`, drop the ones that point outside of it */
function rebase(patterns: string[], cwd: string, root: string): string[] {
  const prefix = escapeGlob(toRelative(cwd, root));
  return patterns
    .map((pattern) => path.posix.join(prefix, pattern))
    .filter((pattern) => !/^\.\.(?:\/|$)/.test(pattern));
}

function toRelative(file: string, cwd: string): string {
  return path.relative(cwd, file).replaceAll(path.sep, '/');
}

function getMaxLevels({ include }: GlobTask, deep = Infinity): number {
  const levels = include.map((pattern) => {
    const segments = pattern.split('/');
    // names before the first wildcard, without the file name if there is none
    return segments.slice(0, segments.findIndex(hasWildcard)).length;
  });
  return Math.max(...levels) + Math.max(deep, 1);
}

function countLevels(file: string): number {
  return file.split('/').length;
}

/** Load `user.js` before `user/profile.js`, whatever order the directories are read in */
function sortByLevel(files: string[]): string[] {
  return files
    .map((file) => ({ file, segments: file.split('/') }))
    .sort((a, b) => a.segments.length - b.segments.length || compare(a.segments.join('\0'), b.segments.join('\0')))
    .map(({ file }) => file);
}

function compare(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}
