import type { EggLogger } from 'egg';
import { Base } from 'sdk-base';

import type { ClientDetail } from '../index.ts';

export class MCPProxyDataClient extends Base {
  private readonly clients: Map<string, ClientDetail>;
  private readonly logger: EggLogger;
  constructor(options: { logger: EggLogger }) {
    const superOptions = Object.assign(
      {},
      {
        initMethod: '_init',
      },
    );
    super(superOptions);
    this.clients = new Map();
    this.logger = options.logger;
  }

  // eslint-disable-next-line @typescript-eslint/no-empty-function
  async _init(): Promise<void> {}

  async registerClient(sessionId: string, client: ClientDetail): Promise<void> {
    this.logger.info('[MCPClientManager] register client %s pid %s', sessionId, client.pid);
    this.clients.set(sessionId, client);
  }

  async getClient(sessionId: string): Promise<ClientDetail | undefined> {
    return this.clients.get(sessionId);
  }

  async unregisterClient(sessionId: string, registrationId?: string): Promise<void> {
    if (this.clients.get(sessionId)?.registrationId === registrationId) this.clients.delete(sessionId);
  }
}
