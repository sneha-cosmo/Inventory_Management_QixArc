import { parseArgs } from 'node:util';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { BackupError, loadBackup } from './backup.mjs';
import { createQueries } from './queries.mjs';
import { createServer } from './server.mjs';

const usage = 'Usage: node dist/invpredict-mcp.mjs --backup <absolute-json-path> [--stale-after-hours <1–8760>]';

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        backup: { type: 'string' },
        'stale-after-hours': { type: 'string', default: '24' },
        help: { type: 'boolean', short: 'h' },
      },
      strict: true,
      allowPositionals: false,
    }));
  } catch {
    process.stderr.write(usage + '\n');
    process.exitCode = 1;
    return;
  }

  if (values.help) {
    process.stderr.write(usage + '\n');
    return;
  }
  const maxAge = values['stale-after-hours'];
  const staleAfterHours = Number(maxAge);
  if (!values.backup || !/^\d{1,4}$/.test(maxAge) || staleAfterHours < 1 || staleAfterHours > 8760) {
    process.stderr.write(usage + '\n');
    process.exitCode = 1;
    return;
  }
  const queries = createQueries(await loadBackup(values.backup), { staleAfterHours });
  serveStdio(() => createServer(queries));
}

main().catch(error => {
  process.stderr.write(
    (error instanceof BackupError ? error.message : 'InvPredict MCP could not start.') + '\n',
  );
  process.exitCode = 1;
});
