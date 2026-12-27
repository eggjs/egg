import { detectPort } from 'detect-port';

/**
 * Find a port that is free on all addresses, and that is not one of the ports that are used later.
 *
 * Without a port, `detectPort()` only checks the external address of the machine, but the cluster
 * client and the sticky workers listen on 127.0.0.1. With a port, it checks all addresses.
 */
export async function detectFreePort(usedPorts: unknown[] = []): Promise<number> {
  let port: number;
  do {
    port = await detectPort(await detectPort());
  } while (usedPorts.includes(port));
  return port;
}
