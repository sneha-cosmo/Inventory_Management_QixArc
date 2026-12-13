import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { startMonitor } from '../dist/monitor.mjs';
import { anonymousKey, email, password, startSupabaseFixture, token } from './fixtures.mjs';

const entry = new URL('../dist/server.mjs', import.meta.url);
const uri = 'invpredict://mcp/diagnostics';
const statusRoute = '/__invpredict_mcp/status';
const pairRoute = '/__invpredict_mcp/pair';
const deadline = { timeout: 15_000, cacheMode: 'bypass' };
const writeTools = ['create_sale', 'adjust_stock', 'record_payment', 'create_draft_po', 'receive_purchase_order'];

async function directory(t) {
  const path = await mkdtemp(join(tmpdir(), 'invpredict-mcp-test-'));
  t.after(() => rm(path, { recursive: true, force: true }));
  return path;
}

async function clientFor(t, env, legacy = false) {
  const transport = new StdioClientTransport({ command: process.execPath, args: [fileURLToPath(entry)], env, stderr: 'pipe' });
  let stderr = '';
  transport.stderr.on('data', data => { stderr += data; });
  const client = new Client({ name: 'invpredict-test', version: '1.0.0' });
  t.after(async () => {
    await client.close();
    for (const sensitive of [token, anonymousKey, email, password, 'fixture_private_']) assert.ok(!stderr.includes(sensitive));
  });
  await client.connect(transport, legacy ? { ...deadline, prior: { kind: 'legacy' } } : deadline);
  return client;
}

async function call(client, name, args = {}, error) {
  const response = await client.callTool({ name, arguments: args }, undefined, deadline);
  const data = response.structuredContent;
  assert.equal(Boolean(response.isError), Boolean(error), JSON.stringify(data));
  assert.deepEqual(JSON.parse(response.content[0].text), data);
  for (const sensitive of [token, anonymousKey, email, password, 'fixture_private_']) {
    assert.ok(!JSON.stringify(data).includes(sensitive));
  }
  if (error) assert.equal(data.error.code, error);
  return data;
}

test('modern and legacy SDK stdio, all 13 read tools, input validation and read-only registration', { timeout: 25_000 }, async t => {
  const fixture = await startSupabaseFixture();
  t.after(fixture.close);
  const runtime = await directory(t);
  const env = { ...fixture.credentials, INVPREDICT_MCP_RUNTIME_DIR: runtime };
  const client = await clientFor(t, env);
  const cases = {
    business_snapshot: [{}, data => assert.equal(data.atOrBelowReorder, 1)],
    search_items: [{ field: 'sku', query: 'cot' }, data => assert.equal(data.rows[0].id, 'item-1')],
    get_item_details: [{ itemId: 'item-1' }, data => assert.equal(data.warehouseStock.rows[0].quantity, 3)],
    list_low_stock: [{ limit: 1 }, data => assert.equal(data.rows[0].reorder_level, 7)],
    list_expiring_batches: [{ days: 7 }, data => assert.equal(data.rows[0].daysToExpiry, 3)],
    list_overdue_invoices: [{}, data => assert.equal(data.rows[0].balance, 80)],
    recent_activity: [{}, data => assert.equal(data.rows[0].entity_id, 'po-2')],
    get_stock_discrepancies: [{ itemId: 'item-1' }, data => assert.equal(data.rows[0].status, 'Batch quantity exceeds warehouse stock')],
    get_replenishment_recommendations: [{ itemId: 'item-1' }, data => assert.equal(data.suggestedQuantity, 29)],
    trace_batch: [{ batchId: 'batch-1' }, data => assert.deepEqual(data.evidence.map(value => value.classification), ['Direct', 'Unresolved'])],
    get_customer_insights: [{ customerId: 'customer-1' }, data => assert.equal(data.purchaseCount, 1)],
    get_supplier_performance: [{ supplierId: 'supplier-1' }, data => assert.equal(data.metrics.delivery.samples, 1)],
    get_three_way_match_exceptions: [{ purchaseOrderId: 'po-2' }, data => assert.equal(data.purchaseOrderId, 'po-2')],
  };
  await client.ping(deadline);
  const catalogue = (await client.listTools(undefined, deadline)).tools;
  assert.deepEqual(catalogue.map(tool => tool.name).sort(), Object.keys(cases).sort());
  assert.ok(catalogue.every(tool => tool.annotations.readOnlyHint && tool.outputSchema));
  for (const [name, [input, verify]] of Object.entries(cases)) verify(await call(client, name, input));
  for (const name of writeTools) await assert.rejects(client.callTool({ name, arguments: {} }));
  assert.equal((await client.callTool({ name: 'search_items', arguments: { field: 'name', query: 'x', limit: 51 } })).isError, true);
  assert.equal((await client.callTool({ name: 'list_low_stock', arguments: { path: '/private' } })).isError, true);
  assert.equal((await call(client, 'get_item_details', { itemId: 'missing' })).found, false);
  const diagnostics = await client.readResource({ uri }, deadline);
  assert.equal(JSON.parse(diagnostics.contents[0].text).supabase, 'connected');
  assert.ok(fixture.hits.filter(hit => hit.path.startsWith('/rest/')).every(hit => ['GET', 'HEAD'].includes(hit.method)));
  const recorded = await readFile(join(runtime, 'activity.ndjson'), 'utf8');
  assert.match(recorded, /"outcome":"success"/);
  assert.doesNotMatch(recorded, /fixture_private_|customer-1|item-1|Cotton/);

  const legacy = await clientFor(t, env, true);
  await legacy.ping(deadline);
  assert.equal((await legacy.listTools(undefined, deadline)).tools.length, catalogue.length);
});

test('auth failures, role changes, missing staff, unavailable database and privileged key rejection fail closed', { timeout: 25_000 }, async t => {
  const fixture = await startSupabaseFixture();
  t.after(fixture.close);
  const env = { ...fixture.credentials, INVPREDICT_MCP_RUNTIME_DIR: await directory(t) };
  const client = await clientFor(t, env);

  fixture.state.role = 'viewer';
  fixture.state.permissions = { viewFinancials: false };
  await call(client, 'list_overdue_invoices', {}, 'ACCESS_DENIED');
  await call(client, 'recent_activity', {}, 'ACCESS_DENIED');
  assert.ok(!fixture.hits.some(hit => hit.path.includes('invoices') || hit.path.endsWith('audit_logs')));
  await call(client, 'list_low_stock');
  fixture.state.staff = false;
  await call(client, 'list_low_stock', {}, 'ACCESS_DENIED');
  fixture.state.staff = true;
  fixture.state.available = false;
  await call(client, 'list_low_stock', {}, 'DB_UNAVAILABLE');
  fixture.state.available = true;
  fixture.state.signIn = false;
  const rejectsAuth = await clientFor(t, env);
  await call(rejectsAuth, 'list_low_stock', {}, 'AUTH_FAILED');

  const hits = fixture.hits.length;
  for (const override of [
    { INVPREDICT_SUPABASE_KEY: 'sb_secret_fixture' },
    { INVPREDICT_MCP_MODE: 'write' },
    { INVPREDICT_SUPABASE_KEY: 'e30.' + Buffer.from('{"role":"service_role"}').toString('base64url') + '.signature' },
  ]) {
    const misconfigured = await clientFor(t, { ...env, ...override });
    await call(misconfigured, 'list_low_stock', {}, 'CONFIG_INVALID');
  }
  assert.equal(fixture.hits.length, hits);
});

test('all recognized staff roles are checked against the Admin-only audit gate', { timeout: 15_000 }, async t => {
  const fixture = await startSupabaseFixture();
  t.after(fixture.close);
  const env = { ...fixture.credentials, INVPREDICT_MCP_RUNTIME_DIR: await directory(t) };
  const client = await clientFor(t, env);
  await call(client, 'recent_activity');
  const firstAuditReads = fixture.hits.filter(hit => hit.path.endsWith('/audit_logs')).length;
  assert.equal(firstAuditReads, 1);
  for (const role of ['billing_clerk', 'inventory_manager', 'production_supervisor', 'viewer']) {
    fixture.state.role = role;
    fixture.state.permissions = { manageAuditLogs: true, deleteAuditLogs: true };
    await call(client, 'recent_activity', {}, 'ACCESS_DENIED');
    await call(client, 'list_low_stock');
  }
  fixture.state.staff = false;
  await call(client, 'recent_activity', {}, 'ACCESS_DENIED');
  assert.equal(fixture.hits.filter(hit => hit.path.endsWith('/audit_logs')).length, firstAuditReads);
});

test('configuration absence and a timed-out Supabase request keep diagnostics explicit', { timeout: 20_000 }, async t => {
  const runtime = await directory(t);
  const unconfigured = await clientFor(t, {
    INVPREDICT_MCP_RUNTIME_DIR: runtime, INVPREDICT_SUPABASE_URL: '', INVPREDICT_SUPABASE_KEY: '',
    INVPREDICT_STAFF_EMAIL: '', INVPREDICT_STAFF_PASSWORD: '',
  });
  await call(unconfigured, 'list_low_stock', {}, 'NOT_CONFIGURED');
  const resource = await unconfigured.readResource({ uri }, deadline);
  assert.equal(JSON.parse(resource.contents[0].text).supabase, 'not-configured');

  const fixture = await startSupabaseFixture();
  t.after(fixture.close);
  const client = await clientFor(t, { ...fixture.credentials, INVPREDICT_MCP_RUNTIME_DIR: runtime });
  fixture.state.stall = true;
  await call(client, 'list_low_stock', {}, 'DB_UNAVAILABLE');
});

async function pair(agent, runtime) {
  const oneTime = (await readFile(join(runtime, 'monitor-pairing.txt'), 'utf8')).trim();
  assert.match(oneTime, /^[a-f0-9]{64}$/);
  const request = payload => fetch(agent.origin + pairRoute, {
    method: 'POST', headers: { Origin: agent.origin, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ token: payload }), redirect: 'manual',
  });
  assert.equal((await request('x'.repeat(64))).status, 401);
  const response = await request(oneTime);
  assert.equal(response.status, 303);
  const setCookie = response.headers.get('set-cookie');
  assert.match(setCookie, /HttpOnly; Secure; SameSite=Strict/);
  assert.ok(!setCookie.includes(oneTime));
  await assert.rejects(readFile(join(runtime, 'monitor-pairing.txt')));
  assert.equal((await request(oneTime)).status, 401);
  return setCookie.split(';')[0];
}

function statusRequest(agent, cookie, options = {}) {
  return fetch(agent.origin + statusRoute + '?fresh=1', {
    ...options,
    headers: { 'X-InvPredict-Monitor': '1', ...(cookie ? { Cookie: cookie } : {}), ...options.headers },
  });
}

test('agent pairs once, verifies live stdio, reports a database failure and notices its server and agent stopping',
  { timeout: 40_000 }, async t => {
    const fixture = await startSupabaseFixture();
    t.after(fixture.close);
    const runtime = await directory(t);
    Object.assign(process.env, fixture.credentials, { INVPREDICT_MCP_RUNTIME_DIR: runtime });
    const pidFile = join(runtime, 'test-pid');
    const wrapper = join(runtime, 'wrapper.mjs');
    await writeFile(wrapper, "import { writeFileSync } from 'node:fs';\nwriteFileSync(" +
      JSON.stringify(pidFile) + ", String(process.pid));\nawait import(" + JSON.stringify(entry.href) + ");\n");
    await writeFile(join(runtime, 'index.html'), '<!doctype html><title>InvPredict fixture</title>');
    const agent = await startMonitor({ port: 0, directory: runtime, appDirectory: runtime, entry: pathToFileURL(wrapper) });
    t.after(agent.close);
    assert.match(await (await fetch(agent.origin + '/self-test')).text(), /InvPredict fixture/);
    assert.equal((await fetch(agent.origin + '/monitor-pairing.txt')).status, 404);
    assert.equal((await statusRequest(agent)).status, 401);
    assert.equal((await statusRequest(agent, 'invpredict_mcp_monitor=' + '0'.repeat(64))).status, 401);
    const cookie = await pair(agent, runtime);
    assert.equal((await statusRequest(agent, cookie, { headers: { Origin: 'https://unauthorized.example' } })).status, 403);
    assert.equal((await fetch(agent.origin + statusRoute, { headers: { Cookie: cookie } })).status, 403);
    assert.equal((await statusRequest(agent, cookie, { method: 'POST' })).status, 405);
    await agent.ready;
    const firstResponse = await statusRequest(agent, cookie);
    const first = await firstResponse.json();
    assert.equal(firstResponse.status, 200);
    assert.equal(first.process, 'connected');
    assert.equal(first.protocol, 'connected');
    assert.equal(first.supabase, 'connected');
    assert.equal(first.registeredCount, 13);
    assert.equal(first.claudeDesktop, 'unknown');
    assert.equal(first.readOnly, true);
    assert.equal(first.writeEnabled, false);
    assert.equal(first.tools.filter(tool => tool.availability === 'disabled').length, 5);
    assert.ok(first.lastSuccess && first.uptimeSeconds >= 0);

    const separateClient = await clientFor(t, { ...fixture.credentials, INVPREDICT_MCP_RUNTIME_DIR: runtime });
    await call(separateClient, 'list_low_stock');
    fixture.state.available = false;
    const failed = await (await statusRequest(agent, cookie)).json();
    assert.equal(failed.protocol, 'connected');
    assert.equal(failed.supabase, 'error');
    assert.equal(failed.lastError.code, 'DB_UNAVAILABLE');
    assert.equal(failed.lastSuccess, first.lastSuccess);
    assert.ok(failed.checkedAt >= first.checkedAt);
    assert.ok(failed.activity.some(event => event.tool === 'list_low_stock' && event.outcome === 'success'));
    for (const sensitive of [anonymousKey, email, password, token, cookie, 'fixture_private_']) {
      assert.ok(!JSON.stringify(failed).includes(sensitive));
    }

    process.kill(Number(await readFile(pidFile, 'utf8')));
    let stopped;
    for (let attempt = 0; attempt < 15; attempt++) {
      stopped = await (await statusRequest(agent, cookie)).json();
      if (stopped.process === 'disconnected') break;
      await delay(100);
    }
    assert.equal(stopped.process, 'disconnected');
    assert.equal(stopped.protocol, 'disconnected');
    assert.equal(stopped.supabase, 'unknown');
    assert.equal(stopped.registeredCount, null);
    await agent.close();
    await assert.rejects(statusRequest(agent, cookie));
  });

test('running child with the wrong MCP identity reports a protocol error', { timeout: 12_000 }, async t => {
  const runtime = await directory(t);
  const broken = join(runtime, 'wrong-identity.mjs');
  const sdkBase = new URL('../node_modules/@modelcontextprotocol/server/dist/', import.meta.url);
  await writeFile(broken, 'import { McpServer } from ' + JSON.stringify(new URL('index.mjs', sdkBase).href) +
    ';\nimport { serveStdio } from ' + JSON.stringify(new URL('stdio.mjs', sdkBase).href) +
    ";\nserveStdio(() => new McpServer({ name: 'other-mcp', version: '1.0' }));\n");
  const agent = await startMonitor({ port: 0, directory: runtime, entry: pathToFileURL(broken) });
  t.after(agent.close);
  const cookie = await pair(agent, runtime);
  await agent.ready;
  const status = await (await statusRequest(agent, cookie)).json();
  assert.equal(status.process, 'connected');
  assert.equal(status.protocol, 'error');
  assert.equal(status.lastError.code, 'MCP_PROTOCOL');
  assert.equal(status.registeredCount, null);
});

test('a protocol timeout reports its cause after the SDK reaps the unresponsive child', { timeout: 25_000 }, async t => {
  const runtime = await directory(t);
  const broken = join(runtime, 'broken.mjs');
  await writeFile(broken, "process.stdin.resume();\nsetInterval(() => {}, 1000);\n");
  const agent = await startMonitor({ port: 0, directory: runtime, entry: pathToFileURL(broken) });
  t.after(agent.close);
  const cookie = await pair(agent, runtime);
  await agent.ready;
  const status = await (await statusRequest(agent, cookie)).json();
  assert.equal(status.process, 'disconnected');
  assert.equal(status.protocol, 'error');
  assert.equal(status.lastError.code, 'MCP_PROTOCOL');
  assert.equal(status.registeredCount, null);
});
