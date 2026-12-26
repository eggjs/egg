# WebSocket controllers

Use `@WebSocketController` to handle a connection directly. Use `@WebSocketFetchController` when each incoming message should invoke a method and stream a reply.

In an Egg application with Tegg controllers enabled, install `@eggjs/tegg` and add `@types/ws` as a development dependency. Egg discovers the exported classes in `app/controller`.

```ts
// app/controller/socket.ts
import { Readable } from 'node:stream';
import {
  WebSocketController,
  WebSocketData,
  WebSocketFetchController,
  WebSocketFetchMethod,
  WebSocketMethod,
  WebSocketSocket,
} from '@eggjs/tegg';
import type { RawData, WebSocket } from 'ws';

@WebSocketController({ path: '/ws' })
export class EchoController {
  @WebSocketMethod({ path: '/echo' })
  echo(@WebSocketSocket() socket: WebSocket) {
    socket.on('message', (data, isBinary) => socket.send(data, { binary: isBinary }));
  }
}

@WebSocketFetchController({ path: '/ws/reply' })
export class ReplyController {
  @WebSocketFetchMethod()
  reply(@WebSocketData() data: RawData) {
    return Readable.from(['received', data.toString()]);
  }
}
```

Start the app and connect a WebSocket client to either path. Send the text `hello`.

| Path        | Handler                                                                                          | What the client receives                       |
| ----------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------- |
| `/ws/echo`  | `echo` runs once per connection and registers a listener.                                        | One message, `hello`.                          |
| `/ws/reply` | `reply` runs once per message. Each chunk of its Node.js `Readable` becomes a WebSocket message. | Two messages in order, `received` and `hello`. |

A Fetch handler may also return nothing. Egg finishes the current response before dispatching the next message on that connection. Limit incoming traffic at the gateway to keep queues small.

HTTP middleware does not automatically protect WebSocket upgrades. Check credentials before the handshake at the gateway. WebSocket middleware runs after the handshake, so explicitly close the socket if it denies access.
