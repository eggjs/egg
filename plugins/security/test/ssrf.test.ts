import dns from 'node:dns';

import { mm, type MockApplication } from '@eggjs/mock';
import { describe, it, afterAll, beforeAll, expect, afterEach } from 'vite-plus/test';

import * as securityUtils from '../src/lib/utils.ts';
import { getFixtures } from './utils.ts';

let app: MockApplication;

describe('no ssrf config', () => {
  beforeAll(async () => {
    app = mm.app({ baseDir: getFixtures('apps/csrf') });
    await app.ready();
  });

  afterAll(() => app.close());

  afterEach(mm.restore);

  it('should safeCurl work', async () => {
    const ctx = app.createAnonymousContext();
    const url = 'https://127.0.0.1';
    mm.data(app, 'curl', { data: 'response' });
    mm.data(app.agent, 'curl', { data: 'response' });
    mm.data(ctx, 'curl', { data: 'response' });

    let count = 0;
    function mockWarn(msg: string) {
      count++;
      expect(msg).toMatch(/please configure `config.security.ssrf` first/);
    }

    mm(app.logger, 'warn', mockWarn);
    mm(app.agent.logger, 'warn', mockWarn);
    mm(ctx.logger, 'warn', mockWarn);

    const r1 = await app.safeCurl(url);
    const r2 = await app.agent.safeCurl(url);
    const r3 = await ctx.safeCurl(url);
    expect(r1.data).toBe('response');
    expect(r2.data).toBe('response');
    expect(r3.data).toBe('response');
    expect(count).toBe(3);
  });
});

describe('ipBlackList', () => {
  beforeAll(async () => {
    app = mm.app({ baseDir: getFixtures('apps/ssrf-ip-black-list') });
    await app.ready();
  });

  afterAll(() => app.close());

  afterEach(mm.restore);

  it('should safeCurl work', async () => {
    const urls = ['https://127.0.0.1/foo', 'http://10.1.2.3/foo?bar=1', 'https://0.0.0.0/', 'https://www.google.com/'];
    mm.data(dns, 'lookup', '127.0.0.1');
    const ctx = app.createAnonymousContext();

    for (const url of urls) {
      await checkIllegalAddressError(app, url);
      await checkIllegalAddressError(app.agent, url);
      await checkIllegalAddressError(ctx, url);
    }
  });
});

describe('checkAddress', () => {
  beforeAll(async () => {
    app = mm.app({ baseDir: getFixtures('apps/ssrf-check-address') });
    await app.ready();
  });

  afterAll(() => app.close());

  afterEach(mm.restore);

  it('should safeCurl work', async () => {
    const urls = ['https://127.0.0.2/foo', 'https://www.google.com/foo'];
    mm.data(dns, 'lookup', '127.0.0.2');
    const ctx = app.createAnonymousContext();
    for (const url of urls) {
      await checkIllegalAddressError(app, url);
      await checkIllegalAddressError(app.agent, url);
      await checkIllegalAddressError(ctx, url);
    }
  });
});

describe('checkAddress with useHttpClientNext = true', () => {
  beforeAll(async () => {
    app = mm.app({
      baseDir: getFixtures('apps/ssrf-check-address-useHttpClientNext'),
    });
    await app.ready();
  });

  afterAll(() => app.close());

  afterEach(mm.restore);

  it('should safeCurl work', async () => {
    const urls = [
      'https://127.0.0.2/foo',
      // 'https://www.google.com/foo',
      'https://www.baidu.com/foo',
    ];
    mm.data(dns, 'lookup', '127.0.0.2');
    const ctx = app.createAnonymousContext();
    for (const url of urls) {
      await checkIllegalAddressError(app, url);
      await checkIllegalAddressError(app.agent, url);
      await checkIllegalAddressError(ctx, url);
    }
  });
});

describe('ipExceptionList', () => {
  beforeAll(async () => {
    app = mm.app({ baseDir: getFixtures('apps/ssrf-ip-exception-list') });
    await app.ready();
  });

  afterAll(() => app.close());

  afterEach(mm.restore);

  it('should safeCurl work', async () => {
    const ctx = app.createAnonymousContext();
    const url = process.env.CI ? 'https://registry.npmjs.org' : 'https://registry.npmmirror.com';

    const r1 = await app.safeCurl<Record<string, string>>(url, {
      dataType: 'json',
    });
    const r2 = await app.agent.safeCurl(url, { dataType: 'json' });
    const r3 = await ctx.safeCurl(url, { dataType: 'json' });
    expect(r1.status).toBe(200);
    expect(r2.status).toBe(200);
    expect(r3.status).toBe(200);
    // console.log(r1.data);
  });

  it('should safeCurl block illegal address', async () => {
    const urls = [
      'https://127.0.0.1/foo',
      'http://10.1.2.3/foo?bar=1',
      'https://0.0.0.0/',
      // 'https://www.google.com/',
      // 'https://www.baidu.com/',
    ];
    mm.data(dns, 'lookup', '127.0.0.1');
    const ctx = app.createAnonymousContext();

    for (const url of urls) {
      await checkIllegalAddressError(app, url);
      await checkIllegalAddressError(app.agent, url);
      await checkIllegalAddressError(ctx, url);
    }
  });

  // TODO(fengmk2): should request the local server
  it.skip('should safeCurl allow exception ip ', async () => {
    const ctx = app.createAnonymousContext();
    const url = 'https://10.1.1.1';

    let count = 0;
    mm(app, 'curl', async (_url: string, options: any) => {
      if (options.checkAddress('10.1.1.1')) count++;
      return { data: 'response' };
    });
    mm(app.agent, 'curl', async (_url: string, options: any) => {
      if (options.checkAddress('10.1.1.1')) count++;
      return { data: 'response' };
    });
    mm(ctx, 'curl', async (_url: string, options: any) => {
      if (options.checkAddress('10.1.1.1')) count++;
      return { data: 'response' };
    });

    const r1 = await app.safeCurl<string>(url);
    const r2 = await app.agent.safeCurl(url);
    const r3 = await ctx.safeCurl(url);
    expect(r1.data).toBe('response');
    expect(r2.data).toBe('response');
    expect(r3.data).toBe('response');
    expect(count).toBe(3);
  });
});

describe('hostnameExceptionList', () => {
  beforeAll(async () => {
    app = mm.app({ baseDir: getFixtures('apps/ssrf-hostname-exception-list') });
    await app.ready();
  });

  afterAll(() => app.close());

  afterEach(mm.restore);

  it('should safeCurl work', async () => {
    const ctx = app.createAnonymousContext();
    const host = process.env.CI ? 'registry.npmjs.org' : 'registry.npmmirror.com';
    const url = `https://${host}`;
    mm(app, 'curl', async (_url: string, options: any) => {
      options.checkAddress('10.0.0.1', 4, host);
      return 'response';
    });
    mm(app.agent, 'curl', async (_url: string, options: any) => {
      options.checkAddress('10.0.0.1', 4, host);
      return 'response';
    });
    mm(ctx, 'curl', async (_url: string, options: any) => {
      options.checkAddress('10.0.0.1', 4, host);
      return 'response';
    });

    await app.safeCurl(url, { dataType: 'json' });
    await app.agent.safeCurl(url, { dataType: 'json' });
    await ctx.safeCurl(url, { dataType: 'json' });
  });
});

describe('ipBlackList with ipv6 address', () => {
  function buildCheckAddress(ipBlackList: string[], ipExceptionList?: string[]) {
    const config: any = { ssrf: { ipBlackList, ipExceptionList } };
    securityUtils.preprocessConfig(config);
    return config.ssrf.checkAddress as (addresses: any, family: number | string, hostname: string) => boolean;
  }

  it('should block ipv6 address that is in the blacklist', () => {
    const checkAddress = buildCheckAddress(['::1/128', 'fd00::/8']);
    // resolved addresses are `{ address, family }` objects on Node.js >= 20
    expect(checkAddress([{ address: '::1', family: 6 }], 6, 'evil.example.com')).toBe(false);
    expect(checkAddress([{ address: 'fd12::3', family: 6 }], 6, 'evil.example.com')).toBe(false);
    // a public ipv6 address that is not blacklisted is still allowed
    expect(checkAddress([{ address: '2400:cb00::1', family: 6 }], 6, 'example.com')).toBe(true);
  });

  it('should block IPv4-mapped IPv6 address against IPv4 blacklist rules', () => {
    const checkAddress = buildCheckAddress(['127.0.0.1', '10.0.0.0/8']);
    expect(checkAddress([{ address: '::ffff:127.0.0.1', family: 6 }], 6, 'evil.example.com')).toBe(false);
    expect(checkAddress([{ address: '::ffff:10.1.2.3', family: 6 }], 6, 'evil.example.com')).toBe(false);
  });

  // the same config as in README.md
  const ipBlackList = ['10.0.0.0/8', '127.0.0.1', '0.0.0.0/32'];

  it.each([
    '::ffff:7f00:1', // `new URL('http://[::ffff:127.0.0.1]/').hostname`
    '::FFFF:7F00:1',
    '0:0:0:0:0:ffff:127.0.0.1',
    '::ffff:a01:203', // 10.1.2.3
    '::1',
    '0:0:0:0:0:0:0:1',
    '::1%lo',
    '::', // 0.0.0.0
    '::127.0.0.1', // IPv4-compatible
    '64:ff9b::7f00:1', // NAT64
    '64:ff9b::10.1.2.3',
  ])('should block %s with an IPv4 only blacklist', (address) => {
    const checkAddress = buildCheckAddress(ipBlackList);
    expect(checkAddress(address, 6, 'evil.example.com')).toBe(false);
    expect(checkAddress([{ address, family: 6 }], 6, 'evil.example.com')).toBe(false);
  });

  it.each(['2606:4700:4700::1111', '2404:6800:4004:80a::200e', '::ffff:8.8.8.8', '64:ff9b::808:808', '8.8.8.8'])(
    'should allow public address %s',
    (address) => {
      const checkAddress = buildCheckAddress(ipBlackList);
      expect(checkAddress(address, 6, 'example.com')).toBe(true);
    },
  );

  it('should apply an IPv4 exception to the embedded IPv4 address', () => {
    const checkAddress = buildCheckAddress(ipBlackList, ['10.1.1.1', '10.10.0.1/24']);
    expect(checkAddress('::ffff:10.1.1.1', 6, 'host')).toBe(true);
    expect(checkAddress('::ffff:10.10.0.200', 6, 'host')).toBe(true);
    expect(checkAddress('::ffff:10.10.1.1', 6, 'host')).toBe(false);
  });

  it('should compare prefixes that end inside a byte', () => {
    const checkAddress = buildCheckAddress(['fc00::/7', 'fe80::/10', '172.16.0.0/12']);
    for (const address of ['fc00::1', 'fdff::1', 'fe80::1', 'febf::1', '172.16.0.1', '172.31.255.255']) {
      expect(checkAddress(address, 0, 'host')).toBe(false);
    }
    for (const address of ['fbff::1', 'fe00::1', 'fec0::1', '172.15.0.1', '172.32.0.1']) {
      expect(checkAddress(address, 0, 'host')).toBe(true);
    }
  });

  it('should block a value that is not an IP address', () => {
    const checkAddress = buildCheckAddress(ipBlackList);
    expect(checkAddress('not-an-ip', 4, 'host')).toBe(false);
  });

  it.each(['1.2.3.4/-5', '1.2.3.4/33', '::1/129', '10.0.0.0/8/9', '10.0.0.0/', '10.0.0.0/a', 'example.com'])(
    'should throw on invalid rule %s',
    (rule) => {
      expect(() => buildCheckAddress([rule])).toThrow(`invalid CIDR subnet: ${rule}`);
    },
  );

  it('should respect ipExceptionList for ipv6 address', () => {
    const checkAddress = buildCheckAddress(['::/0'], ['::1/128']);
    // ::1 is in the exception list, allowed even though ::/0 blacklists everything
    expect(checkAddress([{ address: '::1', family: 6 }], 6, 'host')).toBe(true);
    // another ipv6 address is blocked by ::/0
    expect(checkAddress([{ address: 'fd00::1', family: 6 }], 6, 'host')).toBe(false);
  });
});

async function checkIllegalAddressError(instance: any, url: string) {
  try {
    await instance.safeCurl(url);
    throw new Error('should not execute');
  } catch (err: any) {
    expect(err.name).toBe('IllegalAddressError');
    expect(err.message).toMatch(/illegal address/);
  }
}
