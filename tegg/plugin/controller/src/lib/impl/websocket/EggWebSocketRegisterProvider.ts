import { ControllerType } from '@eggjs/controller-decorator';
import { CONTROLLER_LOAD_UNIT, type ControllerRegisterFactory } from '@eggjs/controller-runtime';
import { EggQualifier, EggType, Inject, LoadUnitInstanceLifecycleProto } from '@eggjs/core-decorator';
import { LifecyclePostInject, type LifecycleHook } from '@eggjs/lifecycle';
import type { LoadUnitInstance, LoadUnitInstanceLifecycleContext } from '@eggjs/tegg-runtime';

import type { WebSocketControllerRegister } from './WebSocketControllerRegister.ts';

@LoadUnitInstanceLifecycleProto({ name: 'webSocketRegisterProvider' })
export class EggWebSocketRegisterProvider implements LifecycleHook<LoadUnitInstanceLifecycleContext, LoadUnitInstance> {
  @Inject()
  @EggQualifier(EggType.APP)
  private readonly webSocketRegister: WebSocketControllerRegister;

  @Inject()
  private readonly controllerRegisterFactory: ControllerRegisterFactory;

  @LifecyclePostInject()
  protected init(): void {
    for (const type of [ControllerType.WEBSOCKET, ControllerType.WEBSOCKET_FETCH]) {
      this.controllerRegisterFactory.registerControllerRegister(type, (proto) => {
        this.webSocketRegister.addControllerProto(proto);
        return this.webSocketRegister;
      });
    }
  }

  async postCreate(_ctx: LoadUnitInstanceLifecycleContext, instance: LoadUnitInstance): Promise<void> {
    if (instance.loadUnit.type === CONTROLLER_LOAD_UNIT) this.webSocketRegister.doRegister();
  }
}
