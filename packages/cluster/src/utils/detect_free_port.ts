import { detectPort } from 'detect-port';

/**
 * Find a port that is free on all addresses, and that is not one of the ports that are used later.
 */
export async function detectFreePort(usedPorts: unknown[] = []): Promise<number> {
  let port: number;
  do {
    port = await detectPort();
  } while (usedPorts.includes(port));
  return port;
}
