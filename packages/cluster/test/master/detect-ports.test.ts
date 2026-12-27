import { strict as assert } from 'node:assert';

import { describe, it, vi } from 'vite-plus/test';

import { Master, type MasterOptions } from '../../src/master.ts';

vi.mock('detect-port', () => ({ detectPort: async () => 34567 }));

describe('Master.detectPorts()', () => {
  async function detectPorts(options: Partial<MasterOptions>) {
    const master: Master = Object.create(Master.prototype);
    master.options = options as MasterOptions;
    master.log = vi.fn();
    await master.detectPorts();
    return master.options;
  }

  it.each([undefined, 0])('detects a cluster port when clusterPort is %s', async (clusterPort) => {
    const options = await detectPorts({ clusterPort });
    assert.equal(options.clusterPort, 34567);
  });

  it('keeps the specified cluster port while detecting the sticky worker port', async () => {
    const options = await detectPorts({ clusterPort: 34568, sticky: true });
    assert.equal(options.clusterPort, 34568);
    assert.equal(options.stickyWorkerPort, 34567);
  });
});
