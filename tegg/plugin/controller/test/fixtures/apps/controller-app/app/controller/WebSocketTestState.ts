import { TeggScope } from '@eggjs/tegg-types';

const streamCloseSlot = Symbol('webSocketFetchStreamCloseEvents');

export function getStreamCloseEvents(): Map<string, string> {
  return TeggScope.resolve(streamCloseSlot, () => new Map<string, string>(), 'WebSocketTestState');
}
