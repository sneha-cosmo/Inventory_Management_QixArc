import { z } from 'zod';
import { Clock } from '../../src/rules/clock.ts';
import { buildCustomerIntelligence } from '../../src/rules/customerIntelligence.ts';
import { buildSupplierPerformance } from '../../src/rules/supplierPerformance.ts';
import { comparePurchases } from '../../src/rules/threeWayMatching.ts';
import { checked, ToolError } from './database.mjs';

export const identifier = z.string().trim().min(1).max(120).regex(/^[\p{L}\p{N}_.:-]+$/u);
const day = z.iso.date();
export const periodInput = {
  from: day.optional(),
  through: day.optional(),
};

const ORDER_FIELDS = 'id,supplier_id,date,expected_date,status,received_date,destination_warehouse_id';
const LINE_FIELDS = 'id,purchase_order_id,item_id,quantity,rate,received_quantity';
const INVOICE_FIELDS = 'id,order_id,order_type,date,due_date,status,total_amount,paid_amount';
const LIMIT = 100;

export async function rows(query) {
  const { data } = await checked(query);
  if (!Array.isArray(data)) throw new ToolError('DB_UNAVAILABLE');
  return data;
}

export async function one(query) {
  return (await checked(query.maybeSingle())).data ?? null;
}

export async function page(query, { offset, limit }) {
  const data = await rows(query.range(offset, offset + limit));
  return { rows: data.slice(0, limit), nextOffset: data.length > limit ? offset + limit : null };
}

export async function complete(query) {
  const { data, count } = await checked(query.setHeader('Prefer', 'count=exact').range(0, LIMIT));
  if (!Array.isArray(data) || !Number.isSafeInteger(count)) throw new ToolError('DB_UNAVAILABLE');
  if (count > LIMIT || data.length !== count) throw new ToolError('EVIDENCE_LIMIT');
  return data;
}

function related(query, column, ids, load = complete) {
  if (!ids.length) return [];
  if (ids.some(id => !identifier.safeParse(id).success)) throw new ToolError('SCHEMA_UNAVAILABLE');
  return load(query.in(column, ids));
}

export function period({ from, through }, now) {
  const today = Clock.formatDate(now);
  const end = through ?? today;
  const start = from ?? Clock.offsetDaysString(-89, end);
  if (start > end || end > today || Clock.diffInDays(end, start) > 365) {
    throw new ToolError('INVALID_INPUT');
  }
  return { start, end };
}

export function purchaseOrders(orders, lines) {
  const byOrder = new Map();
  for (const line of lines) {
    if (!byOrder.has(line.purchase_order_id)) byOrder.set(line.purchase_order_id, []);
    byOrder.get(line.purchase_order_id).push({
      itemId: line.item_id, quantity: line.quantity, rate: line.rate, receivedQuantity: line.received_quantity,
    });
  }
  return orders.map(order => ({
    id: order.id, supplierId: order.supplier_id, date: order.date, status: order.status,
    expectedDate: order.expected_date, receivedDate: order.received_date,
    destinationWarehouseId: order.destination_warehouse_id, items: byOrder.get(order.id) ?? [],
  }));
}

function invoice(row) {
  return {
    id: row.id, orderId: row.order_id, orderType: row.order_type, date: row.date, dueDate: row.due_date,
    status: row.status, totalAmount: row.total_amount, paidAmount: row.paid_amount,
    lines: row.lines, cgst: row.cgst, sgst: row.sgst, igst: row.igst, taxableAmount: row.taxable_amount,
  };
}

export async function customerInsights(db, input, now) {
  const reportPeriod = period(input, now);
  const customerId = input.customerId;
  const customer = await one(db.from('customers').select('id').eq('id', customerId));
  if (!customer) return { found: false, customerId };
  const sales = await complete(db.from('sales_orders').select('id,customer_id,date,delivered_at,status,total_amount')
    .eq('customer_id', customerId).order('id'));
  const bills = await related(db.from('invoices').select(INVOICE_FIELDS).eq('order_type', 'sales').order('id'),
    'order_id', sales.map(row => row.id));
  const payments = await related(db.from('payments').select('id,invoice_id,date,amount').order('id'),
    'invoice_id', bills.map(row => row.id));
  const result = buildCustomerIntelligence({
    customers: [customer],
    salesOrders: sales.map(row => ({
      id: row.id, customerId: row.customer_id, date: row.date, deliveredAt: row.delivered_at,
      status: row.status, totalAmount: row.total_amount,
    })),
    invoices: bills.map(invoice),
    payments: payments.map(row => ({ id: row.id, invoiceId: row.invoice_id, date: row.date, amount: row.amount })),
    now, period: reportPeriod,
  });
  const profile = result.profiles[0];
  return {
    found: true, customerId, period: reportPeriod,
    purchaseCount: profile.purchaseCount, recordedSales: profile.sales, averageOrderValue: profile.averageOrderValue,
    lastPurchase: profile.lastPurchase, overdueAmount: profile.overdueAmount, overdueCount: profile.overdueCount,
    outstanding: profile.outstanding, unverifiedBalances: profile.unverifiedBalances, paymentRisk: profile.risk,
    excludedPurchases: result.excludedPurchases, unlinkedInvoices: result.unlinkedInvoices,
  };
}

export async function supplierPerformance(db, input, now) {
  const reportPeriod = period(input, now);
  const supplierId = input.supplierId;
  const supplier = await one(db.from('suppliers').select('id').eq('id', supplierId));
  if (!supplier) return { found: false, supplierId };
  const orders = await complete(db.from('purchase_orders').select(ORDER_FIELDS)
    .eq('supplier_id', supplierId).gte('date', reportPeriod.start).lte('date', reportPeriod.end).order('id'));
  const lines = await related(db.from('purchase_order_items').select(LINE_FIELDS).order('id'),
    'purchase_order_id', orders.map(row => row.id));
  const report = buildSupplierPerformance({
    suppliers: [supplier], orders: purchaseOrders(orders, lines),
    invoices: [], inventory: [], auditLogs: [], now, period: reportPeriod,
  }).rows[0];
  const { delivery, quantity, completion } = report.metrics;
  return {
    found: true, supplierId, period: reportPeriod, orders: report.orders.length,
    completedOrders: report.completedOrders, metrics: { delivery, quantity, completion },
    coverage: 'Uses recorded PO completion dates and received quantities. Price and document coverage are excluded.',
  };
}

export async function matchExceptions(db, { purchaseOrderId }) {
  const order = await one(db.from('purchase_orders').select(ORDER_FIELDS).eq('id', purchaseOrderId));
  if (!order) return { found: false, purchaseOrderId };
  const [lines, bills, supplier] = await Promise.all([
    complete(db.from('purchase_order_items').select(LINE_FIELDS).eq('purchase_order_id', purchaseOrderId).order('id')),
    complete(db.from('invoices').select(INVOICE_FIELDS + ',lines,cgst,sgst,igst,taxable_amount')
      .eq('order_type', 'purchase').eq('order_id', purchaseOrderId).order('id')),
    order.supplier_id ? one(db.from('suppliers').select('id,name').eq('id', order.supplier_id)) : null,
  ]);
  if (bills.reduce((count, bill) => count + (Array.isArray(bill.lines) ? bill.lines.length : 0), 0) > LIMIT) {
    throw new ToolError('EVIDENCE_LIMIT');
  }
  const items = await related(db.from('items').select('id,name,uqc').order('id'), 'id',
    [...new Set(lines.map(line => line.item_id))]);
  const [report] = comparePurchases({
    orders: purchaseOrders([order], lines), invoices: bills.map(invoice),
    suppliers: supplier ? [supplier] : [], inventory: items, auditLogs: [], tolerance: 0n,
  });
  return {
    found: true, purchaseOrderId, status: report.status, receiptEvidence: 'Cumulative received quantities on PO lines',
    independentSupplierIdentityVerified: false, invoiceCount: report.invoices.length,
    findings: report.findings.slice(0, 50),
    findingsTruncated: report.findings.length > 50,
    differences: report.lines.filter(line => line.findings.length).map(line => ({
      itemId: line.itemId, ordered: line.ordered, received: line.received, billed: line.billed,
      receiptDifference: line.receiptDifference, billedDifference: line.billedDifference,
    })),
  };
}
