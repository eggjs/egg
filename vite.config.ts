import { defineConfig } from 'vite-plus';

import { workspacePackages } from './scripts/pack.ts';

const isCI = Boolean(process.env.CI);
const isWindowsCI = isCI && process.platform === 'win32';

// In CI, emit a Vitest JSON report next to the benchmark harness so the
// "Report parallelism metrics" step can summarize the real gating run.
// execution.json records effective project options: file-based projects do not
// inherit the root pool/isolate options. Keep this path in sync with the metrics step
// in .github/workflows/ci.yml. Locally we keep the default reporter only.
const CI_VITEST_JSON = 'benchmark/ci-test/ci-run/vitest-results.json';

export default defineConfig(async ({ command }) => ({
  pack: command === 'build' ? await workspacePackages() : [],
  run: {
    tasks: {
      // CI runs the non-coverage test shards through `vp run test:ci`, so a shard
      // whose inputs match a cached run replays it instead of running again.
      // Keep the flags in sync with the `test` script.
      'test:ci': {
        command: 'vp test run --bail 1 --retry 2 --testTimeout 20000 --hookTimeout 20000',
        cache: {
          // vite-task fingerprints `node` by name only, so CI passes the exact
          // Node.js version in CI_NODE_VERSION.
          env: ['CI_NODE_VERSION', 'CI_TEST_REPORT', 'CI_COVERAGE_REPORT'],
          // Tests read service, runner, and GitHub variables; pass them all through.
          untrackedEnv: ['*'],
          // tegg's module scan walks the framework through its `node_modules/egg` link and lists
          // the test fixtures that egg's own tests write into (`.egg`, `logs`, `app/public`).
          // vite-task records those writes under `packages/egg`, so the listings under the link
          // would never match a fresh checkout. The tests read the same files through `packages/`.
          input: [{ auto: true }, '!node_modules/*/test/**', '!node_modules/@*/*/test/**'],
          // Restore only the reports that later CI steps read.
          output: ['benchmark/ci-test/ci-run/**'],
        },
      },
    },
  },
  fmt: {
    printWidth: 120,
    singleQuote: true,
    ignorePatterns: [
      'tegg/core/loader/test/fixtures/modules/loader-failed/AppRepo.ts',
      'tegg/core/aop-runtime/test/aop-runtime.test.ts',
      'packages/core/test/fixtures/load_dirs/syntax_error/*',
      'packages/core/test/fixtures/syntaxerror/*',
      'packages/core/test/fixtures/load_context_syntax_error/**/*',
      'CHANGELOG.md',
      '/package.json',
    ],
    sortImports: {
      groups: [['type-import'], 'builtin', ['external', 'internal'], ['parent', 'sibling', 'index'], ['unknown']],
      newlinesBetween: true,
      order: 'asc',
    },
    // Keep the import order in documentation examples.
    overrides: [{ files: ['**/*.md'], options: { sortImports: false } }],
    yaml: {
      singleQuote: true,
    },
  },
  lint: {
    jsPlugins: [
      '@e18e/eslint-plugin',
      {
        name: 'vite-plus',
        specifier: 'vite-plus/oxlint-plugin',
      },
    ],
    env: {
      node: true,
    },
    ignorePatterns: [
      '**/test/fixtures/**',
      'tegg/benchmark/http',
      'tools/create-egg/src/templates/egg3-tegg',
      'tools/create-egg/src/templates/egg3-simple-ts/test',
    ],
    rules: {
      'no-unused-vars': 'error',
      'preserve-caught-error': 'error',
      'e18e/prefer-array-at': 'error',
      'e18e/prefer-array-fill': 'error',
      'e18e/prefer-includes': 'error',
      'e18e/prefer-nullish-coalescing': 'error',
      'e18e/prefer-object-has-own': 'error',
      'e18e/prefer-url-canparse': 'error',
      'e18e/prefer-array-from-map': 'error',
      'e18e/prefer-timer-args': 'error',
      'e18e/prefer-date-now': 'error',
      'e18e/prefer-regex-test': 'error',
      'e18e/prefer-array-some': 'error',
      'e18e/prefer-string-fromcharcode': 'error',
      'vite-plus/prefer-vite-plus-imports': 'error',
    },
    overrides: [
      {
        files: [
          'tools/create-egg/src/templates/**',
          'tools/egg-bin/src/**',
          'plugins/mock/src/setup_vitest.ts',
          'tegg/core/vitest/src/runner.ts',
        ],
        rules: {
          'vite-plus/prefer-vite-plus-imports': 'off',
        },
      },
    ],
    options: {
      typeAware: true,
      typeCheck: true,
    },
  },
  test: {
    pool: 'threads',
    isolate: false,
    reporters: [
      'default',
      ...(isCI ? [['json', { outputFile: CI_VITEST_JSON }] as ['json', { outputFile: string }]] : []),
      ...(process.env.CI_TEST_REPORT === '1' ? ['./scripts/ci-reporter.ts'] : []),
      ...(process.env.CI_COVERAGE_REPORT === '1'
        ? [['blob', { outputFile: 'benchmark/ci-test/ci-run/blob.json' }] as ['blob', { outputFile: string }]]
        : []),
    ],
    // Windows CI is more contention-sensitive than posix, so we cap the thread
    // pool. Use the full standard `windows-latest` runner (4 vCPU) instead of the
    // previous hard cap of 2; the suite already retries flaky tests (--retry 2).
    ...(isWindowsCI
      ? {
          maxWorkers: 4,
        }
      : {}),
    projects: [
      'packages/*',
      'plugins/*',
      'tools/create-egg',
      'tegg/core/*',
      'tegg/plugin/*',
      'tegg/standalone/*',
      // FIXME: enable this will cause one test file run twice
      // {
      //   extends: true,
      //   test: {
      //     include: ['**/test/**/*.test.ts'],
      //     exclude: ['**/test/fixtures/**', '**/node_modules/**', '**/dist/**'],
      //   },
      // },
    ],
    coverage: {
      provider: 'v8',
      exclude: ['**/test/**'],
    },
    hookTimeout: 20000,
    testTimeout: 20000,
    env: {
      // disable tegg plugins by default on unittest, make test speed up
      DISABLE_TEGG_PLUGINS: 'true',
      // Transpile runtime `import()` of .ts files (egg loader resolving
      // fixtures/plugins/app code, and the workspace `src` exports under
      // node_modules) with oxc-node — noticeably faster than tsx and it handles
      // decorators correctly. Requires @oxc-node/core >= 0.1.0, which fixes the
      // earlier "Cannot read properties of undefined (reading 'mode')" crash.
      NODE_OPTIONS: '--import=@oxc-node/core/register',
    },
    // poolOptions: {
    //   forks: {
    //     execArgv: [
    //       // TODO: aop plugin required this flag, otherwise there will be a SyntaxError: Invalid or unexpected token
    //       '--import=tsx/esm',
    //       // TODO: TypeScript enum is not supported in strip-only mode
    //       // '--experimental-transform-types',
    //     ],
    //   },
    // },
    fsModuleCache: true,
  },
}));
