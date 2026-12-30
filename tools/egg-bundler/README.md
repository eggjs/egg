# @eggjs/egg-bundler

Bundle an Egg application into a deployable CommonJS artifact.

The bundler is used by `egg-bin bundle` and is also available as a programmatic
API for tooling that needs to build bundles directly.

## Usage

```ts
import { bundle } from '@eggjs/egg-bundler';

await bundle({
  baseDir: '/path/to/app',
  outputDir: './dist-bundle',
  framework: 'egg',
  mode: 'production',
  pack: {
    resolve: {
      alias: {
        'some-package': '/path/to/app/node_modules/some-package/index.js',
      },
    },
  },
});
```

`outputDir` is resolved from `baseDir` when it is relative. The default manifest
path is `<baseDir>/.egg/manifest.json`.

Applications can also provide stable bundle configuration in
`<baseDir>/module.yml`. The supported schema is:

```yaml
bundle:
  runtimeAssets:
    # Optional. When omitted, defaults to app.
    # When present, this list replaces the default runtime asset scan roots.
    roots:
      - app
    # Optional. When omitted, defaults to app/public, app/assets, and app/static.
    # When present, this list replaces the default force-copy directories.
    forceCopyDirs:
      - app/public
      - app/assets
      - app/static
  pack:
    resolve:
      alias:
        some-package: ./node_modules/some-package/index.js
```

Dot-relative alias targets are resolved from `baseDir`; package-style and
absolute targets are passed through. Aliases supplied directly through the
programmatic `pack.resolve.alias` option override aliases with the same key from
`module.yml`. `runtimeAssets.forceCopyDirs` entries are bundle-output relative
paths that are copied even when their files use source-like extensions such as
`.js` or `.ts`. `runtimeAssets.roots` entries are baseDir-relative directories
that are scanned for runtime assets and preserve that same relative path in the
bundle output.

If the startup manifest is missing, the bundler generates it by starting the app
with `metadataOnly: true`. In that mode Egg skips the agent and normal boot
lifecycle, runs `loadMetadata()` hooks, and the manifest generation child
process exits after writing the manifest, so registered `beforeClose` hooks do
not run.

If the child process loses its IPC connection to the bundler, it exits with
code 1. If manifest generation fails, the bundler reports the child's nonzero
exit code or termination signal.

## Options

| Option                        | Description                                                                     |
| ----------------------------- | ------------------------------------------------------------------------------- |
| `baseDir`                     | Application root directory. Required.                                           |
| `outputDir`                   | Output directory for the bundled artifact. Required.                            |
| `manifestPath`                | Path to `manifest.json`. Defaults to `<baseDir>/.egg/manifest.json`.            |
| `framework`                   | Framework package specifier. Defaults to `egg`; absolute paths are unsupported. |
| `mode`                        | Build mode, `production` or `development`. Defaults to `production`.            |
| `target`                      | Runtime shape, `single` or `cluster`. Defaults to `single`.                     |
| `tegg`                        | Accepted by `BundlerConfig`, but not applied by the current implementation yet. |
| `externals.force`             | Package names to always keep external.                                          |
| `externals.inline`            | Package names to force inline even if auto-detected as external.                |
| `runtimeAssets.roots`         | BaseDir-relative runtime asset scan roots; overrides `module.yml`.              |
| `runtimeAssets.forceCopyDirs` | Relative dirs copied even for source-like files; overrides `module.yml`.        |
| `pack.buildFunc`              | Test hook for replacing the real `@utoo/pack` build entry.                      |
| `pack.rootPath`               | Override the monorepo workspace root used by `@utoo/pack`.                      |
| `pack.resolve.alias`          | Application-supplied `@utoo/pack` resolve aliases; overrides `module.yml`.      |

## Result

`bundle()` resolves with:

| Field          | Description                                                |
| -------------- | ---------------------------------------------------------- |
| `outputDir`    | Absolute output directory.                                 |
| `files`        | Sorted absolute paths for files written into the artifact. |
| `manifestPath` | Absolute path to `bundle-manifest.json`.                   |

## Running The Bundle

```bash
cd dist-bundle
node worker.js
```

The generated worker entry runs the app in Egg's single-process mode and serves
framework file discovery/module resolution from the inlined bundle map.

With `target: 'cluster'`, the bundler emits two role-specific, self-contained
files instead: `app_worker.js` and `agent_worker.js`. The supported CLI path is:

```bash
egg-bin bundle --cluster
egg-scripts start --bundle --bundle-dir ./dist-bundle
```

Programmatic launchers pass the files to `@eggjs/cluster` as `appWorkerFile` and
`agentWorkerFile`. The role is baked into each entry and is not selected from an
environment variable at runtime. Snapshot builds force single-file packaging,
so shared source dependencies are inlined separately into both worker files
rather than emitted as a common runtime chunk.

See [output-structure.md](./docs/output-structure.md) for artifact layout,
externals behavior, and current limitations.
