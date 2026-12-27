// Prints the key for the TypeScript that Vitest and scripts/ts-register.mjs compiled. Both find a
// result by the content of the source file and by the configuration. But a compiled import holds the
// path that its package resolved to. So the key has what decides about these paths. It also has the
// configuration, because no result of an older one is ever found again.
// Run it after `ut install`, which writes package-lock.json.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// Their version matters too, because they compile the files.
const COMPILERS = new Set(['node_modules/vite-plus', 'node_modules/vitest']);

/**
 * @param {string} root
 * @param {string[]} configFiles tsconfig and Vite config files, relative to the root
 */
export function compiledCacheKey(root, configFiles) {
  const hash = createHash('sha256');
  const { packages } = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  for (const directory of Object.keys(packages).sort()) {
    // `ut install` skips optional packages for other systems.
    let content;
    try {
      content = readFileSync(path.join(root, directory, 'package.json'), 'utf8');
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      continue;
    }
    const { name, version, type, main, module, exports, imports } = JSON.parse(content);
    hash.update(
      JSON.stringify([directory, name, COMPILERS.has(directory) && version, type, main, module, exports, imports]),
    );
  }
  for (const file of configFiles) hash.update(file).update(readFileSync(path.join(root, file)));
  return hash.digest('hex').slice(0, 32);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const configFiles = execFileSync('git', ['ls-files', '-z', '*tsconfig*.json', '*vite.config.ts'], {
    encoding: 'utf8',
  });
  const key = compiledCacheKey(process.cwd(), configFiles.split('\0').filter(Boolean));
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `key=${key}\n`);
  console.log(key);
}
