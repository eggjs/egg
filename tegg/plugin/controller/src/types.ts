import type { ControllerMetaBuilderFactory } from '@eggjs/controller-decorator';
import type { RootProtoManager } from '@eggjs/controller-runtime';
import '@eggjs/tegg-plugin/types';

import type { EggMcpRouter } from './lib/impl/mcp/EggMcpRouter.ts';
import type { WebSocketControllerRegister } from './lib/impl/websocket/WebSocketControllerRegister.ts';

declare module 'egg' {
  interface Application {
    webSocketRegister: WebSocketControllerRegister;
    rootProtoManager: RootProtoManager;
    controllerMetaBuilderFactory: typeof ControllerMetaBuilderFactory;
    mcpRouter?: EggMcpRouter;
  }
}
