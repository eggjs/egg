// Balances the main test suite over CI shards by the time the files take. Vitest
// splits files by a hash of their path, so one shard can take much longer than another.

// Files that are not in the table are fast unit tests.
const UNKNOWN_FILE_SECONDS = 0.2;
// Each worker imports the packages of a project once, so a project costs this much per shard.
const PROJECT_SECONDS = 2;
// Keep the small files of a project together, up to this size.
const GROUP_SECONDS = 15;

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function groupByProject(files, durations) {
  const projects = new Map();
  for (const file of files) {
    const entry = { file, seconds: durations[file.path] ?? UNKNOWN_FILE_SECONDS };
    const project = projects.get(file.project);
    if (project) project.push(entry);
    else projects.set(file.project, [entry]);
  }
  return Array.from(projects.values(), (entries) => ({
    entries: entries.sort((a, b) => b.seconds - a.seconds || compare(a.file.path, b.file.path)),
    seconds: entries.reduce((total, entry) => total + entry.seconds, PROJECT_SECONDS),
  }));
}

/**
 * Splits files into shards that take about the same time. Every file is in exactly one shard.
 * @template {{ project: string; path: string }} T
 * @param {T[]} files
 * @param {number} count
 * @param {Record<string, number>} durations seconds by path, relative to the repository root
 * @returns {T[][]}
 */
export function splitShards(files, count, durations) {
  const groups = [];
  for (const { entries } of groupByProject(files, durations)) {
    let group;
    for (const entry of entries) {
      if (!group || group.seconds + entry.seconds > GROUP_SECONDS) {
        group = { seconds: PROJECT_SECONDS, entries: [] };
        groups.push(group);
      }
      group.seconds += entry.seconds;
      group.entries.push(entry);
    }
  }
  groups.sort((a, b) => b.seconds - a.seconds || compare(a.entries[0].file.path, b.entries[0].file.path));

  const shards = Array.from({ length: count }, () => ({ seconds: 0, files: [] }));
  for (const group of groups) {
    const shard = shards.reduce((least, candidate) => (candidate.seconds < least.seconds ? candidate : least));
    shard.seconds += group.seconds;
    shard.files.push(...group.entries.map((entry) => entry.file));
  }
  return shards.map((shard) => shard.files);
}

/**
 * Orders files so that the slow ones start first and the workers finish at about the same time.
 * The files of a project stay together, because workers are only reused within a project.
 * @template {{ project: string; path: string }} T
 * @param {T[]} files
 * @param {Record<string, number>} durations
 * @returns {T[]}
 */
export function orderFiles(files, durations) {
  return groupByProject(files, durations)
    .sort((a, b) => b.seconds - a.seconds || compare(a.entries[0].file.path, b.entries[0].file.path))
    .flatMap(({ entries }) => entries.map((entry) => entry.file));
}
