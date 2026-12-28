import { createRequire } from 'node:module';
import { debuglog } from 'node:util';

import { getRequire } from '@eggjs/utils';

import { injectContext } from './lib/inject_context.ts';

const debug = debuglog('egg/mock/inject_mocha');

/**
 * Find active node mocha instances.
 */
function findNodeJSMocha() {
  let children: any;
  if (typeof require === 'function') {
    children = require.cache || {};
  } else {
    // FIXME: not work on ESM
    children = getRequire().cache || {};
    debug('createRequire on esm');
  }

  return Object.keys(children)
    .filter(function (child) {
      const val = children[child].exports;
      return typeof val === 'function' && val.name === 'Mocha';
    })
    .map(function (child) {
      return children[child].exports;
    });
}

let modules = findNodeJSMocha();
if (modules.length === 0) {
  // This file is loaded before Mocha, for example by `mocha --import`
  try {
    createRequire(import.meta.url)('mocha');
    modules = findNodeJSMocha();
  } catch (err) {
    debug('mocha is not installed: %s', err);
  }
}
debug('modules length: %s', modules.length);

for (const module of modules) {
  if (!module) continue;
  injectContext(module);
}
