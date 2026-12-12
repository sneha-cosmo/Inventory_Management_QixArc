import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { createServer } from 'vite';

const chromePath = process.env.INVPREDICT_CHROME_PATH ??
  (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe' :
    process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : '/usr/bin/google-chrome');

if (!existsSync(chromePath)) throw new Error('Set INVPREDICT_CHROME_PATH to a Chrome or Chromium executable.');

async function waitFor(read) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const value = await read().catch(() => undefined);
    if (value) return value;
    await delay(100);
  }
  throw new Error('Chrome smoke test readiness timed out.');
}

const temp = await realpath(tmpdir());
const profile = await mkdtemp(join(temp, 'invpredict-approval-smoke-'));
const server = await createServer({
  configFile: false,
  logLevel: 'silent',
  server: { host: '127.0.0.1', port: 0 },
  plugins: [{
    name: 'approval-test-page',
    configureServer(vite) {
      vite.middlewares.use('/__approval_smoke', (_req, res) => {
        res.setHeader('Content-Type', 'text/html');
        res.end('<!doctype html><title>IndexedDB Approval Smoke Test</title>');
      });
    }
  }]
});
let chrome;
let socket;
try {
  await server.listen();
  const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
  chrome = spawn(chromePath, [
    '--headless=new', '--disable-background-networking', '--no-first-run', '--remote-debugging-port=0',
    '--user-data-dir=' + profile, origin + '/__approval_smoke'
  ], { windowsHide: true, stdio: 'ignore' });
  const debugPort = await waitFor(async () => (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).trim().split(/\s+/)[0]);
  const page = await waitFor(async () => {
    const targets = await (await fetch('http://127.0.0.1:' + debugPort + '/json/list')).json();
    return targets.find(target => target.type === 'page' && target.url.startsWith(origin));
  });
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    socket.addEventListener('open', resolve, { once: true });
    socket.addEventListener('error', reject, { once: true });
  });
  let sequence = 0;
  const evaluate = expression => new Promise((resolve, reject) => {
    const id = ++sequence;
    const onMessage = ({ data }) => {
      const message = JSON.parse(data);
      if (message.id !== id) return;
      clearTimeout(timer);
      socket.removeEventListener('message', onMessage);
      const error = message.error ?? message.result?.exceptionDetails;
      if (error) reject(new Error(error.exception?.description ?? error.message ?? error.text));
      else resolve(message.result.result.value);
    };
    const timer = setTimeout(() => {
      socket.removeEventListener('message', onMessage);
      reject(new Error('IndexedDB approval smoke command timed out.'));
    }, 30000);
    socket.addEventListener('message', onMessage);
    socket.send(JSON.stringify({ id, method: 'Runtime.evaluate',
      params: { expression, awaitPromise: true, returnByValue: true } }));
  });
  await waitFor(async () => (await evaluate('location.origin')) === origin);
  const answer = await evaluate("import('/tests/approvalIndexedDb.browser.ts').then(module => module.runNativeIndexedDbApprovalSmoke())");
  console.log(JSON.stringify(answer));
} finally {
  socket?.close();
  chrome?.kill();
  await server.close();
  await delay(500);
  const resolved = await realpath(profile);
  if (dirname(resolved) === temp && basename(resolved).startsWith('invpredict-approval-smoke-')) {
    await rm(resolved, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
  }
}
