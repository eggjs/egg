// Loads TypeScript in the test workers and in the processes that the tests start.
//
// mm.cluster() starts a master, an agent and at least one app worker, and each of
// them imports about 500 workspace modules. @oxc-node/core/register resolves and
// compiles all of them again in every process, on a separate hooks thread. This
// loader keeps the compiled workspace sources on disk and leaves everything that is
// not TypeScript to Node.js, which halves the CPU time of a process start.
//
// Test fixtures still go through the @oxc-node/core hooks, because they cover more
// than Node.js resolves: CommonJS TypeScript, paths without an extension and so on.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import Module, { createRequire, registerHooks } from 'node:module';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { threadId } from 'node:worker_threads';

const root = path.resolve(import.meta.dirname, '..');
const rootUrl = `${pathToFileURL(root).href}/`;
const cacheDir = path.join(root, 'node_modules/.cache/ts-register');
const require = createRequire(import.meta.url);

// Older releases override the conditions of synchronous resolve hooks, see
// https://github.com/nodejs/node/pull/59011.
const [major, minor] = process.versions.node.split('.', 2).map(Number);
if ((major === 22 && minor < 19) || major === 23 || (major === 24 && minor < 5)) {
  await import('@oxc-node/core/register');
} else {
  register();
}

function register() {
  /** @type {typeof import('@oxc-node/core') | undefined} */
  let oxc;
  // Most processes find every compiled file in the cache and never load the compiler.
  const getOxc = () => {
    if (!oxc) {
      oxc = /** @type {typeof import('@oxc-node/core')} */ (require('@oxc-node/core'));
      // load() needs the state that the first resolution creates.
      void oxcResolve(import.meta.url, { conditions: [], importAttributes: {} }, (url) => ({ url, format: 'module' }));
    }
    return oxc;
  };
  const oxcResolve = (specifier, context, nextResolve) =>
    getOxc().createResolve({ getCurrentDirectory: () => process.cwd() }, specifier, context, nextResolve);

  // Everything besides the file itself that decides the compiled output.
  const cacheVersion = createHash('sha256');
  for (const file of [
    import.meta.filename,
    require.resolve('@oxc-node/core/package.json'),
    path.join(root, 'tsconfig.json'),
    path.join(root, 'packages/tsconfig/tsconfig.json'),
  ]) {
    cacheVersion.update(readFileSync(file));
  }
  mkdirSync(cacheDir, { recursive: true });

  /** @type {Map<string, Buffer | string>} */
  const tsconfigs = new Map();
  /** @param {string} directory */
  const nearestTsconfig = (directory) => {
    let content = tsconfigs.get(directory);
    if (content === undefined) {
      const file = path.join(directory, 'tsconfig.json');
      if (existsSync(file)) content = readFileSync(file);
      else content = directory === root ? '' : nearestTsconfig(path.dirname(directory));
      tsconfigs.set(directory, content);
    }
    return content;
  };

  const compileCached = (url, context) => {
    const filename = fileURLToPath(url);
    const typescript = readFileSync(filename);
    const key = cacheVersion
      .copy()
      .update(nearestTsconfig(path.dirname(filename)))
      .update(filename)
      .update(typescript)
      .digest('hex');
    const cacheFile = path.join(cacheDir, `${key}.js`);
    try {
      return readFileSync(cacheFile, 'utf8');
    } catch {
      // Do not ask the next hook for the source. A test can add @oxc-node/core/register
      // on top, and its output only works in a process that has the same hooks.
      const loaded = getOxc().load(url, { ...context, format: 'module' }, () => ({
        format: 'module',
        source: typescript,
      }));
      const source = String(loaded.source);
      // Processes compile the same file at the same time, so move a complete file into place.
      const temporary = `${cacheFile}.${process.pid}.${threadId}`;
      try {
        writeFileSync(temporary, source);
        renameSync(temporary, cacheFile);
      } catch {
        // Windows refuses to replace a file that another process reads. That file is complete.
        try {
          rmSync(temporary, { force: true });
        } catch {
          // Windows can also refuse this. A file that stays does no harm.
        }
      }
      return source;
    }
  };

  /** @param {string | undefined} url */
  const isWorkspaceSource = (url) =>
    url !== undefined &&
    url.startsWith(rootUrl) &&
    /^[^?#]*\/src\/[^?#]*\.ts(?:[?#]|$)/.test(url) &&
    !/\/(?:node_modules|fixtures|templates)\//.test(url);
  /** @param {string} url */
  const isTypeScript = (url) => /^[^?#]*\.[cm]?tsx?(?:[?#]|$)/.test(url) && !url.includes('/node_modules/');

  registerHooks({
    resolve(specifier, context, nextResolve) {
      const { importAttributes, parentURL } = context;
      const isRequire = importAttributes === undefined;
      // The compiled code of a file outside of the repository cannot find the helpers by itself.
      if (specifier.startsWith('@oxc-node/core/helpers/') && !parentURL?.startsWith(rootUrl)) {
        const file = require.resolve(specifier);
        return nextResolve(isRequire ? file : pathToFileURL(file).href, context);
      }
      // Only import has attributes. require() uses the extensions registered below.
      if (isRequire) return nextResolve(specifier, context);
      if (isWorkspaceSource(parentURL)) {
        // The compiler writes `./foo.ts` as `./foo.js`.
        if (/^\.\.?\/.*\.js$/.test(specifier)) {
          const url = new URL(`${specifier.slice(0, -'.js'.length)}.ts`, parentURL);
          if (statSync(url, { throwIfNoEntry: false })) {
            return { url: url.href, format: 'module', shortCircuit: true };
          }
        }
      } else if (parentURL !== undefined && isTypeScript(parentURL)) {
        return oxcResolve(specifier, context, nextResolve);
      }
      try {
        const result = nextResolve(specifier, context);
        if (!isTypeScript(result.url) || isWorkspaceSource(result.url)) return result;
      } catch {
        // Continue with the resolution of the compiler.
      }
      // It also finds the module format of TypeScript in a package without a `type`.
      return oxcResolve(specifier, context, nextResolve);
    },
    load(url, context, nextLoad) {
      if (context.importAttributes === undefined) return nextLoad(url, context);
      if (isWorkspaceSource(url)) {
        return { format: 'module', source: compileCached(url, context), shortCircuit: true };
      }
      const result = /** @type {import('node:module').LoadFnOutput} */ (
        context.format === 'commonjs' && !isTypeScript(url)
          ? { format: 'commonjs', shortCircuit: true }
          : (isTypeScript(url) ? getOxc().load : nextLoad)(url, context, nextLoad)
      );
      // Without a source, Node.js loads the file with its CommonJS loader. With one, require()
      // in that file misbehaves before https://github.com/nodejs/node/pull/62920. The CommonJS
      // loader does not know the export names of TypeScript, so use the default import there.
      return result.format === 'commonjs' && url.startsWith('file:') ? { ...result, source: null } : result;
    },
  });

  /** @type {import('@oxc-node/core').OxcTransformer | undefined} */
  let transformer;
  for (const extension of ['.ts', '.mts', '.cts', '.tsx']) {
    // eslint-disable-next-line no-underscore-dangle
    Module._extensions[extension] = (module, filename) => {
      transformer ??= new (getOxc().OxcTransformer)(process.cwd());
      const output = transformer.transform(filename, readFileSync(filename));
      const map = output.sourceMap();
      const comment = map
        ? `\n//# sourceMappingURL=data:application/json;charset=utf-8;base64,${Buffer.from(map).toString('base64')}`
        : '';
      module._compile(`${output.source()}${comment}`, filename);
    };
  }

  process.setSourceMapsEnabled(true);
}
