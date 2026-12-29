# @eggjs/cluster

[![NPM version][npm-image]][npm-url]
[![Known Vulnerabilities][snyk-image]][snyk-url]
[![npm download][download-image]][download-url]
[![Node.js Version](https://img.shields.io/node/v/@eggjs/cluster.svg?style=flat)](https://nodejs.org/en/download/)

[npm-image]: https://img.shields.io/npm/v/@eggjs/cluster.svg?style=flat-square
[npm-url]: https://npmjs.org/package/@eggjs/cluster
[snyk-image]: https://snyk.io/test/npm/@eggjs/cluster/badge.svg?style=flat-square
[snyk-url]: https://snyk.io/test/npm/@eggjs/cluster
[download-image]: https://img.shields.io/npm/dm/@eggjs/cluster.svg?style=flat-square
[download-url]: https://npmjs.org/package/@eggjs/cluster

Cluster Manager for EggJS

## Install

```bash
npm i @eggjs/cluster
```

## Usage

CommonJS

```js
const { startCluster } = require('@eggjs/cluster');

startCluster({
  baseDir: '/path/to/app',
  framework: '/path/to/framework',
});
```

You can specify a callback that will be invoked when application has started.
However, master process will exit when catch an error.

```js
startCluster(options).then(() => {
  console.log('started');
});
```

ESM and TypeScript

```ts
import { startCluster } from '@eggjs/cluster';

startCluster({
  baseDir: '/path/to/app',
  framework: '/path/to/framework',
});
```

## Options

| Param     | Type            | Description                                                                                                       |
| --------- | --------------- | ----------------------------------------------------------------------------------------------------------------- |
| baseDir   | `String`        | directory of application                                                                                          |
| framework | `String`        | specify framework that can be absolute path or npm package                                                        |
| plugins   | `Object`        | plugins for unittest                                                                                              |
| workers   | `Number`        | numbers of app workers                                                                                            |
| sticky    | `Boolean`       | sticky mode server                                                                                                |
| port      | `Number`        | port                                                                                                              |
| debugPort | `Number`        | the debug port only listen on http protocol                                                                       |
| https     | `Object`        | start a https server, note: `key` / `cert` / `ca` should be full path to file                                     |
| require   | `Array\|String` | will inject into worker/agent process                                                                             |
| pidFile   | `String`        | will save master pid to this file                                                                                 |
| startMode | `String`        | default is 'process', use 'worker_threads' to start the app & agent worker by worker_threads                      |
| ports     | `Array`         | startup port of each app worker, such as: [7001, 7002, 7003], only effects when the startMode is 'worker_threads' |
| env       | `String`        | custom env, default is process.env.EGG_SERVER_ENV                                                                 |

Set `clusterPort` to a number to choose the internal cluster client port.
Omit it or set it to `0` to let the master find an available port.
Sticky mode still selects a separate worker port automatically.

### Separate HTTP Debug Server

For an HTTP application, set `config.cluster.separateDebugServer` to `true` to
serve the configured `debugPort` on a separate HTTP server:

```js
// config/config.default.js
exports.cluster = {
  separateDebugServer: true,
};
```

Pass `port` and `debugPort` to `startCluster` as usual. Both ports serve the same
application callback. The option defaults to `false`, preserving the existing
HTTP behavior of reusing the application server for `debugPort`. Enable it when
an HTTP application needs both listeners, since a Node.js server cannot listen
on two ports at once. HTTPS applications already use a separate HTTP server for
`debugPort` and are unaffected by this option.

On supported platforms, enabling `reusePort` for the application listener also
enables it on the separate HTTP debug server. This lets multiple worker threads
listen on the same `debugPort` without a port conflict.

## Env

`EGG_APP_CLOSE_TIMEOUT`: app worker boot timeout value

`EGG_AGENT_CLOSE_TIMEOUT`: agent worker boot timeout value

## License

[MIT](LICENSE)

## Contributors

[![Contributors](https://contrib.rocks/image?repo=eggjs/egg)](https://github.com/eggjs/egg/graphs/contributors)

Made with [contributors-img](https://contrib.rocks).
