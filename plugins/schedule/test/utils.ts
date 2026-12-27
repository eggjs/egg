import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { vi } from 'vite-plus/test';

export function getFixtures(name: string): string {
  return path.join(import.meta.dirname, 'fixtures', name);
}

export function getCoreLogContent(name: string): string {
  const logPath = getFixtures(`${name}/logs/${name}/egg-web.log`);
  return fs.readFileSync(logPath, 'utf8');
}

export function getLogContent(name: string): string {
  const logPath = getFixtures(`${name}/logs/${name}/${name}-web.log`);
  return fs.readFileSync(logPath, 'utf8');
}

export function getAgentLogContent(name: string): string {
  const logPath = getFixtures(`${name}/logs/${name}/egg-agent.log`);
  return fs.readFileSync(logPath, 'utf8');
}

export function getScheduleLogContent(name: string): string {
  const logPath = getFixtures(`${name}/logs/${name}/egg-schedule.log`);
  return fs.readFileSync(logPath, 'utf8');
}

export function contains(content: string, match: string | RegExp): number {
  return content.split('\n').filter((line) => {
    return match instanceof RegExp ? match.test(line) : line.includes(match);
  }).length;
}

/**
 * The ids of the processes that executed a task, for each of its jobs.
 */
export function getExecutors(scheduleLog: string, file: string): Set<string>[] {
  const jobs = new Map<string, Set<string>>();
  for (const [, pid, job, key] of scheduleLog.matchAll(/ INFO (\d+) \[Job#(\d+)\] (\S+) execute succeed/g)) {
    if (!key.endsWith(file)) continue;
    const executors = jobs.get(job);
    if (executors) executors.add(pid);
    else jobs.set(job, new Set([pid]));
  }
  return Array.from(jobs.values());
}

/**
 * Wait until `check` passes, then check it again after a pause.
 * Use it for exact counts: a run that should not happen, such as the same task
 * in a second worker, writes its log line a moment after the expected one.
 * The tasks must not run again, or a slow process counts the next run too.
 */
export async function waitForStable(check: () => void): Promise<void> {
  await vi.waitFor(check, { timeout: 10000, interval: 100 });
  await sleep(500);
  check();
}
