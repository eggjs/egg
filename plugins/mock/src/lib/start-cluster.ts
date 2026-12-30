#!/usr/bin/env node

import assert from 'node:assert';
import { debuglog } from 'node:util';

import { importModule } from '@eggjs/utils';
import { detectPort } from 'detect-port';
import { isAsyncFunction } from 'is-type-of';

const debug = debuglog('egg/mock/lib/start-cluster');

// The workers listen on their ports about a second after the check here. The system can give a
// random free port to another process in that time, for example to a request of a parallel test.
// It takes these ports from 32768 (Linux) or 49152 (macOS, Windows), so choose lower ones.
const FIRST_PORT = 20000;
// An odd number, because the PIDs of Windows are multiples of 4.
const PORT_COUNT = 5999;

/**
 * Find a free port for this cluster. Every cluster has its own process, so the PID keeps clusters
 * that start at the same time apart.
 */
async function detectClusterPort(firstPort: number, usedPort?: number): Promise<number> {
  const port = await detectPort(firstPort + (process.pid % PORT_COUNT));
  return port === usedPort ? detectPort(port + 1) : port;
}

// if (process.env.EGG_BIN_PREREQUIRE) {
//   require('./prerequire');
// }

async function main() {
  const options = JSON.parse(process.argv[2]);
  // Preserve explicit ports, including zero (use the application's config).
  options.port ??= await detectClusterPort(FIRST_PORT);
  options.clusterPort ??= await detectClusterPort(FIRST_PORT + PORT_COUNT, options.port);
  debug('startCluster with options: %o', options);
  const { startCluster } = await importModule(options.framework);
  assert(
    isAsyncFunction(startCluster),
    `framework(${options.framework}) should export startCluster as an async function`,
  );
  await startCluster(options);
}

await main();
