# WebSocket 控制器

需要直接管理连接时，使用 `@WebSocketController`。需要为每条消息调用一次方法并流式回复时，使用 `@WebSocketFetchController`。

在已启用 Tegg 控制器的 Egg 应用中安装 `@eggjs/tegg`，并将 `@types/ws` 加入开发依赖。Egg 会发现 `app/controller` 中导出的控制器类。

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

启动应用，用 WebSocket 客户端连接以下任一路径，发送文本 `hello`。

| 路径        | 方法何时执行                                                                                     | 客户端收到的消息                 |
| ----------- | ------------------------------------------------------------------------------------------------ | -------------------------------- |
| `/ws/echo`  | 每次建立连接时调用一次 `echo`，由它注册消息监听器。                                              | 一条消息 `hello`。               |
| `/ws/reply` | 每收到一条消息调用一次 `reply`。返回的 Node.js `Readable` 每输出一个数据块，框架就发送一条消息。 | 依次收到 `received` 和 `hello`。 |

Fetch 方法也可以不返回内容。同一连接上，框架会等当前响应结束再处理下一条消息。长时间输出时，建议在网关限制发消息的速率，避免消息堆积。

普通 HTTP 中间件不会自动保护 WebSocket 升级请求。需要在握手前鉴权时，请在网关完成。WebSocket 中间件在握手后执行，如果要拒绝访问，请显式关闭连接。
