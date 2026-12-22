import type { ControllerRegisterFactory, RootProtoManager } from '@eggjs/controller-runtime';
import {
  AccessLevel,
  Inject,
  LifecyclePostInject,
  LifecyclePreDestroy,
  ControllerType,
  InnerObjectProto,
} from '@eggjs/tegg';
import type { WebSocketUpgradeEvent } from '@eggjs/tegg-types';
import { AbstractEventHandler, EventHandlerProto } from '@eggjs/tegg/standalone';

import { WebSocketControllerRegister } from './WebSocketControllerRegister.ts';

@InnerObjectProto({ accessLevel: AccessLevel.PUBLIC })
export class WebSocketRegisterProvider {
  @Inject()
  private readonly controllerRegisterFactory: ControllerRegisterFactory;

  #register?: WebSocketControllerRegister;
  #ready = false;

  @LifecyclePostInject()
  protected init(): void {
    for (const type of [ControllerType.WEBSOCKET, ControllerType.WEBSOCKET_FETCH]) {
      this.controllerRegisterFactory.registerControllerRegister(type, (proto) => {
        this.#register ??= new WebSocketControllerRegister();
        this.#register.addControllerProto(proto);
        return this.#register;
      });
    }
  }

  getRegister(manager: RootProtoManager): WebSocketControllerRegister | undefined {
    if (!this.#ready && this.#register) {
      this.#register.doRegister(manager);
      this.#ready = true;
    }
    return this.#register;
  }

  @LifecyclePreDestroy()
  protected close(): void {
    this.#register?.close();
  }
}

@EventHandlerProto('websocket', { accessLevel: AccessLevel.PUBLIC })
export class WebSocketEventHandler extends AbstractEventHandler<WebSocketUpgradeEvent, void> {
  @Inject()
  private readonly rootProtoManager: RootProtoManager;

  @Inject()
  private readonly webSocketRegisterProvider: WebSocketRegisterProvider;

  async handleEvent(event: WebSocketUpgradeEvent): Promise<void> {
    const register = this.webSocketRegisterProvider.getRegister(this.rootProtoManager);
    const handled = await register?.handleUpgrade(event);
    if (!handled) WebSocketControllerRegister.rejectSocket(event.socket, 404, 'Not Found');
  }
}
