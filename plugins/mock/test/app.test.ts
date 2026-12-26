import { strict as assert } from 'node:assert';

import { request } from '@eggjs/supertest';
import { describe, it, beforeAll, afterAll, afterEach } from 'vite-plus/test';

import mm, { type MockApplication } from '../src/index.ts';
import { createApp as createParallelApp } from '../src/lib/parallel/app.ts';
import { getFixtures } from './helper.ts';

describe('test/app.test.ts', { concurrent: false }, () => {
  afterEach(mm.restore);

  // test mm.app
  call('app');
  // test mm.cluster
  // call('cluster');

  it('should alias app.agent to app._agent', async () => {
    const baseDir = getFixtures('app');
    const app = mm.app({
      baseDir,
      // customEgg: path.join(__dirname, '../node_modules/egg'),
    });
    await app.ready();
    assert.equal(app.agent, app._agent);
    // @ts-expect-error app has no type definition
    assert.equal(app.agent.app, app._app);
  });

  it('should not use cache when app is closed', async () => {
    const baseDir = getFixtures('app');
    const app1 = mm.app({
      baseDir,
      // customEgg: path.join(__dirname, '../node_modules/egg'),
    });
    await app1.ready();
    await app1.close();

    const app2 = mm.app({
      baseDir,
      // customEgg: path.join(__dirname, '../node_modules/egg'),
    });
    await app2.ready();
    await app2.close();

    assert(app1 !== app2);
  });

  // Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
  it.skipIf(process.version.startsWith('v20.'))(
    'should auto find framework when egg.framework exists on package.json',
    async () => {
      const baseDir = getFixtures('yadan_app');
      const app = mm.app({
        baseDir,
      });
      await app.ready();
      assert.equal(app.config.foobar, 'yadan');
      await app.close();
    },
  );

  // Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
  it.skipIf(process.version.startsWith('v20.'))('should show fail tips when Agent not export by default', async () => {
    const baseDir = getFixtures('yadan_app_fail');
    const app = mm.app({
      baseDir,
    });
    await assert.rejects(app.ready(), /should export Agent class from framework/);
    await app.close();
  });

  it('should emit server event on app without superTest', async () => {
    const baseDir = getFixtures('server');
    const app = mm.app({
      baseDir,
    });
    await app.ready();
    assert(app.emitServer, 'app.emitServer not exists');
    assert(app.server, 'app.server not exists');
    await app.close();
  });

  it('should run onServer after ready (server event not lost)', async () => {
    // Application.load() registers the server listener during app.ready().
    // Mock startup must emit server afterward so onServer attaches clientError.
    const baseDir = getFixtures('server');
    const app = mm.app({
      baseDir,
      cache: false,
    });
    try {
      await app.ready();
      assert(app.server, 'app.server not exists');
      assert(
        app.server.listenerCount('clientError') > 0,
        'onServer should have attached a clientError listener after ready',
      );
    } finally {
      await app.close();
    }
  });

  it('should compose HTTP middleware after app is ready', async () => {
    const app = mm.app({
      baseDir: getFixtures('app'),
      framework: getFixtures('snapshot-framework'),
      cache: false,
    });
    try {
      await app.ready();
      assert(app.server, 'app.server not exists');
      await request(app.server).get('/').expect(200, 'foo');
      await app.httpRequest().get('/').expect(200, 'foo');
    } finally {
      await app.close();
    }
  });

  it('should create and emit server after ready in parallel app', async () => {
    // cover the parallel app worker's post-ready `server` emit (lib/parallel/app.ts)
    const baseDir = getFixtures('server');
    let emittedServer: unknown;
    let emittedAfterReady = false;
    const app = createParallelApp({
      baseDir,
      framework: getFixtures('parallel-framework'),
      cache: false,
      clean: false,
      beforeInit: async (parallelApp) => {
        parallelApp.options.clusterPort = 1;
      },
    });
    app.once('server', (server: unknown) => {
      emittedServer = server;
      emittedAfterReady = (app as any).readyAt === true;
    });
    try {
      await app.ready();
      assert(app.server, 'app.server not exists');
      assert.equal(emittedServer, app.server);
      assert.equal(emittedAfterReady, true);
      await request(app.server).get('/').expect(200, 'ok');
    } finally {
      await app.close();
    }
  });

  it('support options.beforeInit', async () => {
    const baseDir = getFixtures('app');
    const app = mm.app({
      baseDir,
      // customEgg: path.join(__dirname, '../node_modules/egg'),
      cache: false,
      beforeInit(instance) {
        return new Promise((resolve) => {
          setTimeout(() => {
            instance.options.test = 'abc';
            resolve();
          }, 100);
        });
      },
    });
    await app.ready();
    assert(!app.options.beforeInit);
    assert((app.options as any).test === 'abc');
  });

  it('should emit error when load Application fail', async () => {
    const baseDir = getFixtures('app-fail');
    const app = mm.app({ baseDir, cache: false });
    await assert.rejects(app.ready(), /load error/);
    await app.close();
  });

  it.each([false, true])('should handle parallel startup errors (custom listener: %s)', async (customListener) => {
    const error = new Error('parallel startup failed');
    const errors: Error[] = [];
    const app = createParallelApp({
      baseDir: getFixtures('server'),
      framework: getFixtures('parallel-framework'),
      cache: false,
      clean: false,
      beforeInit: async (parallelApp) => {
        parallelApp.options.clusterPort = 1;
        parallelApp.options.readyError = error;
      },
    });
    if (customListener) {
      app.on('error', (err: Error) => errors.push(err));
    }
    try {
      await assert.rejects(app.ready(), (err) => err === error);
      assert.deepEqual((app as any).errors, customListener ? [] : [error]);
      assert.deepEqual(errors, customListener ? [error] : []);
    } finally {
      await app.close();
    }
  });

  // Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
  it.skipIf(process.version.startsWith('v20.'))('should FrameworkErrorformater work during app boot', async () => {
    // let logMsg = '';
    let catchErr: any;
    // mm(process.stderr, 'write', (msg: string) => {
    //   logMsg = msg;
    // });
    const app = mm.app({
      baseDir: getFixtures('app-boot-error'),
    });
    try {
      await app.ready();
    } catch (err) {
      catchErr = err;
    }

    assert.equal(catchErr.code, 'customPlugin_99');
    // console.log(catchErr);
    // assert.match(logMsg, /CustomError: mock error/);
    // assert.match(logMsg, /framework\.CustomError\: mock error \[ https\:\/\/eggjs\.org\/zh-cn\/faq\/customPlugin_99 \]/);
  });

  // Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
  it.skipIf(process.version.startsWith('v20.'))(
    'should FrameworkErrorformater work during app boot ready',
    async () => {
      let logMsg: string = '';
      let catchErr: any;
      mm(process.stderr, 'write', (msg: string) => {
        logMsg = msg;
      });
      const app = mm.app({
        baseDir: getFixtures('app-boot-ready-error'),
      });
      try {
        await app.ready();
      } catch (err) {
        catchErr = err;
      }

      assert(catchErr.code === 'customPlugin_99');
      assert.match(logMsg, /CustomError: mock error/);
      // console.log(logMsg);
      assert(/framework\.CustomError: mock error \[ https:\/\/eggjs\.org\/zh-cn\/faq\/customPlugin_99 \]/.test(logMsg));
    },
  );
});

function call(method: string) {
  let app: MockApplication;
  describe(`mm.${method}()`, () => {
    beforeAll(async () => {
      const baseDir = getFixtures('app');
      mm(process, 'cwd', () => baseDir);
      app = (mm as any)[method]({
        // cache: false,
        // coverage: false,
      });
      await app.ready();
    });
    afterAll(() => app.close());

    it('should work', async () => {
      await app.httpRequest().get('/').expect('foo').expect(200);
    });

    it('should emit server event on app', async () => {
      assert(app.server);
      await app.httpRequest().get('/keepAliveTimeout').expect(200).expect({
        keepAliveTimeout: app.server.keepAliveTimeout,
      });
    });

    it.skip('should app.expectLog(), app.notExpectLog() work', async () => {
      await app.httpRequest().get('/logger').expect(200).expect({
        ok: true,
      });
      // app.expectLog('[app.expectLog() test] ok');
      // app.expectLog('[app.expectLog() test] ok', 'logger');
      // app.expectLog('[app.expectLog(coreLogger) test] ok', 'coreLogger');

      app.notExpectLog('[app.notExpectLog() test] fail');
      app.notExpectLog('[app.notExpectLog() test] fail', 'logger');
      app.notExpectLog('[app.notExpectLog(coreLogger) test] fail', 'coreLogger');

      if (method === 'app') {
        app.expectLog(/\[app\.expectLog\(\) test\] ok/);
        app.expectLog(/\[app\.expectLog\(\) test\] ok/, app.logger);
        app.expectLog('[app.expectLog(coreLogger) test] ok', app.coreLogger);
        app.expectLog(/\[app\.expectLog\(coreLogger\) test\] ok/, 'coreLogger');

        app.notExpectLog(/\[app\.notExpectLog\(\) test\] fail/);
        app.notExpectLog(/\[app\.notExpectLog\(\) test\] fail/, app.logger);
        app.notExpectLog('[app.notExpectLog(coreLogger) test] fail', app.coreLogger);
        app.notExpectLog(/\[app\.notExpectLog\(coreLogger\) test\] fail/, 'coreLogger');
      }

      try {
        app.expectLog('[app.expectLog(coreLogger) test] ok');
        throw new Error('should not run this');
      } catch (err: any) {
        assert(err.message.includes('Can\'t find String:"[app.expectLog(coreLogger) test] ok" in '));
        assert(err.message.includes('app-web.log'));
      }

      try {
        app.notExpectLog('[app.expectLog() test] ok');
        throw new Error('should not run this');
      } catch (err: any) {
        assert(err.message.includes('Find String:"[app.expectLog() test] ok" in '));
        assert(err.message.includes('app-web.log'));
      }
    });

    it('should app.mockLog() then app.expectLog() work', async () => {
      app.mockLog();
      app.mockLog('logger');
      app.mockLog('coreLogger');
      await app.httpRequest().get('/logger').expect(200).expect({
        ok: true,
      });
      app.expectLog('[app.expectLog() test] ok');
      app.expectLog('[app.expectLog() test] ok', 'logger');
      app.expectLog('[app.expectLog(coreLogger) test] ok', 'coreLogger');

      app.notExpectLog('[app.notExpectLog() test] fail');
      app.notExpectLog('[app.notExpectLog() test] fail', 'logger');
      app.notExpectLog('[app.notExpectLog(coreLogger) test] fail', 'coreLogger');

      if (method === 'app') {
        app.expectLog(/\[app\.expectLog\(\) test\] ok/);
        app.expectLog(/\[app\.expectLog\(\) test\] ok/, app.logger);
        app.expectLog('[app.expectLog(coreLogger) test] ok', app.coreLogger);
        app.expectLog(/\[app\.expectLog\(coreLogger\) test\] ok/, 'coreLogger');

        app.notExpectLog(/\[app\.notExpectLog\(\) test\] fail/);
        app.notExpectLog(/\[app\.notExpectLog\(\) test\] fail/, app.logger);
        app.notExpectLog('[app.notExpectLog(coreLogger) test] fail', app.coreLogger);
        app.notExpectLog(/\[app\.notExpectLog\(coreLogger\) test\] fail/, 'coreLogger');
      }

      try {
        app.expectLog('[app.expectLog(coreLogger) test] ok');
        throw new Error('should not run this');
      } catch (err: any) {
        assert(err.message.includes('Can\'t find String:"[app.expectLog(coreLogger) test] ok" in '));
        assert(err.message.includes('app-web.log'));
      }

      try {
        app.notExpectLog('[app.expectLog() test] ok');
        throw new Error('should not run this');
      } catch (err: any) {
        assert(err.message.includes('Find String:"[app.expectLog() test] ok" in '));
        assert(err.message.includes('app-web.log'));
      }

      if (method === 'app') {
        assert('_mockLogs' in app.logger && app.logger._mockLogs);
        assert('_mockLogs' in app.coreLogger && app.coreLogger._mockLogs);
        await mm.restore();
        assert(!app.logger._mockLogs);
        assert(!app.coreLogger._mockLogs);
      }
    });

    it("should app.mockLog() don't read from file", async () => {
      await app.httpRequest().get('/logger').expect(200).expect({
        ok: true,
      });
      // app.expectLog('INFO');
      // app.mockLog();
      // app.notExpectLog('INFO');
    });

    it('should request with ua', async () => {
      await app
        .httpRequest()
        .get('/ua')
        .expect(200)
        .expect(/@eggjs\/mock\/\d+\.\d+\.\d+/);
    });
  });

  describe(`mm.${method}({ baseDir, plugin=string })`, () => {
    const pluginDir = getFixtures('fooPlugin');
    beforeAll(async () => {
      mm(process, 'cwd', () => pluginDir);
      app = (mm as any)[method]({
        baseDir: getFixtures('apps/foo'),
        plugin: 'fooPlugin',
        // cache: false,
        // coverage: false,
      });
      await app.ready();
    });
    afterAll(() => app.close());

    it('should work', async () => {
      app
        .httpRequest()
        .get('/')
        .expect({
          fooPlugin: true,
        })
        .expect(200);
    });
  });

  describe(`mm.${method}({ baseDir, plugin=true })`, () => {
    const pluginDir = getFixtures('fooPlugin');
    beforeAll(async () => {
      mm(process, 'cwd', () => pluginDir);
      app = (mm as any)[method]({
        baseDir: getFixtures('apps/foo'),
        plugin: true,
        // cache: false,
        // coverage: false,
      });
      await app.ready();
    });
    afterAll(() => app.close());

    it('should work', async () => {
      app
        .httpRequest()
        .get('/')
        .expect({
          fooPlugin: true,
        })
        .expect(200);
    });
  });

  describe(`mm.${method}({ baseDir, plugins })`, () => {
    beforeAll(async () => {
      app = (mm as any)[method]({
        baseDir: getFixtures('apps/foo'),
        plugins: {
          fooPlugin: {
            enable: true,
            path: getFixtures('fooPlugin'),
          },
        },
        // cache: false,
        // coverage: false,
      });
      await app.ready();
    });
    afterAll(() => app.close());

    it('should work', async () => {
      await app
        .httpRequest()
        .get('/')
        .expect({
          fooPlugin: true,
        })
        .expect(200);
    });
  });

  // Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
  describe.skipIf(process.version.startsWith('v20.'))(`mm.${method}({ baseDir, framework=fullpath })`, () => {
    beforeAll(async () => {
      app = (mm as any)[method]({
        baseDir: getFixtures('apps/barapp'),
        framework: getFixtures('bar'),
        // cache: false,
        // coverage: false,
      });
      await app.ready();
    });
    afterAll(() => app.close());

    it('should work with old way', async () => {
      await app
        .httpRequest()
        .get('/')
        .expect({
          foo: 'bar',
          foobar: 'bar',
        })
        .expect(200);
    });
  });

  // Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
  describe.skipIf(process.version.startsWith('v20.'))(`mm.${method}({ baseDir, customEgg=true })`, () => {
    beforeAll(async () => {
      mm(process, 'cwd', () => {
        return getFixtures('bar');
      });
      app = (mm as any)[method]({
        baseDir: getFixtures('apps/barapp'),
        customEgg: true,
        // cache: false,
        // coverage: false,
      });
      await app.ready();
    });
    afterAll(() => app && app.close());

    it('should work', async () => {
      await app
        .httpRequest()
        .get('/')
        .expect({
          foo: 'bar',
          foobar: 'bar',
        })
        .expect(200);
    });
  });

  // Node.js v20: SyntaxError: Unexpected identifier 'SingleModeApplication'
  describe.skipIf(process.version.startsWith('v20.'))(`mm.${method}({ baseDir, framework=true })`, () => {
    beforeAll(async () => {
      mm(process, 'cwd', () => {
        return getFixtures('bar');
      });
      app = (mm as any)[method]({
        baseDir: getFixtures('apps/barapp'),
        framework: true,
        // cache: false,
        // coverage: false,
      });
      await app.ready();
    });
    afterAll(() => app && app.close());

    it('should work', async () => {
      await app
        .httpRequest()
        .get('/')
        .expect({
          foo: 'bar',
          foobar: 'bar',
        })
        .expect(200);
    });
  });

  describe(`mm.${method}({ baseDir, cache=true })`, () => {
    let app1: MockApplication;
    let app2: MockApplication;
    beforeAll(async () => {
      app1 = (mm as any)[method]({
        baseDir: getFixtures('cache'),
        // coverage: false,
      });
      await app1.ready();
    });
    beforeAll(async () => {
      app2 = (mm as any)[method]({
        baseDir: getFixtures('cache'),
        // coverage: false,
      });
      await app2.ready();
    });
    afterAll(async () => {
      await app1.close();
      await app2.close();
    });

    it('should equal', () => {
      assert.equal(app1, app2);
    });
  });
}
