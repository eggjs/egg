import type { WebSocketContext } from '@eggjs/controller-decorator';
import type { Context } from 'egg';
import type { WebSocket } from 'ws';

export function extendWebSocketContext(
  ctx: Context,
  webSocket: WebSocket,
  params: Record<string, string>,
): WebSocketContext<WebSocket> {
  Object.defineProperty(ctx, 'webSocket', {
    configurable: true,
    enumerable: false,
    value: webSocket,
  });
  ctx.params = params;
  return ctx as WebSocketContext<WebSocket>;
}
