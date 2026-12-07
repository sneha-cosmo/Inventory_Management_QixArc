import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rmdir, symlink, truncate, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';

const dist = fileURLToPath(new URL('../dist/', import.meta.url));
const entry = join(dist, 'invpredict-mcp.mjs');
const msPerDay = 86_400_000;
const today = new Date();
const date = offset => new Date(today.getTime() + offset * msPerDay).toISOString().slice(0, 10);
const expectedTools = [
  'get_inventory_valuation', 'get_product_stock', 'list_expiring_batches',
  'list_low_stock', 'list_overdue_invoices',
];

function fixture() {
  const product = {
    id: 'i1', sku: 'COT-001', name: 'Cotton', unit: 'kg', barcode: '0123000045678',
    categoryId: 'category1', currentStock: 5, minStock: 2, dailyConsumption: 1, leadTime: 2, safetyStock: 2,
    description: 'DO_NOT_EXPOSE_PRIVATE_DESCRIPTION',
  };
  const batch = {
    id: 'b-old', itemId: 'i1', batchNumber: 'EXPIRED', warehouseId: 'w1',
    quantity: 2, expiryDate: date(-5),
  };
  const invoice = {
    id: 'inv1', orderId: 'order1', orderType: 'sales', date: date(-15), dueDate: date(-5),
    totalAmount: 100, paidAmount: 0, status: 'unpaid',
  };
  return {
    format: 'invpredict-backup', schemaVersion: 1, appVersion: '1.0.0', createdAt: today.toISOString(), revision: 17,
    localStorage: { inventory_billing_tables: 'DO_NOT_EXPOSE_PRIVATE_TABLES' },
    data: {
      inventory: [product,
        { ...product, id: 'i2', sku: 'DENIM', name: 'Denim', barcode: undefined, currentStock: 10 },
        { ...product, id: 'invalid', name: undefined },
      ],
      warehouses: [{ id: 'w1', name: 'Main warehouse' }],
      stockLevels: [{ itemId: 'i1', warehouseId: 'w1', quantity: 6 }, { itemId: 'i2', warehouseId: 'w1', quantity: 10 }],
      adaptiveSettings: { i1: 1.5 },
      notificationSettings: { businessTimezone: 'UTC', nearExpiryDays: 12 },
      batches: [
        batch,
        { ...batch, id: 'b-1', batchNumber: 'SOON', expiryDate: date(4) },
        { ...batch, id: 'b-0', batchNumber: 'TODAY', expiryDate: date(0), quantity: 1 },
        { ...batch, id: 'b-2', batchNumber: 'UNKNOWN', expiryDate: undefined, quantity: 1 },
        { ...batch, id: 'b-3', batchNumber: 'BAD_DATE', expiryDate: '2025-02-31', quantity: 1 },
        { ...batch, id: 'b-4', batchNumber: 'RECALLED', expiryDate: date(3), recalled: true, quantity: 3 },
        { ...batch, id: 'b-5', batchNumber: 'LATER', expiryDate: date(20), quantity: 1 },
      ],
      invoices: [
        invoice,
        { ...invoice, id: 'paid', paidAmount: 100, status: 'paid' },
        { ...invoice, id: 'not-due', dueDate: date(5) },
        { ...invoice, id: 'draft', status: 'draft' },
        { ...invoice, id: 'void', status: 'void' },
        { ...invoice, id: 'purchase', orderType: 'purchase' },
        { ...invoice, id: 'invalid-due-date', dueDate: '2025-02-31' },
        { ...invoice, id: 'bad-payment' },
        { ...invoice, id: 'unknown-customer', orderId: 'missing-order' },
      ],
      payments: [
        { id: 'p1', invoiceId: 'inv1', method: 'cash', date: date(-3), amount: 35 },
        { id: 'p2', invoiceId: 'bad-payment', date: date(-2), amount: 5 },
      ],
      customers: [{ id: 'c1', name: 'Customer A', email: 'DO_NOT_EXPOSE_EMAIL', gstin: 'DO_NOT_EXPOSE_TAX_ID' }],
      salesOrders: [{ id: 'order1', customerId: 'c1', totalAmount: 100 }],
      purchaseOrders: [
        { id: 'r1', status: 'received', totalAmount: 20, items: [{ itemId: 'i1', receivedQuantity: 2, rate: 10 }] },
        { id: 'r2', status: 'partially_received', totalAmount: 200, items: [{ itemId: 'i1', receivedQuantity: 6, rate: 20 }] },
        { id: 'r3', status: 'pending', totalAmount: 100, items: [{ itemId: 'i2', receivedQuantity: 10, rate: 10 }] },
        { id: 'legacy', status: 'received', totalAmount: 100, items: [{ itemId: 'i2', quantity: 10, rate: 10 }] },
      ],
      orders: [], categories: [], suppliers: [], adjustments: [], staff: [{ id: 'PRIVATE_STAFF' }],
      auditLogs: [], ewayBills: [], transfers: [], syncStatuses: [],
      taxSettings: {}, ewbSettings: {}, userNotificationStates: {},
    },
  };
}

async function makeFolder(t) {
  const folder = await mkdtemp(join(dist, 'test-'));
  const files = [];
  t.after(async () => {
    for (const file of files) await unlink(file);
    await rmdir(folder);
  });
  return { folder, files };
}

async function writeFixture(t, content) {
  const { folder, files } = await makeFolder(t);
  const path = join(folder, 'backup with spaces.json');
  await writeFile(path, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content));
  files.push(path);
  return path;
}

async function withServer(t, path, check, options = []) {
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [entry, '--backup', path, ...options],
    stderr: 'pipe',
  });
  let stderr = '';
  transport.stderr.on('data', chunk => { stderr += chunk.toString(); });
  const client = new Client({ name: 'invpredict-stdio-regression', version: '1.0.0' });
  const protocolErrors = [];
  client.onerror = error => protocolErrors.push(error.message);
  try {
    await client.connect(transport);
    await check(client);
    assert.deepEqual(protocolErrors, []);
    assert.equal(stderr, '');
  } finally {
    await client.close();
  }
}

async function call(client, name, args = {}) {
  const result = await client.callTool({ name, arguments: args });
  assert.equal(result.isError ?? false, false, JSON.stringify(result));
  assert.ok(result.structuredContent);
  assert.deepEqual(JSON.parse(result.content[0].text), result.structuredContent);
  assert.equal(result.structuredContent.source.revision, 17);
  assert.equal(result.structuredContent.source.schemaVersion, 1);
  assert.equal(result.structuredContent.source.timezone, 'UTC');
  assert.ok(Number.isFinite(Date.parse(result.structuredContent.source.evaluatedAt)));
  return result.structuredContent;
}

test('all five tools return bounded projections from a backup over actual SDK stdio', { timeout: 15_000 }, async t => {
  const backup = fixture();
  const path = await writeFixture(t, backup);
  const original = await readFile(path);
  await withServer(t, path, async client => {
    const { tools } = await client.listTools();
    assert.deepEqual(tools.map(tool => tool.name).sort(), expectedTools);
    for (const tool of tools) {
      assert.equal(tool.annotations.readOnlyHint, true);
      assert.equal(tool.annotations.destructiveHint, false);
      assert.equal(tool.annotations.openWorldHint, false);
      assert.ok(tool.outputSchema);
    }

    const low = await call(client, 'list_low_stock', { limit: 1 });
    assert.equal(low.source.freshness, 'fresh');
    assert.equal(low.source.createdAt, backup.createdAt);
    assert.equal(low.source.staleAfterHours, 24);
    assert.equal(low.total, 1);
    assert.equal(low.rows[0].recordedOnHand, 5);
    assert.equal(low.rows[0].recordedWarehouseTotal, 6);
    assert.equal(low.rows[0].warehouseMismatch, true);
    assert.equal(low.rows[0].reorderLevel, 5);
    assert.equal(low.rows[0].reorderQuantity, 0);
    assert.match(low.warnings.join(' '), /invalid or unlinked product records/);

    const overdue = await call(client, 'list_overdue_invoices');
    assert.deepEqual(overdue.rows.map(row => [row.invoiceId, row.customerName, row.balance]), [
      ['inv1', 'Customer A', 65], ['unknown-customer', null, 100],
    ]);
    assert.match(overdue.warnings.join(' '), /invalid linked payments/);
    assert.doesNotMatch(JSON.stringify(overdue), /DO_NOT_EXPOSE|PRIVATE_STAFF/);
    const overdueCustomer = await call(client, 'list_overdue_invoices', { customerId: 'c1' });
    assert.equal(overdueCustomer.total, 1);

    const expiring = await call(client, 'list_expiring_batches');
    assert.equal(expiring.days, 12);
    assert.deepEqual(expiring.rows.map(row => [row.batchNumber, row.status, row.daysToExpiry]), [
      ['EXPIRED', 'Expired', -5], ['TODAY', 'Expired', 0], ['SOON', 'Critical', 4],
      ['UNKNOWN', 'Unknown', null], ['BAD_DATE', 'Unknown', null],
    ]);
    assert.match(expiring.warnings.join(' '), /missing or invalid expiry/);
    const expiringFiltered = await call(client, 'list_expiring_batches', {
      days: 3, includeExpired: false, includeRecalled: true, warehouseId: 'w1',
    });
    assert.deepEqual(expiringFiltered.rows.map(row => row.batchNumber), ['TODAY', 'RECALLED', 'UNKNOWN', 'BAD_DATE']);

    const value = await call(client, 'get_inventory_valuation', { offset: 0, limit: 1 });
    assert.equal(value.method, 'weighted_average_recorded_receipts');
    assert.equal(value.currency, 'INR');
    assert.equal(value.estimatedKnownCostSubtotal, 87.5);
    assert.equal(value.pricedProducts, 1);
    assert.equal(value.unpricedProducts, 1);
    assert.equal(value.total, 2);
    assert.equal(value.nextOffset, 1);
    assert.equal(value.rows[0].recordedReceiptQuantity, 8);
    assert.equal(value.rows[0].estimatedUnitCost, 17.5);
    const remaining = await call(client, 'get_inventory_valuation', { offset: 1, limit: 1 });
    assert.equal(remaining.rows[0].estimatedValue, null);
    assert.equal(remaining.nextOffset, null);
    assert.equal(remaining.estimatedKnownCostSubtotal, 87.5);

    for (const lookup of [{ sku: 'cot-001' }, { barcode: '0123000045678' }, { itemId: 'i1' }]) {
      const stock = await call(client, 'get_product_stock', lookup);
      assert.equal(stock.total, 1);
      assert.deepEqual(stock.rows[0].warehouses, [{ warehouseId: 'w1', name: 'Main warehouse', quantity: 6 }]);
      assert.equal(stock.rows[0].batchCount, 7);
      assert.equal(stock.rows[0].recordedBatchTotal, 11);
      assert.equal(stock.rows[0].batchCoverageMismatch, true);
      assert.ok(stock.rows[0].batches.some(row => row.batchNumber === 'UNKNOWN' && row.expiryDate === null));
      assert.doesNotMatch(JSON.stringify(stock), /DO_NOT_EXPOSE/);
    }
    assert.equal((await call(client, 'get_product_stock', { sku: 'absent' })).total, 0);
  });
  assert.deepEqual(await readFile(path), original);
});

test('invalid tool parameters, arbitrary file paths, and write requests are rejected', { timeout: 15_000 }, async t => {
  const path = await writeFixture(t, fixture());
  const original = await readFile(path);
  await withServer(t, path, async client => {
    for (const name of expectedTools) {
      const result = await client.callTool({ name, arguments: { path: 'C:/temp/another-file.json', itemId: 'i1' } });
      assert.equal(result.isError, true, name);
      assert.equal(result.structuredContent, undefined, name);
    }
    for (const name of ['create_item', 'update_stock', 'delete_invoice', 'read_file']) {
      await assert.rejects(client.callTool({ name, arguments: {} }));
    }
    for (const args of [{}, { itemId: 'i1', barcode: '0123000045678' }, { sku: 'a'.repeat(161) }]) {
      const result = await client.callTool({ name: 'get_product_stock', arguments: args });
      assert.equal(result.isError, true);
    }
    const invalidWindow = await client.callTool({ name: 'list_expiring_batches', arguments: { days: 366, limit: 51 } });
    assert.equal(invalidWindow.isError, true);
    const invalidPage = await client.callTool({ name: 'list_low_stock', arguments: { offset: -1 } });
    assert.equal(invalidPage.isError, true);
  });
  assert.deepEqual(await readFile(path), original);
});

test('old, future and invalid creation timestamps return explicit per-tool freshness', { timeout: 15_000 }, async t => {
  const samples = [
    [new Date(today.getTime() - 2 * msPerDay).toISOString(), 'stale', /outdated/],
    [new Date(today.getTime() + msPerDay).toISOString(), 'unknown', /future/],
    ['untrusted timestamp', 'unknown', /invalid/],
  ];
  for (const [createdAt, expected, warning] of samples) {
    const backup = { ...fixture(), createdAt };
    const path = await writeFixture(t, backup);
    await withServer(t, path, async client => {
      for (const name of expectedTools) {
        const result = await call(client, name, name === 'get_product_stock' ? { itemId: 'i1' } : {});
        assert.equal(result.source.freshness, expected);
        assert.match(result.source.warnings.join(' '), warning);
        assert.equal(result.source.staleAfterHours, 12);
      }
    }, ['--stale-after-hours', '12']);
  }
});

function startInvalid(path, options = []) {
  return spawnSync(process.execPath, [entry, '--backup', path, ...options], { encoding: 'utf8', timeout: 5_000 });
}

function expectStartupError(result, pattern) {
  assert.equal(result.status, 1, result.error?.message || result.stderr);
  assert.equal(result.stdout, '');
  assert.match(result.stderr, pattern);
  assert.doesNotMatch(result.stderr, /DO_NOT_EXPOSE|backup with spaces/);
}

test('invalid files fail startup without input bytes, file paths, or stack traces in output', { timeout: 15_000 }, async t => {
  const backups = [
    ['{ "secret": "DO_NOT_EXPOSE"', /malformed/i],
    [{ ...fixture(), schemaVersion: 2 }, /unsupported schema/i],
    [{ ...fixture(), revision: Number.MAX_SAFE_INTEGER + 1 }, /malformed/i],
    [{ ...fixture(), data: { inventory: [] } }, /malformed/i],
    ['{"__proto__":{"secret":"DO_NOT_EXPOSE"}}', /malformed/i],
    ['{"nested":' + '['.repeat(65) + '0' + ']'.repeat(65) + '}', /malformed/i],
    [Buffer.from([0xff, 0xff]), /malformed/i],
  ];
  for (const [content, pattern] of backups) {
    expectStartupError(startInvalid(await writeFixture(t, content)), pattern);
  }
  const { folder, files } = await makeFolder(t);
  expectStartupError(startInvalid(folder), /regular/i);
  expectStartupError(startInvalid('relative-backup.json'), /absolute path/i);
  expectStartupError(startInvalid('//host.invalid/share/backup.json'), /absolute path/i);
  expectStartupError(startInvalid(join(folder, 'DO_NOT_EXPOSE-missing.json')), /could not be read/i);
  const oversize = join(folder, 'oversize.json');
  await writeFile(oversize, '');
  files.push(oversize);
  await truncate(oversize, 25 * 1024 * 1024 + 1);
  expectStartupError(startInvalid(oversize), /size limit/i);
  const fixturePath = await writeFixture(t, fixture());
  expectStartupError(startInvalid(fixturePath, ['--stale-after-hours', '0']), /Usage/);
  expectStartupError(startInvalid(fixturePath, ['--write']), /Usage/);
});

test('a file symlink is rejected on platforms where the test can create one', { timeout: 10_000 }, async t => {
  const fixturePath = await writeFixture(t, fixture());
  const { folder, files } = await makeFolder(t);
  const link = join(folder, 'redirect.json');
  try {
    await symlink(fixturePath, link, 'file');
  } catch (error) {
    if (process.platform === 'win32' && ['EPERM', 'EACCES'].includes(error.code)) {
      t.skip('Creating symbolic links requires additional Windows privileges');
      return;
    }
    throw error;
  }
  files.push(link);
  expectStartupError(startInvalid(link), /regular/i);
});
