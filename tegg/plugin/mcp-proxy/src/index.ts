import http from 'http';
import cluster from 'node:cluster';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

import { EggMcpRouter } from '@eggjs/controller-plugin/lib/impl/mcp/EggMcpRouter';
import type { MCPControllerHook } from '@eggjs/controller-plugin/lib/impl/mcp/EggMcpRouter';
import { EggQualifier, EggType, Inject, InnerObjectProto } from '@eggjs/core-decorator';
import { LifecyclePostInject } from '@eggjs/lifecycle';
import { MCPProtocols, TeggScope } from '@eggjs/tegg-types';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
// @ts-expect-error cluster-client is not typed
import { APIClientBase } from 'cluster-client';
import contentType from 'content-type';
import type { Application, Context } from 'egg';
import type { EggLogger } from 'egg';
import { EventSourceParserStream } from 'eventsource-parser/stream';
import iconv from 'iconv-lite';
import getRawBody from 'raw-body';
import { Agent, fetch } from 'undici';

import { MCPProxyDataClient } from './lib/MCPProxyDataClient.ts';

const MAXIMUM_MESSAGE_SIZE = 4 * 1024 * 1024;

export interface MCPProxyPayload {
  sessionId: string;
  message: unknown;
}

type ProxyAction = 'MCP_STDIO_PROXY' | 'MCP_SEE_PROXY' | 'MCP_STREAM_PROXY';
type StreamProxyHandler = StreamableHTTPServerTransport['handleRequest'];
type SseProxyHandler = SSEServerTransport['handlePostMessage'];

export interface ProxyMessageOptions {
  detail: ClientDetail;
  sessionId: string;
  type: MCPProtocols;
}

export interface ClientDetail {
  pid: number;
  port: number;
  serverName?: string;
  registrationId?: string;
}

const IGNORE_HEADERS = [
  'connection',
  'content-length',
  'host',
  'upgrade',
  'keep-alive',
  'proxy-connection',
  'te',
  'trailer',
  'transfer-encoding',
  'mcp-proxy-registration-id',
];

function buildProxyRequestHeaders(headers: http.IncomingHttpHeaders, action: ProxyAction, sessionId: string) {
  const proxyHeaders: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    const lowerKey = key.toLowerCase();
    if (IGNORE_HEADERS.includes(lowerKey) || value === undefined) {
      continue;
    }
    proxyHeaders[lowerKey] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  proxyHeaders['mcp-proxy-type'] = action;
  proxyHeaders['mcp-proxy-sessionid'] = sessionId;
  return proxyHeaders;
}

function getSseProxyHandler(self: EggMcpRouter): SseProxyHandler {
  return async (req, res) => {
    const sessionId = new URL(req.url!, 'http://localhost').searchParams.get('sessionId') ?? '';
    const ctx = self.app.createContext(req, res) as unknown as Context;
    for (const hook of self.hooks) {
      await hook.preProxy?.(ctx, req, res);
    }
    let transport: SSEServerTransport;
    const existingTransport = self.transports[sessionId];
    if (existingTransport instanceof SSEServerTransport) {
      transport = existingTransport;
    } else {
      // https://modelcontextprotocol.io/docs/concepts/architecture#error-handling
      res.writeHead(400).end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32000,
            message: 'Bad Request: Session exists but uses a different transport protocol',
          },
          id: null,
        }),
      );
      return;
    }
    if (transport) {
      try {
        await self.transports[sessionId].handlePostMessage(req, res);
      } catch (error) {
        self.app.logger.error('Error handling MCP message', error);
        if (!res.headersSent) {
          res.writeHead(500, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal error' }, id: null }));
        } else {
          res.end();
        }
      }
    } else {
      res.writeHead(404).end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32602,
            message: 'Bad Request: No transport found for sessionId',
          },
          id: null,
        }),
      );
    }
  };
}

function getStreamProxyHandler(self: EggMcpRouter, proxy: MCPProxyApiClient): StreamProxyHandler {
  return async (req: http.IncomingMessage, res: http.ServerResponse) => {
    const mw = self.composeGlobalMiddleware(() => (self.app.middleware as any).teggCtxLifecycleMiddleware());
    const ctx = self.app.createContext(req, res) as unknown as Context;
    for (const hook of self.hooks) {
      await hook.preProxy?.(ctx, req, res);
    }
    const sessionId = req.headers['mcp-session-id'] as string | undefined;
    if (!sessionId) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'session id not have and run in proxy',
          },
          id: null,
        }),
      );
    } else {
      let transport: StreamableHTTPServerTransport;
      const existingTransport = self.streamTransports[sessionId];
      if (existingTransport instanceof StreamableHTTPServerTransport) {
        // The sender selected a particular registration before reading the request body.
        const registrationId = proxy.streamRegistrations.get(existingTransport);
        if (!registrationId || req.headers['mcp-proxy-registration-id'] !== registrationId) {
          res.writeHead(404, { 'content-type': 'application/json' });
          res.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32001, message: 'Session not found' }, id: null }));
          return;
        }
        transport = existingTransport;
      } else {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: {
              code: -32000,
              message: 'Bad Request: Session exists but uses a different transport protocol',
            },
            id: null,
          }),
        );
        return;
      }
      if (transport) {
        const finishRequest = self.beginStreamRequest(sessionId, transport);
        try {
          await self.app.ctxStorage.run(ctx, async () => {
            await mw(ctx, async () => {
              await transport.handleRequest(ctx.req, ctx.res);
              await self.waitResponseClosed(ctx.res);
            });
          });
        } finally {
          finishRequest();
        }
      } else {
        res.writeHead(400, { 'content-type': 'application/json' });
        res.end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: {
              code: -32602,
              message: 'Bad Request: No transport found for sessionId',
            },
            id: null,
          }),
        );
      }
    }
  };
}

export const MCPProxyHook: MCPControllerHook = {
  async preSSEInitHandle(ctx, transport, self) {
    const id = transport.sessionId;
    // cluster proxy
    await (self.app as any).mcpProxy.registerClient(id, process.pid);
    (self.app as any).mcpProxy.setProxyHandler(MCPProtocols.SSE, getSseProxyHandler(self));
    ctx.res.once('close', () => {
      self.clearSseMcpServer(transport);
      (self.app as any).mcpProxy
        .unregisterClient(id)
        .catch((error: unknown) =>
          self.app.logger.error('[mcp-proxy] unregister SSE client failed: %s', String(error)),
        );
    });
  },
  async onStreamSessionInitialized(_ctx, transport, _server, self, serverName) {
    const sessionId = transport.sessionId!;
    const proxy: MCPProxyApiClient = (self.app as any).mcpProxy;
    const registrationId = randomUUID();
    proxy.streamRegistrations.set(transport, registrationId);
    proxy.setProxyHandler(MCPProtocols.STREAM, getStreamProxyHandler(self, proxy));
    const closeFunc = transport.onclose;
    transport.onclose = async () => {
      try {
        await Promise.resolve(closeFunc?.());
      } finally {
        self.clearStreamMcpServer(sessionId, transport);
        await proxy.unregisterClient(sessionId, registrationId);
      }
    };
    await proxy.registerClient(sessionId, process.pid, { serverName, registrationId });
  },
  async checkAndRunProxy(ctx, type, sessionId, serverName) {
    const detail: ClientDetail | undefined = await (ctx.app as any).mcpProxy.getClient(sessionId);
    if (!detail || (type === MCPProtocols.STREAM && detail.serverName !== serverName)) {
      return false;
    }
    if (detail.pid !== process.pid) {
      ctx.respond = false;
      await (ctx.app as any).mcpProxy.proxyMessage(ctx, {
        detail,
        sessionId,
        type,
      });
      return true;
    }
    return false;
  },
};

@InnerObjectProto()
export class MCPProxyHookRegistrar {
  @Inject()
  @EggQualifier(EggType.APP)
  private readonly mcpRouter: EggMcpRouter;

  @LifecyclePostInject()
  protected registerHook(): void {
    this.mcpRouter.addHook(MCPProxyHook);
  }
}

export class MCPProxyApiClient extends APIClientBase {
  // `declare`: APIClientBase's constructor assigns `this._client`. Without
  // `declare`, this field declaration emits `this._client = undefined` after
  // super() under useDefineForClassFields (target ES2022), masking the base
  // value, so registerClient()/getClient() hit `undefined`.
  declare private _client: any;
  private logger: EggLogger;
  readonly streamRegistrations: WeakMap<StreamableHTTPServerTransport, string> = new WeakMap();
  private readonly proxyHandlerMap = new Map<ProxyAction, StreamableHTTPServerTransport['handleRequest']>();
  private port: number;
  private app: Application;
  private isAgent: boolean;
  private server?: http.Server;
  private _closed: boolean;

  constructor(options: { logger: EggLogger; messenger: any; app: Application; isAgent?: boolean }) {
    const app = options.app;
    const connectTimeout = app.config.mcp?.proxyConnectTimeout;
    super(
      Object.assign({}, options, {
        initMethod: '_init',
        cluster: (DataClient: any, clusterOptions: any) =>
          app.cluster(DataClient, {
            ...clusterOptions,
            ...(connectTimeout === undefined ? {} : { connectTimeout }),
          }),
      }),
    );
    this.logger = options.logger;
    this.port = 0;
    this.app = options.app;
    this.isAgent = !!options.isAgent;
    this._closed = false;
  }

  async _init(): Promise<void> {
    // The first request on a worker must already be able to look up its session owner.
    await this._client.ready();
    if (!this.isAgent) {
      this.server = http.createServer(async (req, res) => {
        const type = req.headers['mcp-proxy-type'];
        const handler =
          type === 'MCP_STDIO_PROXY' || type === 'MCP_SEE_PROXY' || type === 'MCP_STREAM_PROXY'
            ? this.proxyHandlerMap.get(type)
            : undefined;
        if (!handler) {
          res.writeHead(400, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32600, message: 'Invalid proxy type' },
              id: null,
            }),
          );
          return;
        }
        try {
          await TeggScope.runMaybe(this.app._teggScopeBag, () => handler(req, res));
        } catch (error) {
          this.logger.error('[mcp-proxy] proxy request failed: %s', error);
          if (!res.headersSent) res.writeHead(502);
          res.end();
        }
      });
      this.port = this.app.config.mcp?.proxyPort + (cluster.worker?.id ?? 0);
      await new Promise((resolve) =>
        this.server!.listen(this.port, () => {
          // const address = server.address()! as AddressInfo;
          // this.port = address.port;
          resolve(null);
        }),
      );
    }
  }

  async close(): Promise<void> {
    if (this._closed) {
      return;
    }
    this._closed = true;

    const server = this.server;
    this.server = undefined;
    try {
      if (server?.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close((err) => {
            if (err) {
              reject(err);
              return;
            }
            resolve();
          });
          server.closeAllConnections?.();
        });
      }
    } finally {
      await super.close();
    }
  }

  setProxyHandler(
    type: MCPProtocols,
    handler: StreamableHTTPServerTransport['handleRequest'] | SSEServerTransport['handlePostMessage'],
  ): void {
    let action: ProxyAction;
    switch (type) {
      case MCPProtocols.SSE:
        action = 'MCP_SEE_PROXY';
        break;
      case MCPProtocols.STDIO:
        action = 'MCP_STDIO_PROXY';
        break;
      default:
        action = 'MCP_STREAM_PROXY';
        break;
    }
    this.proxyHandlerMap.set(action, handler);
  }

  async registerClient(
    sessionId: string,
    pid: number,
    registration?: Pick<ClientDetail, 'serverName' | 'registrationId'>,
  ): Promise<void> {
    await this._client.registerClient(sessionId, {
      ...registration,
      pid,
      port: this.port,
    });
  }

  async unregisterClient(sessionId: string, registrationId?: string): Promise<void> {
    if (registrationId) await this._client.unregisterClient(sessionId, registrationId);
    else await this._client.unregisterClient(sessionId);
  }

  async getClient(sessionId: string): Promise<ClientDetail | undefined> {
    return this._client.getClient(sessionId);
  }

  async proxyMessage(ctx: Context, options: ProxyMessageOptions): Promise<void> {
    const { detail, sessionId, type } = options;
    if (ctx.res.destroyed) return;
    let body: Buffer | undefined;
    let proxyArg: string | undefined;
    if (ctx.req.method === 'POST') {
      try {
        const mediaType = contentType.parse(ctx.req.headers['content-type'] ?? 'application/json');
        if (mediaType.type !== 'application/json') {
          throw new Error('Expected application/json');
        }
        const charset = mediaType.parameters.charset ?? 'utf-8';
        // Koa body parsers can retain the original request after consuming the stream.
        const cached = 'rawBody' in ctx.request ? ctx.request.rawBody : undefined;
        if (ctx.req.readableEnded && (typeof cached === 'string' || Buffer.isBuffer(cached))) {
          body = Buffer.isBuffer(cached) ? cached : iconv.encode(cached, charset);
          if (body.length > MAXIMUM_MESSAGE_SIZE) throw new Error('MCP request body too large');
        } else {
          body = await getRawBody(ctx.req, { limit: MAXIMUM_MESSAGE_SIZE });
        }
        proxyArg = encodeURIComponent(iconv.decode(body, charset));
      } catch (error) {
        if (ctx.res.destroyed) return;
        this.logger.error(error);
        ctx.res.writeHead(400).end(
          JSON.stringify({
            jsonrpc: '2.0',
            error: { code: -32602, message: 'Bad Request: Invalid MCP request body' },
            id: null,
          }),
        );
        return;
      }
    }

    try {
      let action: ProxyAction;
      switch (type) {
        case 'SSE': {
          action = 'MCP_SEE_PROXY';
          const requestHeaders = buildProxyRequestHeaders(ctx.req.headers, action, sessionId);
          const resp = await fetch(
            `http://localhost:${detail.port}/mcp/message?sessionId=${encodeURIComponent(sessionId)}`,
            {
              headers: requestHeaders,
              body,
              method: ctx.req.method,
            },
          );
          const responseHeaders: Record<string, string> = {
            'mcp-proxy-arg': proxyArg ?? encodeURIComponent('{}'),
          };
          for (const [key, value] of resp.headers.entries()) {
            if (IGNORE_HEADERS.includes(key)) {
              continue;
            }
            responseHeaders[key] = value;
          }
          ctx.set(responseHeaders);
          ctx.res.statusCode = resp.status;
          ctx.res.statusMessage = resp.statusText;
          // checkAndRunProxy owns the raw response (ctx.respond is false).
          ctx.res.end(await resp.text());
          break;
        }
        case 'STDIO':
          action = 'MCP_STDIO_PROXY';
          ctx.res.writeHead(400).end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: {
                code: -32602,
                message: 'Bad Request: STDIO IS NOT IMPL',
              },
              id: null,
            }),
          );
          break;
        default: {
          action = 'MCP_STREAM_PROXY';
          ctx.respond = false;
          const requestHeaders = buildProxyRequestHeaders(ctx.req.headers, action, sessionId);
          if (detail.registrationId) requestHeaders['mcp-proxy-registration-id'] = detail.registrationId;
          const dispatcher = new Agent({
            bodyTimeout: 10 * 60 * 1000,
            headersTimeout: 30 * 1000,
            keepAliveTimeout: 10 * 1000,
            keepAliveMaxTimeout: 30 * 1000,
          });
          const controller = new AbortController();
          const onClose = () => controller.abort();
          ctx.res.once('close', onClose);
          try {
            if (ctx.res.destroyed) return;
            const response = await fetch(`http://localhost:${detail.port}`, {
              dispatcher,
              headers: requestHeaders,
              method: ctx.req.method,
              body,
              signal: controller.signal,
            });
            const responseHeaders: Record<string, string> = {};
            if (proxyArg !== undefined) responseHeaders['mcp-proxy-arg'] = proxyArg;
            for (const [key, value] of response.headers.entries()) {
              if (!IGNORE_HEADERS.includes(key)) responseHeaders[key] = value;
            }
            ctx.set(responseHeaders);
            ctx.res.statusCode = response.status;
            if (response.body) {
              // An idle SSE connection may never write a first event.
              ctx.res.flushHeaders();
              await pipeline(Readable.fromWeb(response.body), ctx.res);
            } else {
              ctx.res.end();
            }
          } catch (err) {
            if (controller.signal.aborted || ctx.res.destroyed) return;
            this.logger.error('[mcp-proxy] stream proxy fetch error: %s', String(err));
            if (ctx.res.headersSent) {
              ctx.res.destroy();
            } else {
              ctx.res.writeHead(502, { 'content-type': 'application/json' });
              ctx.res.end(
                JSON.stringify({
                  jsonrpc: '2.0',
                  error: { code: -32603, message: 'Proxy request failed' },
                  id: null,
                }),
              );
            }
          } finally {
            ctx.res.off('close', onClose);
            await dispatcher.close();
          }
          break;
        }
      }
    } catch (error) {
      this.logger.error(error);
      ctx.res.writeHead(500, { 'content-type': 'application/json' }).end(
        JSON.stringify({
          jsonrpc: '2.0',
          error: {
            code: -32603,
            message: 'Internal error',
          },
          id: null,
        }),
      );
      return;
    }
  }

  handleSseStream(ctx: Context, stream: ReadableStream<any>): void {
    const processStream = async () => {
      try {
        const reader = stream
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-ignore
          .pipeThrough(new TextDecoderStream())
          // eslint-disable-next-line @typescript-eslint/ban-ts-comment
          // @ts-ignore
          .pipeThrough(new EventSourceParserStream())
          .getReader();

        // eslint-disable-next-line no-constant-condition
        while (true) {
          const { value: event, done } = await reader.read();
          if (done) {
            break;
          }

          let eventData = 'event: message\n';

          if ((event as any)!.id) {
            eventData += `id: ${(event as any)!.id}\n`;
          }
          eventData += `data: ${JSON.stringify((event as any)!.data)}\n\n`;

          ctx.res.write(eventData);
        }
        ctx.res.write('event: terminate');
      } catch (error) {
        this.logger.error('[mcp-proxy] sse stream error: %s', error);
        if (!ctx.res.writableEnded) {
          ctx.res.statusCode = 500;
          ctx.res.end();
        }
      }
    };
    void processStream();
  }

  get delegates(): Record<string, string> {
    return {
      registerClient: 'invoke',
      unregisterClient: 'invoke',
      getClient: 'invoke',
    };
  }

  get DataClient(): typeof MCPProxyDataClient {
    return MCPProxyDataClient;
  }

  get clusterOptions(): { name: string } {
    return {
      name: 'MCPProxy',
    };
  }
}
