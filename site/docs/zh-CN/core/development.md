# 本地开发

为了提升研发体验，我们提供了便捷的方式在本地进行开发、调试、单元测试等。

安装 [@eggjs/bin][egg-bin] 作为开发依赖。它提供的 `egg-bin` 命令用于本地开发和测试。生产环境请参考[应用部署](./deployment.md)。

```bash
$ npm i @eggjs/bin --save-dev
```

## 启动应用

本地启动应用进行开发活动，当我们修改代码并保存后，应用会自动重启实时生效。

### 添加命令

向 `package.json` 中添加 `npm scripts`：

```json
{
  "scripts": {
    "dev": "egg-bin dev"
  }
}
```

这样我们就可以通过 `npm run dev` 命令启动应用。

### 环境配置

本地启动的应用是以 `env: local` 启动的，读取的配置是 `config.default.js` 和 `config.local.js` 合并的结果。

> 注意：本地开发环境依赖 `@eggjs/development` 插件，该插件默认开启，而在其他环境下关闭。配置参考 [config/config.default.ts](https://github.com/eggjs/development/blob/master/src/config/config.default.ts)。

### 关于 `Reload` 功能

以下目录（包括子目录）在开发环境下默认会监听文件变化，一旦发生变化，将触发 Egg 服务器重载：

- `${app_root}/app`
- `${app_root}/config`
- `${app_root}/mocks`
- `${app_root}/mocks_proxy`
- `${app_root}/app.js`

> 若设置 `config.development.overrideDefault` 为 `true`，则会跳过默认合并。

以下目录（包括子目录）在开发环境下默认忽略文件改动：

- `${app_root}/app/view`
- `${app_root}/app/assets`
- `${app_root}/app/public`
- `${app_root}/app/web`

> 若设置 `config.development.overrideIgnore` 为 `true`，则会跳过默认合并。

### 指定端口

本地启动应用默认监听 7001 端口，你也可以指定其他端口，例如：

```json
{
  "scripts": {
    "dev": "egg-bin dev --port 7001"
  }
}
```

## 单元测试

`@eggjs/bin` v8 使用 Vitest 运行测试。当前版本的 `@eggjs/mock` 已移除 Mocha 支持。迁移时，请按[单元测试指南](./unittest.md)更新测试钩子并清理旧的初始化代码。

### 添加命令

在 `package.json` 中添加 `npm scripts`：

```json
{
  "scripts": {
    "test": "egg-bin test"
  }
}
```

我们可以通过执行 `npm test` 命令来运行单元测试。

### 环境配置

测试用例执行时，应用以 `env: unittest` 启动，读取的配置是 `config.default.js` 和 `config.unittest.js` 合并的结果。

### 运行特定用例文件

`egg-bin test` 默认匹配 `test/**/*.test.js`，在 TypeScript 模式下则匹配 `test/**/*.test.ts`。如果没有显式指定模式，以下任一条件都会启用 TypeScript 模式：`dependencies` 或 `devDependencies` 中声明了 `typescript`、项目根目录下有 `tsconfig.json`，或配置了 `tscompiler`。

如果项目使用 TypeScript 工具，但测试用 JavaScript 编写，命令可能在没有运行任何测试的情况下成功退出。可以用以下命令临时关闭 TypeScript 模式，运行 JavaScript 测试。

```bash
npm test -- --no-typescript
```

要运行特定文件，可以用 `TESTS` 指定文件路径或用逗号分隔多个 glob 模式。

```bash
TESTS=test/home.test.js npm test
```

### 指定 reporter

`TEST_REPORTER` 用于选择 Vitest 报告器，默认值为 `default`。如需显示每个测试用例的结果，可以使用 `verbose`。

```bash
TEST_REPORTER=verbose npm test
```

### 指定用例超时时间

测试用例和钩子的默认超时时间均为 60000 毫秒。以下命令将两者设为 5 秒。

```bash
TEST_TIMEOUT=5000 npm test
```

### 通过 argv 方式传参

在 `npm test` 后加 `--`，将参数传给 `egg-bin test`。例如，用 `--grep` 按用例名称筛选测试，用 `-t` 设置超时时间。

```bash
npm test -- --help
npm test -- "test/**/*.test.js"
npm test -- -t 30000 --grep="should GET"
```

## 代码覆盖率

`egg-bin cov` 使用 Vitest 的 V8 覆盖率提供程序。将以下脚本添加到 `package.json`。

```json
{
  "scripts": {
    "cov": "egg-bin cov"
  }
}
```

运行 `npm run cov` 后，打开 `coverage/lcov-report/index.html` 查看报告。

### 忽略指定文件

使用 `COV_EXCLUDES` 或 `--exclude` 排除不计入覆盖率的文件。

```bash
COV_EXCLUDES='app/plugins/**' npm run cov
npm run cov -- --exclude='app/plugins/**'
```

## 调试

### 日志输出

### 使用 logger 模块

框架内置了 [日志](./logger.md) 功能，使用 `logger.debug()` 输出调试信息，**推荐在应用代码中使用它。**

```js
// controller
this.logger.debug('current user: %j', this.user);

// service
this.ctx.logger.debug('debug info from service');

// app/init.js
app.logger.debug('app init');
```

通过 `config.logger.level` 来配置打印到文件的日志级别，通过 `config.logger.consoleLevel` 配置打印到终端的日志级别。

### 使用 debug 模块

[debug](https://www.npmjs.com/package/debug) 模块是 Node.js 社区广泛使用的 debug 工具，很多模块都使用这个模块来打印调试信息，Egg 社区也广泛采用这一机制来打印 debug 信息，**推荐在框架和插件开发中使用它。**

我们可以通过 `DEBUG` 环境变量选择开启指定的调试代码，方便观测执行过程。

（调试模块和日志模块不要混淆；此外，日志模块还具备很多其他功能。这里所说的日志全部指调试信息。）

开启所有模块的日志：

```bash
$ DEBUG=* npm run dev
```

开启指定模块的日志：

```bash
$ DEBUG=egg* npm run dev
```

单元测试也可以使用 `DEBUG=* npm test` 来查看测试用例运行的详细日志。

### 使用 egg-bin 调试

#### 添加命令

在 `package.json` 中添加 `npm scripts`：

```json
{
  "scripts": {
    "debug": "egg-bin debug"
  }
}
```

现在，我们可以通过 `npm run debug` 命令来断点调试应用。

`egg-bin` 会智能选择调试协议。在 Node.js 8.x 之后的版本中，使用 [Inspector Protocol] 协议，低版本使用 [Legacy Protocol]。

也支持自定义调试参数：

```bash
$ egg-bin debug --inspect=9229
```

- `master` 调试端口为 9229 或 5858（旧协议）。
- `agent` 调试端口固定为 5800，可以通过传递 `process.env.EGG_AGENT_DEBUG_PORT` 来自定义。
- `worker` 调试端口为 `master` 调试端口递增。
- 开发阶段，worker 的代码修改后会热重启，导致调试端口自增。参见后文的 IDE 配置，可以实现自动重连。

#### 环境配置

执行 `debug` 命令时，应用也是以 `env: local` 启动的。读取的配置是 `config.default.js` 和 `config.local.js` 合并的结果。

#### 使用 [DevTools] 进行调试

DevTools 使用 [Inspector Protocol] 协议，请使用仍受支持的 Node.js >=22.18.0。

执行 `npm run debug` 启动：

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

接下来选择以下其中一种方式：

- 直接访问控制台最后输出的 `DevTools` 地址，该地址代理了 worker。不必担心重启问题。
- 访问 `chrome://inspect` 后，配置相应的端口。点击 `Open dedicated DevTools for Node` 打开调试控制台。

![DevTools](https://user-images.githubusercontent.com/227713/30419047-a54ac592-9967-11e7-8a05-5dbb82088487.png)

#### 使用 WebStorm 进行调试

`egg-bin` 会自动读取 WebStorm 调试模式下设置的环境变量 `$NODE_DEBUG_OPTION`。

直接使用 WebStorm 的 npm 调试功能启动：

![WebStorm](https://user-images.githubusercontent.com/227713/30423086-5dd32ac6-9974-11e7-840f-904e49a97694.png)

#### 使用 [VSCode] 进行调试

有以下两种方式：

方式一：开启 VSCode 的 `Debug: Toggle Auto Attach`。然后在 Terminal 中执行 `npm run debug`。

方式二：配置 VSCode 的 `.vscode/launch.json`，然后使用 F5 启动。注意，要关闭方式一中的配置。

```json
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
      "runtimeArgs": ["run", "debug"],
      "console": "integratedTerminal",
      "protocol": "auto",
      "restart": true,
      "port": 9229,
      "autoAttachChildProcesses": true
    }
  ]
}
```

我们还提供了 [vscode-eggjs] 扩展，可以自动生成配置。

![VSCode](https://user-images.githubusercontent.com/227713/35954428-7f8768ee-0cc4-11e8-90b2-67e623594fa1.png)

更多 VSCode 调试用法请参见文档：[Node.js Debugging in VS Code](https://code.visualstudio.com/docs/nodejs/nodejs-debugging)。

## 更多

想要了解更多有关本地开发的内容，例如如何为你的团队定制本地开发工具，请参阅 [egg-bin]。

[egg-bin]: https://github.com/eggjs/egg/tree/main/tools/egg-bin
[vscode]: https://code.visualstudio.com
[legacy protocol]: https://github.com/buggerjs/bugger-v8-client/blob/master/PROTOCOL.md
[inspector protocol]: https://chromedevtools.github.io/debugger-protocol-viewer/v8
[devtools]: https://developer.chrome.com/devtools
[webstorm]: https://www.jetbrains.com/webstorm/
[vscode-eggjs]: https://github.com/eggjs/vscode-eggjs
