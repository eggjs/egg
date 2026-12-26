import { InjectContext, MCPController, MCPTool, ToolArgsSchema } from '@eggjs/tegg';
import { z } from 'zod';

const AddArgsSchema = {
  a: z.number(),
  b: z.number(),
};

@MCPController()
export class CalcMCPController {
  @MCPTool({ description: 'add two numbers' })
  async add(@ToolArgsSchema(AddArgsSchema) args: { a: number; b: number }) {
    return {
      content: [
        {
          type: 'text' as const,
          text: `${args.a + args.b}`,
        },
      ],
    };
  }

  @MCPTool({
    description: 'inspect request context',
    outputSchema: { value: z.string() },
    meta: { ui: { resourceUri: 'ui://test/tool', visibility: ['model', 'app'] } },
  })
  async inspect(@InjectContext() ctx: import('egg').Context) {
    return {
      content: [{ type: 'text' as const, text: ctx.path }],
      structuredContent: { value: ctx.get('x-test') },
    };
  }
}
@MCPController({ name: 'other' })
export class OtherMCPController {
  @MCPTool({ description: 'identify the other server' })
  async identify() {
    return { content: [{ type: 'text' as const, text: 'other' }] };
  }
}
