import { McpServer } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { z } from 'zod';
import { checked, createDatabase, errorMessages, ToolError } from './database.mjs';
import { diagnosticsUri, recordTool, serverInfo } from './runtime.mjs';
import { tools, verifyInput } from './tools.mjs';

const database = createDatabase();
const readOnlyHint = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };

function errorCode(error) {
  return error instanceof ToolError ? error.code : 'INTERNAL';
}

function response(result, code) {
  return {
    structuredContent: result,
    content: [{ type: 'text', text: JSON.stringify(result) }],
    ...(code ? { isError: true } : {}),
  };
}

async function diagnostics() {
  const base = {
    readOnly: true, writeEnabled: false, configured: database.configured,
    uptimeSeconds: Math.floor(process.uptime()),
  };
  try {
    const { client, user } = await database.staff();
    await checked(client.from('v_item_stock').select('id').limit(1));
    return { ...base, supabase: 'connected', authorizedTools: tools.filter(tool => tool.authorize(user)).map(tool => tool.name) };
  } catch (error) {
    const code = errorCode(error);
    return { ...base, supabase: code === 'NOT_CONFIGURED' ? 'not-configured' : 'error', error: code, authorizedTools: [] };
  }
}

function createServer() {
  const server = new McpServer(serverInfo);
  for (const tool of tools) {
    server.registerTool(tool.name, {
      description: tool.description,
      inputSchema: tool.input,
      outputSchema: z.record(z.string(), z.unknown()),
      annotations: readOnlyHint,
    }, async input => {
      try {
        const args = verifyInput(tool, input);
        const { client } = await database.staff(tool.authorize);
        const result = await tool.run(client, args, new Date());
        recordTool(tool.name);
        return response({ ok: true, ...result });
      } catch (error) {
        const code = errorCode(error);
        recordTool(tool.name, code);
        return response({ ok: false, error: { code, message: errorMessages[code] } }, code);
      }
    });
  }
  server.registerResource('invpredict_diagnostics', diagnosticsUri, {
    description: 'Check the local server configuration and authorized Supabase connectivity.',
    mimeType: 'application/json',
  }, async () => ({
    contents: [{ uri: diagnosticsUri, mimeType: 'application/json', text: JSON.stringify(await diagnostics()) }],
  }));
  return server;
}

try {
  serveStdio(createServer);
} catch {
  process.stderr.write('InvPredict Supabase MCP could not start.\n');
  process.exitCode = 1;
}
