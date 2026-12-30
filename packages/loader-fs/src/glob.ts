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
 * - A pattern that starts with `!` leaves out files that the patterns before it match, `!(a|b)` as well.
 * - A directory stands for all files in it, e.g. `!**\/dist` leaves out everything below any `dist`.
 * - `(a|b)`, `@(a|b)` and `?(a|b)` work like braces. Other extended globs throw a `TypeError`.
 * - Patterns can be absolute or point outside of `cwd`. `!**\/dist` only leaves out files in `cwd`.
 */
export function globFiles(patterns: string | string[], options: GlobFilesOptions = {}): string[] {
  const { cwd = process.cwd(), ignore: ignored, caseSensitiveMatch = true, deep, absolute, ...rest } = options;
  const tasks = createTasks(patterns, ignored, cwd);
  if (!fs.existsSync(cwd)) return [];

  const files = new Set<string>();
  for (const task of tasks) {
    const root = findRoot(task, cwd);
    const { include, ignore } = rebase(task, cwd, root);
    const found = groupByMaxLevels(include, deep).flatMap(([maxLevels, patterns]) =>
      globSync(patterns, {
        ...rest,
        cwd: root,
        // don't even read directories that are too deep
        ignore: maxLevels < MAX_LEVELS ? [...ignore, `${'*/'.repeat(maxLevels)}**`] : ignore,
        caseInsensitive: !caseSensitiveMatch,
      }),
    );
    for (const name of sortByLevel(found)) {
      const file = path.join(root, name);
      files.add(absolute ? file : toRelative(file, cwd));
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
  const { cwd, ignore: ignored, ...rest } = options;
  const matchers = createTasks(patterns, ignored, cwd).map((task) => {
    if (!cwd) return compileTask(task, rest);
    const root = findRoot(task, cwd);
    const isMatch = compileTask(rebase(task, cwd, root), rest);
    return root === path.resolve(cwd) ? isMatch : (file: string) => isMatch(toRelative(path.resolve(cwd, file), root));
  });
  return (file) => matchers.some((isMatch) => isMatch(file));
}

function compileTask({ include, ignore }: GlobTask, options: FileMatcherOptions): (file: string) => boolean {
  const { dot = false, caseSensitiveMatch = true, deep, ...rest } = options;
  const caseInsensitive = !caseSensitiveMatch;
  const groups = groupByMaxLevels(include, deep).map(([maxLevels, patterns]) => ({
    maxLevels,
    matcher: compileMatcher(patterns, { ...rest, dot, caseInsensitive }),
  }));
  const ignored = ignore.length > 0 ? compileMatcher(ignore, { ...rest, dot: true, caseInsensitive }) : undefined;
  return (file) => {
    const levels = file.replaceAll(path.sep, '/').split('/').length;
    return groups.some(({ maxLevels, matcher }) => levels <= maxLevels && matcher.match(file)) && !ignored?.match(file);
  };
}

function createTasks(patterns: string | string[], ignore: string[] = [], cwd?: string): GlobTask[] {
  const tasks: GlobTask[] = [];
  let ignored: string[] = [];
  const list = [patterns, [ignore].flat().map((pattern) => `!${pattern}`)].flat();
  for (const pattern of list.reverse()) {
    // `!!(a)` comes from `ignore: ['!(a)']`, keep the unsupported group to throw on it
    const body = pattern.replace(/^!(?:!(?!\())*/, '');
    const expanded = expandPattern(body).map((item) => normalizePattern(item, cwd));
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
  // hide the escapes, on Windows they are separators for `path`
  const file = pattern.replaceAll('\\', '\0');
  const relative = cwd && path.isAbsolute(file) ? toRelative(file, cwd).replaceAll('\0', '\\') : pattern;
  return joinPattern(relative, pattern.endsWith('/') ? '**' : '').replace(/^\*\*(?=[^/*])/, '**/*');
}

/** `./!a` => `\!a`, a `!` at the start of a pattern would leave files out */
function joinPattern(...parts: string[]): string {
  return path.posix.join(...parts).replace(/^!/, '\\!');
}

/** `dist` => `dist` and `dist/**` */
function withFiles(pattern: string): string[] {
  const files = joinPattern(pattern, '**');
  return /(?:^|\/)\.\.?$/.test(pattern) ? [files] : [pattern, files];
}

/** globstar can't leave the directory to search, so start from a parent of `cwd` if a pattern needs it */
function findRoot({ include, ignore }: GlobTask, cwd: string): string {
  const parents = include
    // `../*\/a.js` can match files in `cwd` as well, `../a.js` can't
    .concat(ignore.filter((pattern) => hasWildcard(pattern) || pattern.includes('\\')))
    .map((pattern) => /^(?:\.\.\/)*/.exec(pattern)![0]);
  return path.resolve(cwd, parents.sort().at(-1)!);
}

/** Make patterns relative to `root` instead of `cwd`, drop the ones that point outside of it */
function rebase(task: GlobTask, cwd: string, root: string): GlobTask {
  const prefix = escapeGlob(toRelative(cwd, root));
  const [include, ignore] = [task.include, task.ignore].map((patterns) =>
    patterns.map((pattern) => joinPattern(prefix, pattern)).filter((pattern) => !/^\.\.(?:\/|$)/.test(pattern)),
  );
  return { include, ignore };
}

function toRelative(file: string, cwd: string): string {
  return path.relative(cwd, file).replaceAll(path.sep, '/');
}

/** More levels than any real directory has, a larger `deep` is no limit */
const MAX_LEVELS = 2048;

/** Group patterns by the number of levels that `deep` allows for them */
function groupByMaxLevels(patterns: string[], deep = Infinity): [maxLevels: number, patterns: string[]][] {
  const groups = new Map<number, string[]>();
  for (const pattern of patterns) {
    const segments = pattern.split('/');
    // names before the first wildcard, without the file name if there is none
    const maxLevels = segments.slice(0, segments.findIndex(hasWildcard)).length + Math.max(deep, 1);
    groups.set(maxLevels, [...(groups.get(maxLevels) ?? []), pattern]);
  }
  return [...groups];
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
