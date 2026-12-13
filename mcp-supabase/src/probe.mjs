import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { errorMessages } from './database.mjs';
import { diagnosticsUri, recentTools, serverInfo } from './runtime.mjs';
import { tools, unavailableTools } from './tools.mjs';

const launchEnv = [
  'INVPREDICT_SUPABASE_URL', 'INVPREDICT_SUPABASE_KEY', 'INVPREDICT_STAFF_EMAIL', 'INVPREDICT_STAFF_PASSWORD',
  'INVPREDICT_MCP_MODE', 'INVPREDICT_MCP_RUNTIME_DIR',
];
const requestOptions = { timeout: 12_000, cacheMode: 'bypass' };

const failureMessages = {
  ...errorMessages,
  MCP_STOPPED: 'The monitored Supabase MCP process is stopped.',
  MCP_PROTOCOL: 'The monitored process did not complete its MCP protocol checks.',
};

export function createProbe(directory, entry = new URL('./server.mjs', import.meta.url)) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(entry)],
    cwd: fileURLToPath(new URL('../', import.meta.url)),
    env: Object.fromEntries(launchEnv.flatMap(key => process.env[key] === undefined ? [] : [[key, process.env[key]]])),
    stderr: 'ignore',
    maxBufferSize: 256_000,
  });
  const client = new Client({ name: 'invpredict-monitor', version: '1.0.0' });
  let session = 'connecting';
  let lastError = null;
  let currentError = null;
  let lastSuccess = null;
  let lastCheck;
  let pending;
  const failures = [];

  client.onerror = () => { if (session === 'connected') rememberFailure('MCP_PROTOCOL'); };

  function rememberFailure(code) {
    if (currentError === code) return;
    currentError = code;
    lastError = { at: new Date().toISOString(), code, message: failureMessages[code] };
    failures.unshift(lastError);
    if (failures.length > 20) failures.pop();
  }

  const connection = client.connect(transport, requestOptions).then(() => {
    session = 'connected';
  }, () => {
    session = 'error';
    rememberFailure('MCP_PROTOCOL');
  });

  function processRunning() {
    if (!transport.pid) return false;
    try {
      process.kill(transport.pid, 0);
      return true;
    } catch {
      return false;
    }
  }

  async function check() {
    const base = {
      schema: 1, server: null, process: processRunning() ? 'connected' : 'disconnected',
      protocol: 'unknown', supabase: 'unknown', checkedAt: new Date().toISOString(),
      lastSuccess, lastError, readOnly: null, writeEnabled: null, registeredCount: null,
      authentication: 'unknown', transport: 'stdio', claudeDesktop: 'unknown', uptimeSeconds: null,
      tools: unavailableTools, failures,
    };
    if (session === 'connecting') return { ...base, protocol: 'connecting' };
    if (session === 'error') return { ...base, protocol: 'error' };
    if (base.process === 'disconnected') {
      rememberFailure('MCP_STOPPED');
      return { ...base, protocol: 'disconnected', lastError };
    }
    let registered;
    let server;
    const options = { ...requestOptions, signal: AbortSignal.timeout(requestOptions.timeout) };
    try {
      await client.ping(options);
      const version = client.getServerVersion();
      if (!version || version.name !== serverInfo.name) throw new Error('Unexpected MCP server');
      server = { name: version.name, version: version.version };
      registered = (await client.listTools(undefined, options)).tools;
    } catch {
      const alive = processRunning();
      rememberFailure(alive ? 'MCP_PROTOCOL' : 'MCP_STOPPED');
      return { ...base, process: alive ? 'connected' : 'disconnected', protocol: alive ? 'error' : 'disconnected', lastError };
    }

    const registeredNames = new Set(registered.map(tool => tool.name));
    const catalogue = registered.map(tool => ({
      name: tool.name,
      description: tool.description ?? '',
      classification: tool.annotations?.readOnlyHint === true ? 'read-only' : 'write',
      registration: 'registered',
      availability: 'unverified',
      permission: tools.find(definition => definition.name === tool.name)?.permission,
    }));
    const protocolStatus = {
      ...base, server, protocol: 'connected', registeredCount: registered.length,
      tools: [...catalogue, ...unavailableTools.filter(tool => !registeredNames.has(tool.name))],
    };

    try {
      const resource = await client.readResource({ uri: diagnosticsUri }, options);
      const details = JSON.parse(resource.contents[0].text);
      if (!['connected', 'not-configured', 'error'].includes(details.supabase) ||
          typeof details.configured !== 'boolean' || !Number.isSafeInteger(details.uptimeSeconds) ||
          details.readOnly !== true || details.writeEnabled !== false || !Array.isArray(details.authorizedTools) ||
          catalogue.some(tool => tool.classification !== 'read-only' || !tool.permission)) {
        throw new Error('Invalid server diagnostics');
      }
      const finishedAt = new Date().toISOString();
      if (details.supabase === 'connected') {
        lastSuccess = finishedAt;
        currentError = null;
      } else if (details.supabase === 'error') {
        rememberFailure(Object.hasOwn(errorMessages, details.error) ? details.error : 'INTERNAL');
      }
      const verified = catalogue.map(tool => ({
        ...tool,
        availability: details.supabase === 'connected'
          ? (details.authorizedTools.includes(tool.name) ? 'available' : 'permission-denied') : 'unverified',
      }));
      return {
        ...protocolStatus, checkedAt: finishedAt, supabase: details.supabase,
        readOnly: true, writeEnabled: false, uptimeSeconds: details.uptimeSeconds,
        authentication: details.supabase === 'connected' ? 'staff-session'
          : details.configured ? 'unknown' : 'not-configured',
        lastSuccess, lastError, tools: [...verified, ...unavailableTools.filter(tool => !registeredNames.has(tool.name))],
      };
    } catch {
      const alive = processRunning();
      rememberFailure(alive ? 'MCP_PROTOCOL' : 'MCP_STOPPED');
      return {
        ...(alive ? protocolStatus : base), process: alive ? 'connected' : 'disconnected',
        protocol: alive ? 'error' : 'disconnected', lastError,
      };
    }
  }

  return {
    connection,
    close: () => client.close(),
    async status(fresh = false) {
      if (!pending && (fresh || !lastCheck || Date.now() - Date.parse(lastCheck.checkedAt) >= 2_000)) {
        pending = check().then(result => { lastCheck = result; }).finally(() => { pending = undefined; });
      }
      if (pending) await pending;
      // Re-check liveness before returning cached success after a stopped process.
      if (lastCheck.process === 'connected' && !processRunning()) lastCheck = await check();
      return { ...lastCheck, ...recentTools(directory) };
    },
  };
}
