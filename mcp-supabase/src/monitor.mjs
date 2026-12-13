import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { chmod, realpath, stat, unlink, writeFile } from 'node:fs/promises';
import { extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createProbe } from './probe.mjs';
import { runtimeDirectory } from './runtime.mjs';

const tokenPath = '/__invpredict_mcp/pair';
const statusPath = '/__invpredict_mcp/status';
const cookieName = 'invpredict_mcp_monitor';
const host = '127.0.0.1';
const appDist = fileURLToPath(new URL('../../dist/', import.meta.url));
const MAX_BODY = 512;

const mimeTypes = {
  '.css': 'text/css', '.js': 'text/javascript', '.html': 'text/html; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.webp': 'image/webp', '.woff': 'font/woff', '.woff2': 'font/woff2',
};

function send(response, status, body, type = 'text/plain; charset=utf-8') {
  response.writeHead(status, { 'Content-Type': type });
  response.end(body);
}

function sameToken(input, secret) {
  return typeof input === 'string' && /^[a-f0-9]{64}$/.test(input) && Boolean(secret) &&
    timingSafeEqual(Buffer.from(input, 'hex'), Buffer.from(secret, 'hex'));
}

function cookieValue(raw) {
  return raw?.split(';').map(cookie => cookie.trim()).find(cookie => cookie.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
}

function rateLimit(max) {
  let remaining = max;
  let until = 0;
  return () => {
    const now = Date.now();
    if (now >= until) {
      remaining = max;
      until = now + 60_000;
    }
    if (!remaining) return false;
    remaining--;
    return true;
  };
}

function pairPage(message, form = true) {
  return '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width">' +
    '<title>Pair InvPredict MCP monitoring</title><h1>Pair InvPredict MCP monitoring</h1><p>' + message + '</p>' +
    (form ? '<form method="post" action="' + tokenPath + '"><label>Local pairing token ' +
      '<input type="password" name="token" autocomplete="off" required minlength="64" maxlength="64"></label> ' +
      '<button type="submit">Pair this browser</button></form>' : '<p><a href="/">Open InvPredict</a></p>') + '</html>';
}

async function serveAsset(request, response, appDirectory, path) {
  const workspace = path === '/' || path === '/self-test';
  if (!workspace && !/^\/(?:assets\/[a-zA-Z0-9_./-]+|favicon\.ico)$/.test(path)) {
    send(response, 404, 'Not found');
    return;
  }
  try {
    const root = await realpath(appDirectory);
    const candidate = await realpath(join(root, workspace ? 'index.html' : path.slice(1)));
    const within = relative(root, candidate);
    const type = mimeTypes[extname(candidate)];
    if (isAbsolute(within) || within === '..' || within.startsWith('..' + sep) || !type || !(await stat(candidate)).isFile()) {
      send(response, 404, 'Not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': type });
    if (request.method === 'HEAD') response.end();
    else await pipeline(createReadStream(candidate), response);
  } catch {
    if (response.headersSent) response.destroy();
    else send(response, workspace ? 503 : 404, workspace ? 'Build InvPredict with npm run build, then reload this page.' : 'Not found');
  }
}

export async function startMonitor({ port = 4317, directory = runtimeDirectory(), appDirectory = appDist, entry } = {}) {
  let pairing = randomBytes(32).toString('hex');
  const session = randomBytes(32).toString('hex');
  const pairingFile = join(directory, 'monitor-pairing.txt');
  const allowStatus = rateLimit(90);
  const allowPairing = rateLimit(10);
  let origin;
  let probe;

  async function handle(request, response) {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Referrer-Policy', 'no-referrer');
    response.setHeader('X-Content-Type-Options', 'nosniff');
    response.setHeader('X-Frame-Options', 'DENY');
    if (!origin || request.headers.host !== new URL(origin).host ||
        (request.headers.origin !== undefined && request.headers.origin !== origin) ||
        !request.url?.startsWith('/') || request.url.startsWith('//')) {
      send(response, 403, 'Forbidden origin or host');
      return;
    }
    const url = new URL(request.url, origin);
    if (url.origin !== origin) {
      send(response, 403, 'Forbidden request');
      return;
    }
    const sameSite = request.headers['sec-fetch-site'];

    if (url.pathname === statusPath) {
      if (request.method !== 'GET' || !['', '?fresh=1'].includes(url.search)) {
        send(response, 405, 'Unsupported monitoring request');
      } else if (request.headers['x-invpredict-monitor'] !== '1' || (sameSite && sameSite !== 'same-origin')) {
        send(response, 403, 'Forbidden monitoring request');
      } else if (!allowStatus()) {
        send(response, 429, 'Too many monitoring requests');
      } else if (!sameToken(cookieValue(request.headers.cookie), session)) {
        send(response, 401, 'Pair this browser with the local monitoring agent.');
      } else {
        send(response, 200, JSON.stringify(await probe.status(url.search === '?fresh=1')), 'application/json');
      }
      return;
    }

    if (url.pathname === tokenPath && !url.search) {
      response.setHeader('Content-Security-Policy', "default-src 'none'; form-action 'self'; frame-ancestors 'none'");
      // Keep the Origin header on browser form submissions while suppressing cross-origin referrers.
      response.setHeader('Referrer-Policy', 'same-origin');
      if (request.method === 'GET') {
        send(response, 200, pairPage(pairing
          ? 'Open monitor-pairing.txt in the private MCP runtime directory and enter its one-time token.'
          : 'This agent has already been paired. Restart the agent to pair another browser.', Boolean(pairing)), 'text/html; charset=utf-8');
        return;
      }
      const length = Number(request.headers['content-length']);
      if (request.method !== 'POST' || request.headers.origin !== origin ||
          request.headers['content-type'] !== 'application/x-www-form-urlencoded' ||
          !Number.isSafeInteger(length) || length < 1 || length > MAX_BODY) {
        send(response, 403, 'Invalid pairing request');
        return;
      }
      if (!allowPairing()) {
        send(response, 429, 'Too many pairing attempts');
        return;
      }
      let body = '';
      for await (const chunk of request) {
        body += chunk.toString('utf8');
        if (body.length > MAX_BODY) { send(response, 413, 'Pairing request too large'); return; }
      }
      const fields = new URLSearchParams(body);
      if (fields.size !== 1 || !sameToken(fields.get('token'), pairing)) {
        send(response, 401, pairPage('Pairing failed. Use the current token from this agent.', Boolean(pairing)), 'text/html; charset=utf-8');
        return;
      }
      pairing = null;
      await unlink(pairingFile).catch(() => {});
      response.writeHead(303, {
        Location: '/#/mcp-connection',
        'Set-Cookie': cookieName + '=' + session + '; HttpOnly; Secure; SameSite=Strict; Path=' + statusPath,
      });
      response.end();
      return;
    }

    if (request.method === 'GET' || request.method === 'HEAD') {
      await serveAsset(request, response, appDirectory, url.pathname);
    } else {
      send(response, 405, 'Method not allowed');
    }
  }

  const server = createServer({
    maxHeaderSize: 8_192, headersTimeout: 4_000, requestTimeout: 6_000, connectionsCheckingInterval: 1_000,
  }, (request, response) => {
    handle(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else send(response, 503, 'Monitoring unavailable');
    });
  });
  server.maxConnections = 40;
  server.keepAliveTimeout = 2_500;
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(port, host, () => { server.removeListener('error', reject); accept(); });
  });
  try {
    // Replace only the agent-owned pairing entry. Exclusive creation prevents following a link.
    await unlink(pairingFile).catch(error => { if (error.code !== 'ENOENT') throw error; });
    await writeFile(pairingFile, pairing + '\n', { mode: 0o600, flag: 'wx' });
    if (process.platform !== 'win32') await chmod(pairingFile, 0o600);
    probe = createProbe(directory, entry);
    origin = 'http://' + host + ':' + server.address().port;
  } catch (error) {
    server.close();
    throw error;
  }
  return {
    origin,
    ready: probe.connection,
    async close() {
      server.close();
      await Promise.allSettled([probe.close(), unlink(pairingFile)]);
    },
  };
}

async function main() {
  const port = Number(process.env.INVPREDICT_MONITOR_PORT ?? 4317);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('Invalid monitoring port');
  const agent = await startMonitor({ port });
  process.stderr.write('InvPredict monitoring ' + agent.origin + '\nPair at ' + agent.origin + tokenPath + '\n');
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => {
    await agent.close();
    process.exitCode = 0;
  });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main().catch(() => {
    process.stderr.write('InvPredict monitoring could not start. Check the loopback port and runtime directory.\n');
    process.exitCode = 1;
  });
}
