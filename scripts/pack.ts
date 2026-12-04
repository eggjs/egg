import { existsSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { mergeConfig, type PackUserConfig } from 'vite-plus/pack';

import { checkPackage } from './check-package.mjs';
import { collectWorkspacePackages } from './utils.js';

const defaults: PackUserConfig = {
  entry: 'src/**/*.ts',
  unbundle: true,
  fixedExtension: false,
  exports: { devExports: true },
  unused: { level: 'error' },
  // Keep Egg packages and native bindings external, including @utoo/pack's transitive .node files.
  deps: { neverBundle: [/^@eggjs\//, 'egg', '@utoo/pack', /\.node$/] },
  // Check the tarball that utoo produces for each public package.
  hooks: {
    'build:done': async ({ options }) => {
      if (options.pkg && !options.pkg.private) {
        await checkPackage(options.pkg.packageJsonPath);
      }
    },
  },
};

// vp pack accepts one config per output. Expand the library workspaces here so
// package-specific entries and copied assets also apply to builds from the root.
export async function workspacePackages(): Promise<PackUserConfig[]> {
  const root = path.resolve(import.meta.dirname, '..');
  const packages = collectWorkspacePackages(root).filter(
    ({ directory, folder }) =>
      directory !== 'examples' &&
      folder !== 'site' &&
      !(directory === 'packages' && ['skills', 'tsconfig'].includes(folder)),
  );
  return Promise.all(
    packages.map(async ({ directory, folder, name }) => {
      const cwd = path.join(root, directory, folder);
      const file = path.join(cwd, 'vite.config.ts');
      const overrides: PackUserConfig | undefined = existsSync(file)
        ? (await import(pathToFileURL(file).href)).default.pack
        : undefined;
      return mergeConfig(defaults, { cwd, name }, overrides ?? {});
    }),
  );
}
