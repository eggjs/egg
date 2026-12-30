import { existsSync } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { escapeGlob, globFiles } from '@eggjs/loader-fs/glob';

export async function readPackageJSON(baseDir: string): Promise<Record<string, any>> {
  const pkgFile = path.join(baseDir, 'package.json');
  try {
    const pkgJSON = await fs.readFile(pkgFile, 'utf8');
    return JSON.parse(pkgJSON);
  } catch {
    return {};
  }
}

export async function hasTsConfig(baseDir: string): Promise<boolean> {
  const pkgFile = path.join(baseDir, 'tsconfig.json');
  try {
    await fs.access(pkgFile);
    return true;
  } catch {
    return false;
  }
}

export function getSourceDirname(): string {
  if (typeof __dirname === 'string') {
    return __dirname;
  }
  // eslint-disable-next-line @typescript-eslint/ban-ts-comment
  // @ts-ignore
  const __filename = fileURLToPath(import.meta.url);
  return path.dirname(__filename);
}

export function getSourceFilename(filename: string): string {
  return path.join(getSourceDirname(), filename);
}

/** Find test files, return their absolute paths. The path of an existing file or directory is not read as a pattern. */
export function findTestFiles(patterns: string[], base: string): string[] {
  const list = patterns.map((pattern) => {
    const file = path.resolve(base, pattern);
    return existsSync(file) ? escapeGlob(path.relative(base, file).replaceAll(path.sep, '/')) : pattern;
  });
  return globFiles(list, { cwd: base, absolute: true }).sort();
}
