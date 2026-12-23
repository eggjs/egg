import assert from 'node:assert/strict';

import compose from 'koa-compose';
import { describe, it, vi } from 'vite-plus/test';

import { EggMcpRouter } from '../../src/lib/impl/mcp/EggMcpRouter.ts';

// MCP routes are registered before Egg populates app.middlewares, so resolution
// must be deferred until the first request.
function createRegister(mcp: any, middlewares: any) {
  const app: any = {
    eggContainerFactory: {},
    router: {},
    config: { mcp },
    middlewares,
  };
  const register = new (EggMcpRouter as any)(app);
  return { register, app };
}

describe('plugin/controller/test/lib/MCPGlobalMiddleware.test.ts', () => {
  it('only expires a stream session after its last active response finishes', async () => {
    vi.useFakeTimers();
    try {
      const { register } = createRegister({ streamSessionIdleTimeout: 100 }, {});
      const transport = { close: vi.fn() };
      register.streamTransports.session = transport;
      register.scheduleStreamMcpServerCleanup('session');
      const finishGet = register.beginStreamRequest('session', transport);
      const finishPost = register.beginStreamRequest('session', transport);
      await vi.advanceTimersByTimeAsync(150);
      finishPost();
      await vi.advanceTimersByTimeAsync(150);
      assert.equal(transport.close.mock.calls.length, 0);
      finishGet();
      await vi.advanceTimersByTimeAsync(99);
      assert.equal(transport.close.mock.calls.length, 0);
      await vi.advanceTimersByTimeAsync(1);
      assert.equal(transport.close.mock.calls.length, 1);
      assert.equal(register.streamTransports.session, undefined);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps a replacement stream alive when its predecessor finishes closing', async () => {
    const { register } = createRegister({}, {});
    const previous = { close: vi.fn() };
    const next = { close: vi.fn() };
    const nextServer = { close: vi.fn() };
    register.streamTransports.session = previous;
    const closing = register.closeStreamMcpServer('session');
    register.streamTransports.session = next;
    register.streamServers.session = nextServer;
    await closing;
    register.clearStreamMcpServer('session', previous);
    await register.closeStreamMcpServer('session', undefined, previous);
    assert.equal(previous.close.mock.calls.length, 1);
    assert.equal(register.streamTransports.session, next);
    assert.equal(next.close.mock.calls.length, 0);
    assert.equal(nextServer.close.mock.calls.length, 0);
    await register.close();
    assert.equal(next.close.mock.calls.length, 1);
    assert.equal(nextServer.close.mock.calls.length, 1);
  });

  it('defers ping retirement while a request is active and ignores a late ping on a reused ID', async () => {
    vi.useFakeTimers();
    try {
      const { register } = createRegister({ pingInterval: 10, pingElapsed: 10 }, {});
      const previous = { close: vi.fn() };
      const server = { ping: vi.fn(), close: vi.fn() };
      register.streamTransports.session = previous;
      const finish = register.beginStreamRequest('session', previous);
      register.mcpServerPing(server, 'session');
      await vi.advanceTimersByTimeAsync(10);
      assert.equal(register.streamTransports.session, previous);
      finish();
      let complete!: () => void;
      server.ping.mockReturnValueOnce(
        new Promise<void>((resolve) => {
          complete = resolve;
        }),
      );
      await vi.advanceTimersByTimeAsync(10);
      register.clearStreamMcpServer('session', previous);
      const replacement = { close: vi.fn() };
      register.streamTransports.session = replacement;
      complete();
      await vi.advanceTimersByTimeAsync(1);
      assert.equal(register.streamTransports.session, replacement);
      assert.equal(replacement.close.mock.calls.length, 0);
      await register.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not open an SSE session when tool registration fails', async () => {
    const { register, app } = createRegister({ sseInitPath: '/sse', sseMessagePath: '/messages' }, {});
    const ctx = { res: {}, respond: true };
    let init!: (context: typeof ctx) => Promise<void>;
    app.router.get = (_name: string, _path: string, handler: typeof init) => {
      init = handler;
    };
    register.registrations.default = { tools: [{}], resources: [], prompts: [] };
    register.mcpServerHelperMap.default = () => ({
      async mcpToolRegister() {
        throw new Error('registration failed');
      },
    });
    register.mcpServerInit();

    await assert.rejects(init(ctx), /registration failed/);
    assert.equal(ctx.respond, true);
    assert.equal(register.sseConnections.size, 0);
    assert.deepEqual(Object.keys(register.transports), []);
  });

  it('does not read app.middlewares at registration time', () => {
    const { register } = createRegister({ middleware: ['trace'] }, {});
    const base: any = async (_ctx: any, next: any) => next();

    assert.doesNotThrow(() => register.composeGlobalMiddleware(() => base));
    assert.equal(register.globalMiddlewares, undefined);
  });

  it('resolves and runs the configured global middleware on first request', async () => {
    const { register, app } = createRegister({ middleware: ['trace'] }, {});
    const order: string[] = [];
    const base: any = async (_ctx: any, next: any) => {
      order.push('base');
      return next();
    };
    const wrapped = register.composeGlobalMiddleware(() => base);

    app.middlewares.trace = () => async (_ctx: any, next: any) => {
      order.push('trace');
      return next();
    };

    await wrapped({} as any, async () => {
      order.push('handler');
    });

    assert.deepEqual(order, ['base', 'trace', 'handler']);
    assert.ok(register.globalMiddlewares, 'built and cached after first request');
  });

  it('resolves and composes the global chain once across requests', async () => {
    const { register, app } = createRegister({ middleware: ['m'] }, {});
    let factoryCalls = 0;
    app.middlewares.m = () => {
      factoryCalls++;
      return async (_ctx: any, next: any) => next();
    };
    const base: any = async (_ctx: any, next: any) => next();
    const wrapped = register.composeGlobalMiddleware(() => base);

    await wrapped({} as any, async () => {});
    await wrapped({} as any, async () => {});

    assert.equal(factoryCalls, 1);
  });

  it('getGlobalMiddleware is idempotent (builds once)', () => {
    const { register } = createRegister({ middleware: [] }, {});
    register.getGlobalMiddleware();
    const first = register.globalMiddlewares;
    register.getGlobalMiddleware();
    assert.equal(register.globalMiddlewares, first);
  });

  it('still surfaces a genuinely missing middleware at resolution time', () => {
    const { register } = createRegister({ middleware: ['nope'] }, {});
    assert.throws(() => register.getGlobalMiddleware(), /Middleware nope not found/);
  });

  it('defers the base middleware factory to the first request', async () => {
    const { register } = createRegister({ middleware: [] }, {});
    let baseFactoryCalls = 0;
    const base: any = async (_ctx: any, next: any) => next();
    const wrapped = register.composeGlobalMiddleware(() => {
      baseFactoryCalls++;
      return base;
    });

    assert.equal(baseFactoryCalls, 0);

    await wrapped({} as any, async () => {});
    await wrapped({} as any, async () => {});

    assert.equal(baseFactoryCalls, 1);
  });

  it('wires the lazy middleware into the MCP route setup without touching app.middlewares', () => {
    let baseMiddlewareCalls = 0;
    const app: any = {
      eggContainerFactory: {},
      router: { post() {}, get() {}, del() {}, all() {} },
      middleware: {
        teggCtxLifecycleMiddleware: () => {
          baseMiddlewareCalls++;
          return async (_ctx: any, next: any) => next();
        },
      },
      config: { mcp: { middleware: ['trace'] } },
      middlewares: {}, // 'trace' not loaded yet
    };
    const register = new (EggMcpRouter as any)(app);

    assert.doesNotThrow(() => register.mcpStatelessStreamServerInit());
    assert.doesNotThrow(() => register.mcpStreamServerInit());
    assert.doesNotThrow(() => register.mcpServerRegister());
    assert.doesNotThrow(() => register.sseCtxStorageRun({} as any, {} as any, 'default'));
    assert.equal(register.globalMiddlewares, undefined);
    assert.equal(baseMiddlewareCalls, 0);
  });

  it('keeps koa-compose onion ordering for multiple global middlewares', async () => {
    const { register, app } = createRegister({ middleware: ['a', 'b'] }, {});
    const order: string[] = [];
    const make = (name: string) => () => async (_ctx: any, next: any) => {
      order.push(`${name}:before`);
      await next();
      order.push(`${name}:after`);
    };
    app.middlewares.a = make('a');
    app.middlewares.b = make('b');
    const base: any = async (_ctx: any, next: any) => {
      order.push('base');
      return next();
    };
    const wrapped = register.composeGlobalMiddleware(() => base);
    await wrapped({} as any, async () => order.push('handler'));
    assert.deepEqual(order, ['base', 'a:before', 'b:before', 'handler', 'b:after', 'a:after']);
    assert.equal(typeof compose, 'function');
  });
});
