import os from 'node:os';
import path from 'node:path';

import { extractCommandParameters } from './command.js';
import { readJsonIfExists, readTextIfExists } from './fs.js';

export async function collectEnvironment(command) {
  const [packageJson, vitestConfig, execution] = await Promise.all([
    readJsonIfExists(path.resolve(process.cwd(), 'package.json')),
    readVitestConfigDefaults(path.resolve(process.cwd(), 'vite.config.ts')),
    process.env.CI_TEST_REPORT === '1'
      ? readJsonIfExists(path.resolve(process.cwd(), 'benchmark/ci-test/ci-run/execution.json'))
      : null,
  ]);
  const cpus = os.cpus();
  const availableParallelism = typeof os.availableParallelism === 'function' ? os.availableParallelism() : cpus.length;
  // Prefer resolved project settings from the gating run. Retain the historical
  // root-config estimate for local benchmark runs without an execution report.
  const isWindowsCI = Boolean(process.env.CI) && os.platform() === 'win32';
  const workerCeiling =
    execution?.workerCeiling ??
    (isWindowsCI && typeof vitestConfig?.maxWorkers === 'number' ? vitestConfig.maxWorkers : availableParallelism);
  const commandParameters = extractCommandParameters(command);
  const projects = execution?.projects ?? null;

  return {
    arch: os.arch(),
    availableParallelism,
    ci: Boolean(process.env.CI),
    commandParameters,
    cpuCount: cpus.length,
    cpuModel: cpus[0]?.model ?? 'unknown',
    cwd: process.cwd(),
    env: pickEnv([
      'CI',
      'GITHUB_ACTIONS',
      'GITHUB_EVENT_NAME',
      'GITHUB_REF',
      'GITHUB_RUN_ATTEMPT',
      'GITHUB_RUN_ID',
      'GITHUB_SHA',
      'NODE_ENV',
      'RUNNER_ARCH',
      'RUNNER_NAME',
      'RUNNER_OS',
      'VITEST_MAX_THREADS',
      'VITEST_MIN_THREADS',
      'VITEST_POOL_ID',
    ]),
    loadavg: os.loadavg(),
    node: process.version,
    packageManager: packageJson?.packageManager ?? null,
    platform: os.platform(),
    resolvedProjects: projects,
    release: os.release(),
    totalMemoryBytes: os.totalmem(),
    vitestConfig,
    // File-based projects ignore the root `pool` and `isolate` options, so report
    // what each project resolved in the gating run. Runs without execution.json
    // fall back to the command flags, which Vitest applies to every project.
    vitestOptions: {
      isolate: summarizeProjectOption(projects, 'isolate') ?? lastOptionValue(commandParameters.isolate),
      pool: summarizeProjectOption(projects, 'pool') ?? lastOptionValue(commandParameters.pool),
    },
    workerCeiling,
  };
}

/**
 * Summarize one resolved option across projects: the shared value, or each
 * value with its project count when projects differ. Returns null when no
 * project reports the option.
 */
export function summarizeProjectOption(projects, key) {
  const counts = new Map();
  for (const project of projects ?? []) {
    const value = project[key] ?? null;
    counts.set(value, (counts.get(value) ?? 0) + 1);
  }
  if (counts.size <= 1) {
    return counts.keys().next().value ?? null;
  }
  return Array.from(
    counts,
    ([value, count]) => `${value ?? 'n/a'} (${count} ${count === 1 ? 'project' : 'projects'})`,
  ).join(', ');
}

function lastOptionValue(values) {
  return values.at(-1)?.value ?? null;
}

function pickEnv(names) {
  const values = {};
  for (const name of names) {
    if (process.env[name] !== undefined) {
      values[name] = process.env[name];
    }
  }
  return values;
}

async function readVitestConfigDefaults(configPath) {
  const source = await readTextIfExists(configPath);
  if (!source) {
    return null;
  }
  return {
    coverageProvider: matchStringProperty(source, 'provider'),
    maxWorkers: matchNumberProperty(source, 'maxWorkers'),
  };
}

function matchNumberProperty(source, property) {
  const match = new RegExp(`^\\s*(?!//|/\\*)${escapeRegExp(property)}:\\s*(\\d+)`, 'm').exec(source);
  return match ? Number(match[1]) : null;
}

function matchStringProperty(source, property) {
  const match = new RegExp(`^\\s*(?!//|/\\*)${escapeRegExp(property)}:\\s*['"]([^'"]+)['"]`, 'm').exec(source);
  return match?.[1] ?? null;
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
