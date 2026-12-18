// Minimal MCP server over stdio for the tests: `add` and `fail` tools.
// `node --test` also loads every file in test/, so only serve when spawned by a test.
if (!process.env.FIXTURE_TOKEN) process.exit(0);
import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema, ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

const server = new Server({ name: 'fixture', version: '1.0.0' }, { capabilities: { tools: {} } });
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: 'add',
      description: 'Add two numbers',
      inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] },
    },
    { name: 'fail', description: 'Always fails', inputSchema: { type: 'object', properties: {} } },
  ],
}));
server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
  if (params.name === 'add')
    return { content: [{ type: 'text', text: String(params.arguments.a + params.arguments.b) }] };
  return { content: [{ type: 'text', text: 'boom' }], isError: true };
});
await server.connect(new StdioServerTransport());
