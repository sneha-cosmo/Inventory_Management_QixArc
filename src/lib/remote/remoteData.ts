import type { SupabaseClient } from '@supabase/supabase-js';
import {
  adjustmentFromRow,
  auditLogFromRow,
  batchFromRow,
  categoryFromRow,
  customerFromRow,
  invoiceFromRow,
  itemFromRow,
  paymentFromRow,
  purchaseOrderFromRow,
  salesOrderFromRow,
  stockLevelFromRow,
  supplierFromRow,
  warehouseFromRow,
  type Row
} from './mappers';
import type { RemoteBusinessData } from './types';

export interface RemoteRows {
  warehouses: Row[];
  categories: Row[];
  suppliers: Row[];
  customers: Row[];
  items: Row[];
  stock_levels: Row[];
  batches: Row[];
  purchase_orders: Row[];
  purchase_order_items: Row[];
  sales_orders: Row[];
  sales_order_items: Row[];
  invoices: Row[];
  payments: Row[];
  adjustments: Row[];
  audit_logs: Row[];
}

const idOf = (r: Row) => String(r.id ?? '');
const byId = (a: Row, b: Row) => idOf(a).localeCompare(idOf(b), undefined, { numeric: true });
/** Newest first (date string, then id) - matches how the app prepends new records. */
const newestFirst = (a: Row, b: Row) =>
  String(b.date ?? '').localeCompare(String(a.date ?? '')) ||
  idOf(b).localeCompare(idOf(a), undefined, { numeric: true });

function groupBy(rows: Row[], key: string): Map<string, Row[]> {
  const out = new Map<string, Row[]>();
  for (const r of rows) {
    const k = String(r[key] ?? '');
    const list = out.get(k);
    if (list) list.push(r);
    else out.set(k, [r]);
  }
  return out;
}

/** Pure: raw table rows -> the application's domain collections. */
export function buildRemoteBusinessData(rows: RemoteRows): RemoteBusinessData {
  const stockLevels = rows.stock_levels.map(stockLevelFromRow);
  const totals = new Map<string, number>();
  for (const sl of stockLevels) totals.set(sl.itemId, (totals.get(sl.itemId) ?? 0) + sl.quantity);

  const poLines = groupBy([...rows.purchase_order_items].sort((a, b) => num(a.id) - num(b.id)), 'purchase_order_id');
  const soLines = groupBy([...rows.sales_order_items].sort((a, b) => num(a.id) - num(b.id)), 'sales_order_id');

  return {
    inventory: [...rows.items].sort(byId).map(r => itemFromRow(r, totals.get(idOf(r)) ?? 0)),
    warehouses: [...rows.warehouses].sort(byId).map(warehouseFromRow),
    categories: [...rows.categories].sort(byId).map(categoryFromRow),
    suppliers: [...rows.suppliers].sort(byId).map(supplierFromRow),
    customers: [...rows.customers].sort(byId).map(customerFromRow),
    invoices: [...rows.invoices].sort(newestFirst).map(invoiceFromRow),
    payments: [...rows.payments].sort(newestFirst).map(paymentFromRow),
    purchaseOrders: [...rows.purchase_orders]
      .sort(newestFirst)
      .map(r => purchaseOrderFromRow(r, poLines.get(idOf(r)) ?? [])),
    salesOrders: [...rows.sales_orders]
      .sort(newestFirst)
      .map(r => salesOrderFromRow(r, soLines.get(idOf(r)) ?? [])),
    adjustments: [...rows.adjustments].sort(newestFirst).map(adjustmentFromRow),
    batches: [...rows.batches].sort(byId).map(batchFromRow),
    stockLevels,
    auditLogs: rows.audit_logs.map(auditLogFromRow)
  };
}

function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const ROW_LIMIT = 1000; // Supabase API default max rows per request

async function selectAll(client: SupabaseClient, signal: AbortSignal, table: string, order?: { column: string; ascending: boolean }) {
  let query = client.from(table).select('*');
  if (order) query = query.order(order.column, { ascending: order.ascending });
  const { data, error } = await query.limit(ROW_LIMIT).abortSignal(signal);
  if (error) throw new Error(`Could not load ${table}: ${error.message}`);
  return (data ?? []) as Row[];
}

async function fetchRemoteRows(client: SupabaseClient, includeAudit: boolean, signal: AbortSignal): Promise<RemoteRows> {
  const [
    warehouses, categories, suppliers, customers, items, stock_levels, batches,
    purchase_orders, purchase_order_items, sales_orders, sales_order_items,
    invoices, payments, adjustments, audit_logs
  ] = await Promise.all([
    selectAll(client, signal, 'warehouses'),
    selectAll(client, signal, 'categories'),
    selectAll(client, signal, 'suppliers'),
    selectAll(client, signal, 'customers'),
    selectAll(client, signal, 'items'),
    selectAll(client, signal, 'stock_levels'),
    selectAll(client, signal, 'batches'),
    selectAll(client, signal, 'purchase_orders'),
    selectAll(client, signal, 'purchase_order_items'),
    selectAll(client, signal, 'sales_orders'),
    selectAll(client, signal, 'sales_order_items'),
    selectAll(client, signal, 'invoices'),
    selectAll(client, signal, 'payments'),
    selectAll(client, signal, 'adjustments'),
    includeAudit ? selectAll(client, signal, 'audit_logs', { column: 'timestamp', ascending: false }) : Promise.resolve([])
  ]);
  return {
    warehouses, categories, suppliers, customers, items, stock_levels, batches,
    purchase_orders, purchase_order_items, sales_orders, sales_order_items,
    invoices, payments, adjustments, audit_logs
  };
}

export async function fetchRemoteBusinessData(client: SupabaseClient, includeAudit: boolean, signal: AbortSignal): Promise<RemoteBusinessData> {
  return buildRemoteBusinessData(await fetchRemoteRows(client, includeAudit, signal));
}
