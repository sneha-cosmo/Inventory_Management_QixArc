import { z } from 'zod';
import { Clock, DEFAULT_BUSINESS_TIMEZONE } from '../../src/rules/clock.ts';
import { classifyExpiry } from '../../src/rules/expiry.ts';
import { draftPoBlockReason, onOrderQuantity, suggestOrderQuantity } from '../../src/rules/reorderPo.ts';
import { checked, permissions, ToolError } from './database.mjs';
import {
  complete, customerInsights, identifier, matchExceptions, one, page, periodInput,
  purchaseOrders, supplierPerformance,
} from './projections.mjs';

const itemFields = 'id,name,sku,barcode,category_id,unit,total_stock,reorder_level';
const itemSource = 'v_item_stock';
const invoiceSource = 'v_invoices_computed';
const batchFields = 'id,item_id,batch_number,warehouse_id,quantity,expiry_date,recalled';
const pagination = {
  offset: z.number().int().min(0).max(10_000).default(0),
  limit: z.number().int().min(1).max(50).default(20),
};
const warehousePage = { ...pagination, warehouseId: identifier.optional() };

const read = (name, description, access, input, run) =>
  ({ name, description, permission: access.label, authorize: access.check, input: z.strictObject(input), run });

async function count(query) {
  const result = await checked(query);
  if (!Number.isSafeInteger(result.count) || result.count < 0) throw new ToolError('DB_UNAVAILABLE');
  return result.count;
}

function withWarehouse(query, warehouseId) {
  return warehouseId ? query.eq('warehouse_id', warehouseId) : query;
}

async function snapshot(db, _input, now) {
  const [items, warehouses, atOrBelowReorder, activeBatches, openPurchaseOrders, openSalesOrders] = await Promise.all([
    count(db.from(itemSource).select('id', { count: 'exact', head: true })),
    count(db.from('warehouses').select('id', { count: 'exact', head: true })),
    count(db.from(itemSource).select('id', { count: 'exact', head: true }).eq('needs_reorder', true)),
    count(db.from('batches').select('id', { count: 'exact', head: true }).gt('quantity', 0).eq('recalled', false)),
    count(db.from('purchase_orders').select('id', { count: 'exact', head: true }).in('status', ['pending', 'partially_received'])),
    count(db.from('sales_orders').select('id', { count: 'exact', head: true }).in('status', ['pending', 'shipped'])),
  ]);
  return { asOf: now.toISOString(), items, warehouses, atOrBelowReorder, activeBatches, openPurchaseOrders, openSalesOrders };
}

async function itemDetails(db, input) {
  const item = await one(db.from(itemSource).select(itemFields + ',min_stock,daily_consumption,lead_time,safety_stock')
    .eq('id', input.itemId));
  if (!item) return { found: false, itemId: input.itemId };
  const stock = await page(withWarehouse(db.from('stock_levels').select('warehouse_id,quantity,warehouses(name)')
    .eq('item_id', input.itemId), input.warehouseId).order('warehouse_id'), input);
  return { found: true, item, warehouseStock: stock };
}

async function expiry(db, input, now) {
  const through = Clock.offsetDaysString(input.days, now);
  const from = Clock.offsetDaysString(0, now);
  const query = withWarehouse(db.from('batches').select(batchFields)
    .gt('quantity', 0).eq('recalled', false).lte('expiry_date', through), input.warehouseId);
  const result = await page((input.includeExpired ? query : query.gte('expiry_date', from))
    .order('expiry_date').order('id'), input);
  return {
    ...result, through, timezone: DEFAULT_BUSINESS_TIMEZONE,
    rows: result.rows.map(row => {
      const health = classifyExpiry(row.expiry_date, now);
      return { ...row, daysToExpiry: health.diffDays, expiryBand: health.status };
    }),
  };
}

async function discrepancies(db, input) {
  const { itemId, warehouseId } = input;
  const [item, stock, batches] = await Promise.all([
    one(db.from('items').select('id').eq('id', itemId)),
    complete(withWarehouse(db.from('stock_levels').select('warehouse_id,quantity').eq('item_id', itemId),
      warehouseId).order('warehouse_id')),
    complete(withWarehouse(db.from('batches').select('id,warehouse_id,quantity').eq('item_id', itemId).gt('quantity', 0),
      warehouseId).order('id')),
  ]);
  if (!item) return { found: false, itemId };
  const byWarehouse = new Map(stock.map(row => [row.warehouse_id, { stock: row.quantity, batches: 0, records: 0 }]));
  for (const batch of batches) {
    const balance = byWarehouse.get(batch.warehouse_id) ?? { stock: null, batches: 0, records: 0 };
    balance.batches += batch.quantity;
    balance.records++;
    byWarehouse.set(batch.warehouse_id, balance);
  }
  const findings = [...byWarehouse].flatMap(([warehouse, { stock, batches, records }]) => {
    // PostgREST JSON numbers use doubles. Ignore only rounding error from adding the recorded numbers.
    const rounding = Number.EPSILON * Math.max(stock ?? 0, batches) * Math.max(1, records);
    if (stock !== null && Math.abs(batches - stock) <= rounding) return [];
    return [{
      warehouseId: warehouse, recordedWarehouseQuantity: stock, recordedBatchQuantity: batches,
      status: stock === null ? 'Warehouse balance missing'
        : batches > stock ? 'Batch quantity exceeds warehouse stock' : 'Unresolved batch coverage',
    }];
  });
  return {
    found: true, itemId, coverage: 'Compares recorded balances only. Some inventory may be unbatched.',
    rows: findings.slice(input.offset, input.offset + input.limit),
    nextOffset: input.offset + input.limit < findings.length ? input.offset + input.limit : null,
  };
}

async function recommend(db, input) {
  const [item, lines] = await Promise.all([
    one(db.from(itemSource).select(itemFields + ',daily_consumption,lead_time,safety_stock').eq('id', input.itemId)),
    complete(db.from('purchase_order_items').select(
      'id,purchase_order_id,item_id,quantity,rate,received_quantity,purchase_orders!inner(id,supplier_id,date,status)',
    ).eq('item_id', input.itemId).in('purchase_orders.status', ['draft', 'pending', 'partially_received']).order('id')),
  ]);
  if (!item) return { found: false, itemId: input.itemId };
  const orders = purchaseOrders([...new Map(lines.map(line => [line.purchase_order_id, line.purchase_orders])).values()], lines);
  const domainItem = {
    id: item.id, currentStock: item.total_stock, dailyConsumption: item.daily_consumption,
    leadTime: item.lead_time, safetyStock: item.safety_stock,
  };
  const inbound = onOrderQuantity(item.id, orders);
  return {
    found: true, itemId: item.id, currentStock: item.total_stock, reorderLevel: item.reorder_level,
    dailyConsumption: item.daily_consumption, itemLeadTimeDays: item.lead_time, inbound,
    suggestedQuantity: suggestOrderQuantity(domainItem, inbound),
    draftPoBlockReason: draftPoBlockReason(domainItem, orders),
    coverage: 'Uses the existing reorder rule and item lead time. Supplier-specific lead times are unavailable.',
  };
}

async function traceBatch(db, { batchId }) {
  const batch = await one(db.from('batches').select(batchFields + ',manufacture_date,warehouses(id,name),items(id,sku)')
    .eq('id', batchId));
  if (!batch) return { found: false, batchId };
  return {
    found: true, batch,
    evidence: [
      { classification: 'Direct', record: 'Current warehouse and item foreign keys on the recorded batch' },
      { classification: 'Unresolved', record: 'Batch-level movements, purchase receipts, and sales allocations are not linked in this schema' },
    ],
  };
}

export const tools = [
  read('business_snapshot', 'Count inventory, warehouse, batch, purchase and sales records visible to staff.',
    permissions.reports, {}, snapshot),
  read('search_items', 'Search items by name, SKU, barcode, or ID and return a page of matches.', permissions.reports,
    { ...pagination, field: z.enum(['name', 'sku', 'barcode', 'id']),
      query: z.string().trim().min(1).max(80).regex(/^[\p{L}\p{M}\p{N} ._+:/()&-]+$/u) },
    (db, input) => {
      const query = db.from(itemSource).select(itemFields);
      const term = input.query.replaceAll('_', '\\_');
      return page((input.field === 'id' ? query.eq('id', input.query) : query.ilike(input.field, '%' + term + '%'))
        .order('id'), input);
    }),
  read('get_item_details', 'Show inventory settings and warehouse-level balances for one item.',
    permissions.reports, { itemId: identifier, ...warehousePage }, itemDetails),
  read('list_low_stock', 'List items at or below the database reorder threshold.', permissions.reports, pagination,
    (db, input) => page(db.from(itemSource).select(itemFields).eq('needs_reorder', true)
      .order('total_stock').order('id'), input)),
  read('list_expiring_batches', 'List unrecalled batches with positive stock in the requested expiry window.',
    permissions.batch, { ...warehousePage, days: z.number().int().min(0).max(365).default(30),
      includeExpired: z.boolean().default(false) }, expiry),
  read('list_overdue_invoices', 'List overdue sales invoices with a positive outstanding balance.',
    permissions.financial, pagination,
    (db, input) => page(db.from(invoiceSource).select('id,order_id,date,due_date,total_amount,paid_amount,balance,days_overdue')
      .eq('order_type', 'sales').eq('computed_status', 'overdue').gt('balance', 0)
      .order('due_date').order('id'), input)),
  read('recent_activity', 'List authorized Supabase audit event metadata. Actor and free-text fields are omitted.',
    permissions.audit, pagination, (db, input) => page(db.from('audit_logs')
      .select('id,timestamp,action,entity_type,entity_id').order('timestamp', { ascending: false }).order('id'), input)),
  read('get_stock_discrepancies', 'Compare recorded warehouse stock with positive batch quantities for one item.',
    permissions.reports, { itemId: identifier, ...warehousePage }, discrepancies),
  read('get_replenishment_recommendations', 'Apply InvPredict’s reorder recommendation to one item and its open PO lines.',
    permissions.financial, { itemId: identifier }, recommend),
  read('trace_batch', 'Return direct item and warehouse links and report unavailable batch-level lineage.',
    permissions.batch, { batchId: identifier }, traceBatch),
  read('get_customer_insights', 'Summarize delivered purchases and invoice/payment risk for one customer.',
    permissions.financial, { customerId: identifier, ...periodInput }, customerInsights),
  read('get_supplier_performance', 'Summarize recorded delivery, quantity, and completion metrics for one supplier.',
    permissions.financial, { supplierId: identifier, ...periodInput }, supplierPerformance),
  read('get_three_way_match_exceptions', 'Compare ordered, cumulatively received and billed quantities and amounts for one PO.',
    permissions.financial, { purchaseOrderId: identifier }, matchExceptions),
];

const unsupported = (name, description, reason) =>
  ({ name, description, reason, classification: 'read-only', registration: 'unregistered', availability: 'unsupported' });
const disabled = (name, description, rpc, permission) => ({
  name, description, rpc, permission, classification: 'write', registration: 'unregistered', availability: 'disabled',
  reason: 'The transaction RPC does not verify an approved maker-checker request and idempotency binding.',
});

export const unavailableTools = [
  unsupported('get_stock_take_variances', 'Report physical stock count variances.',
    'Approved stock takes and count lines are stored in browser snapshots. The Supabase schema lacks those records.'),
  unsupported('get_inventory_anomalies', 'Report risk inbox inventory anomalies.',
    'The Supabase schema does not preserve the operational posting and review evidence used by the workspace risk rules.'),
  disabled('create_sale', 'Create a sale and invoice.', 'post_sale', 'Create sales orders'),
  disabled('adjust_stock', 'Post a stock adjustment.', 'adjust_stock', 'Make adjustments'),
  disabled('record_payment', 'Record a payment against an invoice.', 'record_payment', 'Record payments'),
  disabled('create_draft_po', 'Create a draft purchase order.', 'create_draft_po', 'Create purchase orders'),
  disabled('receive_purchase_order', 'Receive items against a purchase order.', 'receive_po', 'Receive purchase orders'),
];

export function verifyInput(tool, input) {
  const parsed = tool.input.safeParse(input);
  if (!parsed.success) throw new ToolError('INVALID_INPUT');
  return parsed.data;
}
