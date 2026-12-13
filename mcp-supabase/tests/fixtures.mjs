import assert from 'node:assert/strict';
import { createServer } from 'node:http';

export const anonymousKey = 'sb_publishable_fixture_NOT_A_REAL_CREDENTIAL';
export const email = 'staff-fixture@example.test';
export const password = 'fixture_password_NOT_A_REAL_CREDENTIAL';
const userId = 'c8760450-3981-4db6-a51a-b8f830cb6bb3';
const epoch = Math.floor(Date.now() / 1_000);
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
export const token = encode({ alg: 'HS256', typ: 'JWT' }) + '.' +
  encode({ sub: userId, role: 'authenticated', exp: epoch + 3_600 }) + '.fixture-signature';
const businessDay = offset => new Date(Date.now() + 19_800_000 + offset * 86_400_000).toISOString().slice(0, 10);

const item = {
  id: 'item-1', name: 'Cotton', sku: 'COT-1', barcode: '1234', category_id: 'fabric', unit: 'kg',
  total_stock: 3, needs_reorder: true, reorder_level: 7, min_stock: 1, daily_consumption: 2, lead_time: 3,
  safety_stock: 1, uqc: 'KGS', description: 'fixture_private_item_text',
};
const warehouse = { id: 'wh-1', name: 'Main' };
const open = { id: 'po-1', supplier_id: 'supplier-1', date: businessDay(-4), expected_date: businessDay(5), status: 'pending' };
const received = { id: 'po-2', supplier_id: 'supplier-1', date: businessDay(-20), expected_date: businessDay(-10),
  status: 'received', received_date: businessDay(-11), destination_warehouse_id: 'wh-1' };
const invoice = {
  id: 'inv-1', order_id: 'so-1', order_type: 'sales', date: businessDay(-25), due_date: businessDay(-5),
  total_amount: 100, paid_amount: 20, status: 'partial', computed_status: 'overdue', balance: 80, days_overdue: 5,
};

const fixtures = {
  v_item_stock: [item],
  items: [item],
  warehouses: [warehouse],
  stock_levels: [{ item_id: 'item-1', warehouse_id: 'wh-1', quantity: 3, warehouses: { name: warehouse.name } }],
  batches: [{
    id: 'batch-1', batch_number: 'LOT-01', item_id: 'item-1', warehouse_id: 'wh-1',
    quantity: 4, recalled: false, manufacture_date: businessDay(-90), expiry_date: businessDay(3),
    items: { id: item.id, sku: item.sku }, warehouses: warehouse,
  }],
  v_invoices_computed: [invoice],
  invoices: [
    invoice,
    { id: 'bill-1', order_id: 'po-2', order_type: 'purchase', date: businessDay(-10), due_date: businessDay(8),
      status: 'unpaid', total_amount: 7, paid_amount: 0, cgst: 0, sgst: 0, igst: 0, taxable_amount: 7,
      lines: [{ itemId: 'item-1', itemName: 'Cotton', quantity: 1, rate: 7, amount: 7, uqc: 'KGS' }] },
  ],
  customers: [{ id: 'customer-1', name: 'Fixture Customer', email: 'fixture_private_customer_email' }],
  sales_orders: [{ id: 'so-1', customer_id: 'customer-1', date: businessDay(-26), delivered_at: businessDay(-25),
    status: 'delivered', total_amount: 100 }],
  payments: [{ id: 'payment-1', invoice_id: 'inv-1', amount: 20, date: businessDay(-10), reference: 'fixture_private_ref' }],
  suppliers: [{ id: 'supplier-1', name: 'Supplier', email: 'fixture_private_supplier_email' }],
  purchase_orders: [open, received],
  purchase_order_items: [
    { id: 1, purchase_order_id: open.id, item_id: item.id, quantity: 3, rate: 7, received_quantity: 0, purchase_orders: open },
    { id: 2, purchase_order_id: received.id, item_id: item.id, quantity: 2, rate: 7, received_quantity: 2, purchase_orders: received },
  ],
  audit_logs: [{ id: 'audit-1', timestamp: new Date().toISOString(), action: 'Goods Receipt', entity_type: 'PurchaseOrder',
    entity_id: 'po-2', operator_name: 'fixture_private_operator', details: 'fixture_private_note' }],
};

function select(data, url) {
  const predicates = [...url.searchParams].filter(([key]) => !['select', 'limit', 'offset', 'order'].includes(key));
  return data.filter(row => predicates.every(([field, raw]) => {
    const dot = raw.indexOf('.');
    const operation = raw.slice(0, dot);
    const operand = raw.slice(dot + 1);
    const value = field.split('.').reduce((result, key) => result?.[key], row);
    if (operation === 'eq') return String(value) === operand;
    if (operation === 'in') return operand.slice(1, -1).split(',').includes(String(value));
    if (operation === 'ilike') return String(value).toLowerCase().includes(operand.replaceAll('%', '').toLowerCase());
    if (operation === 'gt') return value > Number(operand);
    if (operation === 'gte') return value >= operand;
    if (operation === 'lte') return value <= operand;
    throw new Error('Unexpected fixture filter ' + operation);
  }));
}

function project(row, raw) {
  const fields = raw.split(/,(?![^()]*\))/);
  assert.ok(fields.every(field => field !== '*'), 'queries must use explicit columns');
  return Object.fromEntries(fields.map(expression => {
    const key = expression.split(/[!(]/)[0];
    return [key, row[key]];
  }));
}

export async function startSupabaseFixture() {
  const hits = [];
  const state = { role: 'admin', permissions: {}, available: true, staff: true, signIn: true, stall: false };
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    hits.push({ path: url.pathname, method: request.method, query: url.searchParams });
    response.setHeader('Content-Type', 'application/json');
    const json = (status, body) => { response.statusCode = status; response.end(JSON.stringify(body)); };

    try {
      assert.equal(request.headers.apikey, anonymousKey);
      if (state.stall) return;
      if (!state.available) { json(500, { message: 'fixture_private_network_error' }); return; }
      if (url.pathname === '/auth/v1/token') {
        assert.equal(request.method, 'POST');
        let body = '';
        for await (const chunk of request) body += chunk;
        assert.equal(JSON.parse(body).email, email);
        if (!state.signIn || JSON.parse(body).password !== password) {
          json(400, { code: 'invalid_credentials', msg: 'fixture_private_auth_detail' });
          return;
        }
        json(200, { access_token: token, refresh_token: 'fixture_private_refresh', token_type: 'bearer',
          expires_in: 3_600, user: { id: userId, email, role: 'authenticated', app_metadata: {}, user_metadata: {} } });
        return;
      }
      assert.equal(request.headers.authorization, 'Bearer ' + token);
      assert.ok(['GET', 'HEAD'].includes(request.method));
      const source = url.pathname.split('/').at(-1);
      const data = source === 'staff' ? (state.staff ? [{ id: userId, role: state.role, permissions: state.permissions }] : [])
        : fixtures[source];
      assert.ok(data, 'unexpected resource ' + source);
      const filtered = select(data, url);
      if (request.method === 'HEAD' || request.headers.prefer?.includes('count=exact')) {
        response.setHeader('Content-Range', '*/' + filtered.length);
      }
      if (request.method === 'HEAD') {
        response.end();
        return;
      }
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 100);
      json(200, filtered.slice(offset, offset + limit).map(row => project(row, url.searchParams.get('select'))));
    } catch {
      json(500, { message: 'fixture rejected request' });
    }
  });
  await new Promise(accept => server.listen(0, '127.0.0.1', accept));
  return {
    hits, state,
    credentials: {
      INVPREDICT_SUPABASE_URL: 'http://127.0.0.1:' + server.address().port,
      INVPREDICT_SUPABASE_KEY: anonymousKey, INVPREDICT_STAFF_EMAIL: email, INVPREDICT_STAFF_PASSWORD: password,
      INVPREDICT_MCP_MODE: 'read-only',
    },
    close: () => { server.closeAllConnections(); server.close(); },
  };
}
