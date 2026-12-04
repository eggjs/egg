import { debuglog } from 'node:util';

import { MockAgent, setGlobalDispatcher, getGlobalDispatcher, Dispatcher, HttpClient } from 'urllib';

const debug = debuglog('egg/mock/lib/mock_agent');

const mockState = globalThis as typeof globalThis & {
  __mockAgent: MockAgent | null;
  __globalDispatcher: Dispatcher | undefined;
  __httpClientDispatchers: Map<HttpClient, Dispatcher>;
};

mockState.__mockAgent = null;
mockState.__httpClientDispatchers = new Map<HttpClient, Dispatcher>();

export function getMockAgent(app?: { httpClient?: HttpClient }): MockAgent {
  debug('getMockAgent');
  if (!mockState.__mockAgent) {
    mockState.__globalDispatcher = getGlobalDispatcher();
    debug('create global dispatcher');
  }
  if (app?.httpClient && !mockState.__httpClientDispatchers.has(app.httpClient)) {
    const dispatcher = app.httpClient.getDispatcher();
    // Clients that use the global dispatcher already follow setGlobalDispatcher.
    // Keep them global after restore, including Node.js 26's built-in dispatcher.
    if (dispatcher !== getGlobalDispatcher()) {
      mockState.__httpClientDispatchers.set(app.httpClient, dispatcher);
      debug('add new httpClient, size: %d', mockState.__httpClientDispatchers.size);
    }
  }
  if (!mockState.__mockAgent) {
    mockState.__mockAgent = new MockAgent();
    setGlobalDispatcher(mockState.__mockAgent);
    debug('create new mockAgent');
  }
  if (app?.httpClient && mockState.__httpClientDispatchers.has(app.httpClient)) {
    app.httpClient.setDispatcher(mockState.__mockAgent);
  }
  return mockState.__mockAgent;
}

export async function restoreMockAgent(): Promise<void> {
  debug('restoreMockAgent start');
  if (mockState.__globalDispatcher) {
    setGlobalDispatcher(mockState.__globalDispatcher);
    mockState.__globalDispatcher = undefined;
    debug('restore global dispatcher');
  }
  debug('restore httpClient, size: %d', mockState.__httpClientDispatchers.size);
  for (const [httpClient, dispatcher] of mockState.__httpClientDispatchers) {
    httpClient.setDispatcher(dispatcher);
  }
  mockState.__httpClientDispatchers.clear();
  if (mockState.__mockAgent) {
    const agent = mockState.__mockAgent;
    mockState.__mockAgent = null;
    await agent.close();
    debug('close mockAgent');
  }
  debug('restoreMockAgent end');
}
