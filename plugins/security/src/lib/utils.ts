import { isIP } from 'node:net';
import { normalize } from 'node:path';

import IP from '@eggjs/ip';
import type { PathMatchingFun } from '@eggjs/path-matching';
import type { Context } from 'egg';
import matcher from 'matcher';

import type { SecurityConfig, LookupAddress } from '../config/config.default.ts';

/**
 * Check whether a domain is in the safe domain white list or not.
 * @param {String} domain The inputted domain.
 * @param {Array<string>} whiteList The white list for domain.
 * @return {Boolean} If the `domain` is in the white list, return true; otherwise false.
 */
export function isSafeDomain(domain: string, whiteList: string[]): boolean {
  // domain must be string, otherwise return false
  if (typeof domain !== 'string') return false;
  // Ignore case sensitive first
  domain = domain.toLowerCase();
  // add prefix `.`, because all domains in white list start with `.`
  const hostname = '.' + domain;

  return whiteList.some((rule) => {
    // Check whether we've got '*' as a wild character symbol
    if (rule.includes('*')) {
      return matcher.isMatch(domain, rule);
    }
    // If domain is an absolute path such as `http://...`
    // We can directly check whether it directly equals to `domain`
    // And we don't need to cope with `endWith`.
    if (domain === rule) return true;
    // ensure wwweggjs.com not match eggjs.com
    if (!rule.startsWith('.')) rule = `.${rule}`;
    return hostname.endsWith(rule);
  });
}

export function isSafePath(path: string, ctx: Context): boolean {
  path = '.' + path;
  if (path.includes('%')) {
    try {
      path = decodeURIComponent(path);
    } catch {
      if (ctx.app.config.env === 'local' || ctx.app.config.env === 'unittest') {
        // not under production environment, output log
        ctx.coreLogger.warn('[@eggjs/security: dta global block] : decode file path %j failed.', path);
      }
    }
  }
  const normalizePath = normalize(path);
  return !(normalizePath.startsWith('../') || normalizePath.startsWith('..\\'));
}

export function checkIfIgnore(opts: { enable: boolean; matching?: PathMatchingFun }, ctx: Context): boolean {
  // check opts.enable first
  if (!opts.enable) return true;
  return !opts.matching?.(ctx);
}

const IP_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const topDomains: Record<string, number> = {};
['.net.cn', '.gov.cn', '.org.cn', '.com.cn'].forEach((item) => {
  topDomains[item] = 2 - item.split('.').length;
});

export function getCookieDomain(hostname: string): string {
  // TODO(fengmk2): support ipv6
  if (IP_RE.test(hostname)) {
    return hostname;
  }
  // app.test.domain.com => .test.domain.com
  // app.stable.domain.com => .domain.com
  // app.domain.com => .domain.com
  // domain=.domain.com;
  const splits = hostname.split('.');
  let index = -2;

  // only when `*.test.*.com` set `.test.*.com`
  if (splits.length >= 4 && splits[splits.length - 3] === 'test') {
    index = -3;
  }
  let domain = getDomain(splits, index);
  if (topDomains[domain]) {
    // app.foo.org.cn => .foo.org.cn
    domain = getDomain(splits, index + topDomains[domain]);
  }
  return domain;
}

function getDomain(splits: string[], index: number): string {
  return '.' + splits.slice(index).join('.');
}

export function merge(origin: Record<string, any>, opts?: Record<string, any>): Record<string, any> {
  if (!opts) {
    return origin;
  }
  const res: Record<string, any> = {};

  const originKeys = Object.keys(origin);
  for (let i = 0; i < originKeys.length; i++) {
    const key = originKeys[i];
    res[key] = origin[key];
  }

  const keys = Object.keys(opts);
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i];
    res[key] = opts[key];
  }
  return res;
}

export function preprocessConfig(config: SecurityConfig): void {
  // transfer ssrf.ipBlackList to ssrf.checkAddress
  // ssrf.ipExceptionList can easily pick out unwanted ips from ipBlackList
  // checkAddress has higher priority than ipBlackList
  const ssrf = config.ssrf;
  if (ssrf && ssrf.ipBlackList && !ssrf.checkAddress) {
    const blackList = ssrf.ipBlackList.map(getContains);
    const exceptionList = (ssrf.ipExceptionList || []).map(getContains);
    const hostnameExceptionList = ssrf.hostnameExceptionList;
    ssrf.checkAddress = (
      ipAddresses: string | LookupAddress | (string | LookupAddress)[],
      _family: number | string,
      hostname: string,
    ): boolean => {
      // Check white hostname first
      if (hostname && hostnameExceptionList) {
        if (hostnameExceptionList.includes(hostname)) {
          return true;
        }
      }
      // ipAddresses will be array address on Node.js >= 20
      // [
      //   { address: '220.181.125.241', family: 4 },
      //   { address: '240e:964:ea02:b00:3::3ec', family: 6 }
      // ]
      if (!Array.isArray(ipAddresses)) {
        ipAddresses = [ipAddresses];
      }
      for (const ipAddress of ipAddresses) {
        let address: string;
        if (typeof ipAddress === 'string') {
          address = ipAddress;
        } else {
          address = ipAddress.address;
        }
        const buffer = parseIP(address);
        // the rules cannot be checked against something that is not an IP address
        if (!buffer) {
          return false;
        }
        // An IPv6 address that carries an IPv4 address reaches that IPv4 host,
        // so it has to pass the IPv4 rules as well
        const embedded = getEmbeddedIPv4(buffer);
        for (const candidate of embedded ? [buffer, embedded] : [buffer]) {
          // check white list first
          for (const exception of exceptionList) {
            if (exception(candidate)) {
              return true;
            }
          }
          // check black list
          for (const contains of blackList) {
            if (contains(candidate)) {
              return false;
            }
          }
        }
      }
      // default allow
      return true;
    };
  }

  // Make sure that `whiteList` or `protocolWhiteList` is case insensitive
  config.domainWhiteList = config.domainWhiteList || [];
  config.domainWhiteList = config.domainWhiteList.map((domain: string) => domain.toLowerCase());

  config.protocolWhiteList = config.protocolWhiteList || [];
  config.protocolWhiteList = config.protocolWhiteList.map((protocol: string) => protocol.toLowerCase());

  // Make sure refererWhiteList is case insensitive
  if (config.csrf && config.csrf.refererWhiteList) {
    config.csrf.refererWhiteList = config.csrf.refererWhiteList.map((ref: string) => ref.toLowerCase());
  }

  // Directly converted to Set collection by a private property (not documented),
  // And we NO LONGER need to do conversion in `foreach` again and again in `lib/helper/surl.ts`.
  const protocolWhiteListSet = new Set(config.protocolWhiteList);
  protocolWhiteListSet.add('http');
  protocolWhiteListSet.add('https');
  protocolWhiteListSet.add('file');
  protocolWhiteListSet.add('data');

  Object.defineProperty(config, '__protocolWhiteListSet', {
    value: protocolWhiteListSet,
    enumerable: false,
  });
}

export function getFromUrl(url: string, prop: string): string | null {
  try {
    const parsed = new URL(url);
    return Reflect.get(parsed, prop);
  } catch {
    return null;
  }
}

/**
 * Parse an IP address to its bytes (4 for IPv4, 16 for IPv6), so that every
 * textual form of one address compares equal.
 */
function parseIP(address: string): Buffer | undefined {
  // `fe80::1%eth0` => `fe80::1`
  const ip = address.split('%', 1)[0];
  return isIP(ip) ? IP.toBuffer(ip) : undefined;
}

// `@eggjs/ip`'s `cidrSubnet().contains()` only supports IPv4
function getContains(rule: string): (address: Buffer) => boolean {
  const [ip, prefix, ...rest] = rule.split('/');
  const base = parseIP(ip);
  const bits = base ? base.length * 8 : 0;
  const prefixLength = prefix === undefined ? bits : /^\d+$/.test(prefix) ? Number(prefix) : Number.NaN;
  if (!base || rest.length > 0 || !(prefixLength <= bits)) {
    throw new Error(`invalid CIDR subnet: ${rule}`);
  }
  const wholeBytes = Math.floor(prefixLength / 8);
  const mask = (0xff << (8 - (prefixLength % 8))) & 0xff;
  return (address) =>
    address.length === base.length &&
    address.subarray(0, wholeBytes).equals(base.subarray(0, wholeBytes)) &&
    (mask === 0 || (address[wholeBytes] & mask) === (base[wholeBytes] & mask));
}

const IPV6_LOOPBACK = IP.toBuffer('::1');
// The last 4 bytes after these 96-bit prefixes are an IPv4 address:
// IPv4-mapped, NAT64 (RFC 6052) and the deprecated IPv4-compatible form
const IPV4_EMBEDDED_PREFIXES = ['::ffff:0:0', '64:ff9b::', '::'].map((ip) => IP.toBuffer(ip).subarray(0, 12));

function getEmbeddedIPv4(address: Buffer): Buffer | undefined {
  if (address.length !== 16) return;
  if (address.equals(IPV6_LOOPBACK)) return IP.toBuffer('127.0.0.1');
  if (IPV4_EMBEDDED_PREFIXES.some((prefix) => prefix.equals(address.subarray(0, 12)))) {
    return address.subarray(12);
  }
}
