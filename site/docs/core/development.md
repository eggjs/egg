---
title: Local Development
order: 1
---

We provide convenient ways for development, debugging, and unit tests to improve your development experience.

Install [@eggjs/bin][egg-bin] as a development dependency. It provides the `egg-bin` command for local development and testing. For production, see [Deployment](./deployment.md).

```bash
$ npm i @eggjs/bin --save-dev
```

## Start App

Once we have modified code and saved in local development, the app will restart automatically, and our changes will take place right after that.

### Adding Script

Add `npm scripts` into `package.json`：

```json
{
  "scripts": {
    "dev": "egg-bin dev"
  }
}
```

And then we may start app by `npm run dev`.

### Environment Configuration

To start app in local, environment needs to be set as `env: local`. The configuration comes from the combination of both `config.local.js` and `config.default.js`.

> Note: The local development environment relies on '@eggjs/development' module, enabled by default, and closed other environment, Configuration reference [config/config.default.ts](https://github.com/eggjs/development/blob/master/src/config/config.default.ts)

### About `Reload`

Under the following directory (including subdirectories) will watch file changes under development environment by default, trigger an Egg development environment server reload:

- ${app_root}/app
- ${app_root}/config
- ${app_root}/mocks
- ${app_root}/mocks_proxy
- ${app_root}/app.js

> set `config.development.overrideDefault` to `true` to skip defaults merge.

Under the following directory (including subdirectories) will ignore file changes under development environment by default:

- ${app_root}/app/view
- ${app_root}/app/assets
- ${app_root}/app/public
- ${app_root}/app/web

> set `config.development.overrideIgnore` to `true` to skip defaults merge.

### Port Assignment

Starting app in local will listen to port 7001 by default. You may assign other port to it like this:

```json
{
  "scripts": {
    "dev": "egg-bin dev --port 7001"
  }
}
```

## Unit Test

`@eggjs/bin` v8 runs tests with Vitest. The current version of `@eggjs/mock` has dropped Mocha support. Follow the [unit testing guide](./unittest.md) to update your hooks and remove obsolete setup code.

### Adding Script

Add `npm scripts` into `package.json`：

```json
{
  "scripts": {
    "test": "egg-bin test"
  }
}
```

And then we can run unit test by `npm test`.

### Environment Configuration

`egg-bin test` sets `NODE_ENV=test`. Egg loads `config.default.js` and applies overrides from `config.unittest.js` in the `unittest` environment.

### Run specific test files

`egg-bin test` looks for `test/**/*.test.js` by default and `test/**/*.test.ts` in TypeScript mode. Unless you explicitly set the mode, `egg-bin` enables TypeScript if `dependencies` or `devDependencies` lists `typescript`, the project root contains `tsconfig.json`, or you configure `tscompiler`.

If you use TypeScript tooling but write your tests in JavaScript, the command can succeed without running any tests. To run the JavaScript tests, disable TypeScript mode for this run.

```bash
npm test -- --no-typescript
```

To select specific files, set `TESTS` to a file path or a comma-separated list of glob patterns.

```bash
TESTS=test/home.test.js npm test
```

### Reporter Setting

`TEST_REPORTER` selects a Vitest reporter and defaults to `default`. Use `verbose` to see the result of each test.

```bash
TEST_REPORTER=verbose npm test
```

### Timeout Setting

Tests and hooks each have a default timeout of 60000 milliseconds. This command sets both timeouts to 5 seconds.

```bash
TEST_TIMEOUT=5000 npm test
```

### Pass Parameters via argv

Use `--` after `npm test` to pass arguments to `egg-bin test`. For example, use `--grep` to filter tests by name and `-t` to set the timeout.

```bash
npm test -- --help
npm test -- "test/**/*.test.js"
npm test -- -t 30000 --grep="should GET"
```

## Code Coverage

`egg-bin cov` uses Vitest’s V8 coverage provider. Add this script to `package.json`.

```json
{
  "scripts": {
    "cov": "egg-bin cov"
  }
}
```

Run `npm run cov`, then open `coverage/lcov-report/index.html` to view the report.

### Ignore Specific Files

Use `COV_EXCLUDES` or `--exclude` to omit files from the coverage report.

```bash
COV_EXCLUDES='app/plugins/**' npm run cov
npm run cov -- --exclude='app/plugins/**'
```

## Debugging

### Log Print

### Use `Logger` Module

There's a built-in [Log](./logger.md) in the egg, so you may use logger.debug() to print out debug information. **We recommend you use it in your own code.**

```js
// controller
this.logger.debug('current user: %j', this.user);

// service
this.ctx.logger.debug('debug info from service');

// app/init.js
app.logger.debug('app init');
```

Levels of logs can be configured via `config.logger.level` for printing into file, and `config.logger.consoleLevel` for printing into console.

### Use `Debug` Module

[debug](https://www.npmjs.com/package/debug) module is a debug tool widely adopted in Node.js community, plenty of modules are using it to print debug information. So for the Egg community. **We recommand you use it in your own development of framework and plugins.**

It's easy for us to watch the whole process of test through `DEBUG` as the environment variable to start with certain code.

(Do not confuse debug module with logger module, for the latter also has quite a lot of functions, what we mean "log" here is the debug info.)

Turn on log of all modules:

```bash
$ DEBUG=* npm run dev
```

Turn on log of specific module:

```bash
$ DEBUG=egg* npm run dev
```

Detail logs of unit tests progress are able to be viewed via `DEBUG=* npm test`.

### Debug with `egg-bin`

#### Adding Script

Add `npm scripts` into `package.json`：

```json
{
  "scripts": {
    "debug": "egg-bin debug"
  }
}
```

And then we may set breakpoints for debugging our app via `npm run debug`.

`egg-bin` will select debug protocol automatically. [Inspector Protocol] will be selected for version 8.x and later. For earlier ones, [Legacy Protocol] is the choice.

Meanwhile, It also supports customized debug parameters.

```bash
$ egg-bin debug --inpsect=9229
```

- Debug port of `master` is 9229 or 5858 (Legacy Protocol).
- Debug port of `agent` is fixed to 5800, it is customizable via `process.env.EGG_AGENT_DEBUG_PORT`.
- Debug port number of `worker` will increase from `master` port number.
- During developing period, worker will "hot restart" once the code is changed, and it will cause the increase of port. Please refer to the following IDE configuration for auto-reconnecting.

#### Environment Configuration

App starts by `env: local` when executing debug . The configuration comes from the combination of both `config.local.js` and `config.unittest.js`.

#### Debug with [DevTools]

DevTools uses [Inspector Protocol]. Use supported Node.js >=22.18.0.

Execute `npm run debug` to start it:

```bash
➜  showcase git:(master) ✗ npm run debug

> showcase@1.0.0 debug /Users/tz/Workspaces/eggjs/test/showcase
> egg-bin debug

Debugger listening on ws://127.0.0.1:9229/f8258ca6-d5ac-467d-bbb1-03f59bcce85b
For help see https://nodejs.org/en/docs/inspector
2017-09-14 16:01:35,990 INFO 39940 [master] egg version 1.8.0
Debugger listening on ws://127.0.0.1:5800/bfe1bf6a-2be5-4568-ac7d-69935e0867fa
For help see https://nodejs.org/en/docs/inspector
2017-09-14 16:01:36,432 INFO 39940 [master] agent_worker#1:39941 started (434ms)
Debugger listening on ws://127.0.0.1:9230/2fcf4208-4571-4968-9da0-0863ab9f98ae
For help see https://nodejs.org/en/docs/inspector
9230 opened
Debug Proxy online, now you could attach to 9999 without worry about reload.
DevTools → chrome-devtools://devtools/bundled/inspector.html?experiments=true&v8only=true&ws=127.0.0.1:9999/__ws_proxy__
```

And then choose one of the following ways:

- Visit the `DevTools` URL printed in the last few lines in console directly. Since this URL is proxied from worker, you don't need to worry about restarting.
- Open `chrome://inspect`, and config port accordingly, then click `Open dedicated DevTools for Node` to open debug console.

![DevTools](https://user-images.githubusercontent.com/227713/30419047-a54ac592-9967-11e7-8a05-5dbb82088487.png)

#### Debug with WebStorm

`egg-bin` will read environment variable `$NODE_DEBUG_OPTION` set in WebStorm debug mode.

Start npm debug in WebStorm：

![WebStorm](https://user-images.githubusercontent.com/227713/30423086-5dd32ac6-9974-11e7-840f-904e49a97694.png)

#### Debug with [VSCode]

There are 2 ways:

1st method: open settings in VSCode, turn on `Debug: Toggle Auto Attach`, and then execute `npm run debug` in the terminal.

2nd method: setup `.vscode/launch.json` in VSCode, and then simply start with F5 key. (Note: You have to turn off the settings mentioned in the 1st method before doing it).

```js
// .vscode/launch.json
{
  "version": "0.2.0",
  "configurations": [
    {
      "name": "Launch Egg",
      "type": "node",
      "request": "launch",
      "cwd": "${workspaceRoot}",
      "runtimeExecutable": "npm",
      "windows": { "runtimeExecutable": "npm.cmd" },
      "runtimeArgs": [ "run", "debug" ],
      "console": "integratedTerminal",
      "protocol": "auto",
      "restart": true,
      "port": 9229,
      "autoAttachChildProcesses": true
    }
  ]
}
```

And we offer a [vscode-eggjs] extention to setup auto-matically.

![VSCode](https://user-images.githubusercontent.com/227713/35954428-7f8768ee-0cc4-11e8-90b2-67e623594fa1.png)

For more options of setting up debug in VSCode, please refer to [Node.js Debugging in VS Code](https://code.visualstudio.com/docs/nodejs/nodejs-debugging).

## More

If you would like to know more about local development, like customizing a local development tool for your team, please refer to [egg-bin].

[egg-bin]: https://github.com/eggjs/egg/tree/main/tools/egg-bin
[vscode]: https://code.visualstudio.com
[legacy protocol]: https://github.com/buggerjs/bugger-v8-client/blob/master/PROTOCOL.md
[inspector protocol]: https://chromedevtools.github.io/debugger-protocol-viewer/v8
[devtools]: https://developer.chrome.com/devtools
[webstorm]: https://www.jetbrains.com/webstorm/
[vscode-eggjs]: https://github.com/eggjs/vscode-eggjs
