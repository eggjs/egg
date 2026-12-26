import type { IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { PassThrough, pipeline, type Readable } from 'node:stream';

import type { ServiceWorkerWebSocketContext } from '@eggjs/service-worker-controller';
import {
  InjectContext,
  HTTPHeaders,
  HTTPParam,
  HTTPQueries,
  HTTPQuery,
  Middleware,
  HTTPRequest,
  WebSocketClose,
  WebSocketCloseCode,
  WebSocketCloseReason,
  WebSocketController,
  WebSocketData,
  WebSocketError,
  type WebSocketFetchClose,
  WebSocketFetchController,
  WebSocketFetchMethod,
  WebSocketFetchOnClose,
  WebSocketFetchOnConnection,
  WebSocketFetchOnError,
  WebSocketFetchOnOpen,
  WebSocketMethod,
  WebSocketSocket,
  WebSocketStream,
} from '@eggjs/tegg';
import { TeggScope } from '@eggjs/tegg-types';
import type { Context as EggContext } from 'egg';
import type { RawData, WebSocket } from 'ws';

interface WebSocketFetchRequest {
  content: string;
  close?: boolean;
  error?: boolean;
  delayMs?: number;
  waitForPing?: boolean;
  holdOpen?: boolean;
  observeClose?: boolean;
  pipeline?: boolean;
}

const eventsSlot = Symbol('webSocketTestEvents');

export function getWebSocketTestEvents(): { close: string[]; streamClose: string[] } {
  return TeggScope.resolve(eventsSlot, () => ({ close: [], streamClose: [] }), 'WebSocketTestEvents');
}

async function webSocketShortCircuit(ctx: EggContext) {
  const webSocketCtx = ctx as unknown as ServiceWorkerWebSocketContext;
  webSocketCtx.webSocket.send(
    JSON.stringify({
      type: 'middleware',
      path: ctx.path,
    }),
  );
}

@WebSocketController({
  path: '/ws',
})
export class StandaloneWebSocketController {
  @WebSocketMethod({
    path: '/echo/:id',
  })
  async echo(
    @WebSocketSocket() socket: WebSocket,
    @HTTPParam() id: string,
    @HTTPQuery() name: string,
    @HTTPQueries({ name: 'tag' }) tags: string[],
    @HTTPHeaders() headers: IncomingHttpHeaders,
    @HTTPRequest() request: IncomingMessage,
    @InjectContext() ctx: ServiceWorkerWebSocketContext,
  ) {
    socket.send(
      JSON.stringify({
        type: 'ready',
        id,
        name,
        tags,
        header: headers['x-client-id'],
        url: request.url,
        path: ctx.path,
        sameSocket: ctx.webSocket === socket,
      }),
    );

    socket.on('message', (data) => {
      socket.send(
        JSON.stringify({
          type: 'echo',
          data: data.toString(),
        }),
      );
    });
  }

  @WebSocketMethod({
    path: '/stream/:id',
  })
  stream(@WebSocketStream() input: Readable, @HTTPParam() id: string, @HTTPQuery() name: string) {
    const output = new PassThrough();
    output.write(
      JSON.stringify({
        type: 'ready',
        id,
        name,
      }),
    );

    input.on('data', (data) => {
      output.write(
        JSON.stringify({
          type: 'stream',
          data: data.toString(),
        }),
      );
    });
    input.on('end', () => output.end());
    input.on('error', (error) => output.destroy(error));

    return output;
  }

  @WebSocketMethod({
    path: '/optional/:id?',
  })
  optional(@HTTPParam() id: string | undefined, @WebSocketSocket() socket: WebSocket) {
    socket.send(
      JSON.stringify({
        type: 'optional',
        id: id ?? null,
      }),
    );
  }

  @Middleware(webSocketShortCircuit)
  @WebSocketMethod({
    path: '/middleware-short-circuit',
  })
  middlewareShortCircuit() {
    throw new Error('middleware should not invoke this method');
  }

  @WebSocketMethod({
    path: '/timeout',
    timeout: 20,
  })
  async timeout() {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

@WebSocketFetchController({
  path: '/ws-fetch/:id',
})
export class StandaloneWebSocketFetchController {
  @WebSocketFetchOnConnection()
  onConnection(
    @HTTPParam() id: string,
    @HTTPHeaders() headers: IncomingHttpHeaders,
    @InjectContext() ctx: ServiceWorkerWebSocketContext,
  ) {
    if (id === 'connection-error') {
      throw new Error('fetch connection error');
    }
    ctx.webSocket.send(
      JSON.stringify({
        type: 'connection',
        header: headers['x-client-id'],
        path: ctx.path,
      }),
    );
  }

  @WebSocketFetchOnOpen()
  onOpen(@InjectContext() ctx: ServiceWorkerWebSocketContext) {
    ctx.webSocket.send(
      JSON.stringify({
        type: 'open',
        path: ctx.path,
      }),
    );
  }

  @WebSocketFetchMethod()
  onData(
    @WebSocketData() data: RawData,
    @WebSocketClose() close: WebSocketFetchClose,
    @HTTPParam() id: string,
    @HTTPQuery() name: string,
    @HTTPQueries({ name: 'tag' }) tags: string[],
    @HTTPHeaders() headers: IncomingHttpHeaders,
    @InjectContext() ctx: ServiceWorkerWebSocketContext,
  ) {
    const body = JSON.parse(data.toString()) as WebSocketFetchRequest;
    const source = new PassThrough();
    const output = body.pipeline ? new PassThrough() : source;
    if (body.pipeline) {
      pipeline(source, output, () => {
        // WebSocketFetch observes errors from the returned output stream.
      });
    }
    source.write(
      JSON.stringify({
        type: 'data',
        phase: 1,
        id,
        name,
        tags,
        header: headers['x-client-id'],
        path: ctx.path,
        content: body.content,
      }),
    );

    if (body.observeClose) {
      const { streamClose } = getWebSocketTestEvents();
      output.once('close', () => {
        streamClose.push(`${id}:${body.content}:${output.readableEnded}:${output.destroyed}`);
      });
      if (body.pipeline) {
        source.once('close', () => {
          streamClose.push(`source:${id}:${body.content}:${source.readableEnded}:${source.destroyed}`);
        });
      }
    }

    if (body.holdOpen) {
      if (id === 'queued-error') ctx.webSocket.emit('error', new Error('while streaming'));
      return output;
    }

    const finish = () => {
      if (source.destroyed) {
        return;
      }
      if (body.error) {
        source.destroy(new Error(`fetch error: ${body.content}`));
        return;
      }
      source.write(
        JSON.stringify({
          type: 'data',
          phase: 2,
          id,
          content: body.content,
        }),
      );
      source.end();
    };
    if (body.waitForPing) {
      // A control frame can release this response while data frames are serialized.
      ctx.webSocket.once('ping', finish);
      source.once('close', () => ctx.webSocket.off('ping', finish));
    } else {
      setTimeout(finish, body.delayMs ?? 10);
    }

    if (body.close) {
      output.once('end', () => setImmediate(() => close(1000, 'server done')));
    }
    return output;
  }

  @WebSocketFetchOnError()
  onError(
    @WebSocketError() error: Error,
    @HTTPHeaders() headers: IncomingHttpHeaders,
    @InjectContext() ctx: ServiceWorkerWebSocketContext,
  ) {
    if (ctx.path === '/ws-fetch/queued-error') {
      getWebSocketTestEvents().close.push('error:' + error.message);
      return;
    }
    ctx.webSocket.send(
      JSON.stringify({
        type: 'error',
        message: error.message,
        header: headers['x-client-id'],
        path: ctx.path,
      }),
    );
  }

  @WebSocketFetchOnClose()
  async onClose(@WebSocketCloseCode() code: number, @WebSocketCloseReason() reason: Buffer, @HTTPParam() id: string) {
    if (id === 'shutdown') await new Promise((resolve) => setImmediate(resolve));
    getWebSocketTestEvents().close.push(`${id}:${code}:${reason.toString()}`);
  }
}
