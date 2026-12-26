# `@eggjs/dal-runtime`

[![NPM version][npm-image]][npm-url]
[![Known Vulnerabilities][snyk-image]][snyk-url]
[![npm download][download-image]][download-url]
[![Node.js Version](https://img.shields.io/node/v/@eggjs/dal-runtime.svg?style=flat)](https://nodejs.org/en/download/)

[npm-image]: https://img.shields.io/npm/v/@eggjs/dal-runtime.svg?style=flat-square
[npm-url]: https://npmjs.org/package/@eggjs/dal-runtime
[snyk-image]: https://snyk.io/test/npm/@eggjs/dal-runtime/badge.svg?style=flat-square
[snyk-url]: https://snyk.io/test/npm/@eggjs/dal-runtime
[download-image]: https://img.shields.io/npm/dm/@eggjs/dal-runtime.svg?style=flat-square
[download-url]: https://npmjs.org/package/@eggjs/dal-runtime

## Usage

Please read [@eggjs/dal-plugin](../../plugin/dal/README.md)

## Precompiling SQL templates

Build tools can call `SqlMapLoader.precompile()` for each DAO to move Nunjucks
compilation out of application startup. Each result contains the template
`path`, its original `sql`, and JavaScript `source` for the body of a factory
function. Only embed code generated from trusted application templates.

Generate a module that exports an array of `{ path, sql, create }` entries.
Emit each `source` as the body of `create()`. Import the data at module scope
and register it in the application's `configDidLoad` hook. At this point the
Tegg plugin has created the app scope and DAO loading has yet to start.

```ts
import { registerPrecompiledSql } from '@eggjs/dal-runtime';
import { TeggScope } from '@eggjs/tegg-types';
import type { Application } from 'egg';
import { templates } from './generated-sql.ts';

export default class AppBootHook {
  constructor(private readonly app: Application) {}

  configDidLoad() {
    TeggScope.run(this.app._teggScopeBag, () => registerPrecompiledSql(templates));
  }
}
```

Register inside each app's scope even when the process hosts only one app.
A registration performed during a static import can land in the default
scope before the app exists. Use the same runtime instance as the DAL plugin.
Each call replaces the full set of templates for that scope.

The loader compiles missing or changed SQL at runtime. Blocks, query
parameters, escaping and time zones are still handled at runtime.
