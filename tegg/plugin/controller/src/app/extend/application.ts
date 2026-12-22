import type { Application } from 'egg';

import MCPRequestUnitTest from '../../lib/impl/mcp/MCPRequestUnitTest.ts';

export default {
  mcpRequest(this: Application, name?: string): MCPRequestUnitTest {
    return new MCPRequestUnitTest({ app: this, serverName: name });
  },
};
