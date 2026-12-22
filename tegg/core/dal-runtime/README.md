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

Generate one module that calls `registerPrecompiledSql` from `@eggjs/dal-runtime`
with all the `{ path, sql, create }` entries. Emit each `source` as the body of
`create()`. Import the generated module before loading the DAOs, using the
same copy of the runtime as the DAL plugin. Each registration replaces the
previous set in the active TeggScope. For multiple apps, register the templates
inside each app's scope before DAO initialization.

The loader compiles missing or changed SQL at runtime. Blocks, query
parameters, escaping and time zones are still handled at runtime.
