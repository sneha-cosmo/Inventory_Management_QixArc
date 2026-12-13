export const claudeConfig = JSON.stringify({
  mcpServers: {
    'invpredict-supabase': {
      command: 'C:/Program Files/nodejs/node.exe',
      args: [
        '--env-file=C:/Users/YOUR_NAME/.invpredict-private/supabase-mcp.env',
        'C:/path/to/InvPredict/mcp-supabase/dist/server.mjs'
      ]
    }
  }
}, null, 2);
