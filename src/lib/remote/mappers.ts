/**
 * Pure row <-> domain mappers for the Supabase tables (snake_case rows, camelCase domain types).
 * No React, no network: easy to unit test against real PostgREST-shaped rows.
 */
import { Clock } from '../../rules/clock';
import type { StrictAuditEvent } from '../../rules/audit';
import type {
  Batch,
  Category,
  Customer,
  InventoryAdjustment,
  InventoryItem,
  Invoice,
  InvoiceLine,
  Payment,
  PurchaseOrder,
  SalesOrder,
  StockLevel,
  Supplier,
  Warehouse
} from '../../types';

export type Row = Record<string, unknown>;

const str = (v: unknown): string | undefined => (typeof v === 'string' && v !== '' ? v : undefined);
const text = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);
const num = (v: unknown, fallback = 0): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
};
const optNum = (v: unknown): number | undefined => {
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  return Number.isFinite(n) ? n : undefined;
};
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : undefined;
/** PostgREST returns timestamptz with microseconds and a +00:00 offset - normalise to millisecond ISO with Z. */
const isoOrUndefined = (v: unknown): string | undefined => {
  if (typeof v !== 'string' || v === '') return undefined;
  const m = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d+))?(Z|\+00:00)$/.exec(v);
  if (!m) return v;
  return `${m[1]}.${(m[2] ?? '').padEnd(3, '0').slice(0, 3)}Z`;
};

export const warehouseFromRow = (r: Row): Warehouse => ({
  id: text(r.id),
  name: text(r.name),
  location: text(r.location),
  city: str(r.city),
  legalName: str(r.legal_name),
  gstin: str(r.gstin),
  addressLines: strings(r.address_lines),
  stateCode: str(r.state_code),
  state: str(r.state),
  pin: str(r.pin),
  ...(r.is_incomplete === true ? { isIncomplete: true } : {})
});

export const categoryFromRow = (r: Row): Category => ({
  id: text(r.id),
  name: text(r.name),
  ...(str(r.parent_id) ? { parentId: str(r.parent_id) } : {}),
  ...(str(r.description) ? { description: str(r.description) } : {}),
  ...(r.active === false ? { active: false } : {}),
  // A write token must retain the original PostgREST precision.
  ...(str(r.updated_at) ? { updatedAt: str(r.updated_at) } : {})
});

export const supplierFromRow = (r: Row): Supplier => ({
  id: text(r.id),
  name: text(r.name),
  contact: text(r.contact),
  email: text(r.email),
  category: text(r.category),
  legalName: str(r.legal_name),
  gstin: str(r.gstin),
  addressLines: strings(r.address_lines),
  stateCode: str(r.state_code),
  state: str(r.state),
  city: str(r.city),
  pin: str(r.pin)
});

export const customerFromRow = (r: Row): Customer => ({
  id: text(r.id),
  name: text(r.name),
  contact: text(r.contact),
  email: text(r.email),
  address: str(r.address),
  legalName: str(r.legal_name),
  addressLines: strings(r.address_lines),
  gstin: str(r.gstin),
  stateCode: str(r.state_code),
  state: str(r.state),
  city: str(r.city),
  pin: str(r.pin)
});

export const itemFromRow = (r: Row, totalStock: number): InventoryItem => ({
  id: text(r.id),
  name: text(r.name),
  sku: text(r.sku),
  barcode: str(r.barcode),
  categoryId: text(r.category_id),
  ...(str(r.subcategory_id) ? { subcategoryId: str(r.subcategory_id) } : {}),
  unit: text(r.unit, 'pcs'),
  uqc: str(r.uqc),
  currentStock: totalStock,
  minStock: num(r.min_stock),
  dailyConsumption: num(r.daily_consumption),
  leadTime: num(r.lead_time),
  safetyStock: num(r.safety_stock),
  description: str(r.description),
  image: str(r.image),
  hsnCode: str(r.hsn_code),
  gstRate: optNum(r.gst_rate),
  variants:
    r.variants && typeof r.variants === 'object' && !Array.isArray(r.variants)
      ? (r.variants as InventoryItem['variants'])
      : undefined
});

export const stockLevelFromRow = (r: Row): StockLevel => ({
  itemId: text(r.item_id),
  warehouseId: text(r.warehouse_id),
  quantity: num(r.quantity)
});

export const batchFromRow = (r: Row): Batch => ({
  id: text(r.id),
  itemId: text(r.item_id),
  batchNumber: text(r.batch_number),
  manufactureDate: text(r.manufacture_date),
  expiryDate: text(r.expiry_date),
  quantity: num(r.quantity),
  warehouseId: text(r.warehouse_id),
  ...(r.recalled === true ? { recalled: true } : {})
});

export const purchaseOrderFromRow = (r: Row, lines: Row[]): PurchaseOrder => ({
  id: text(r.id),
  supplierId: text(r.supplier_id),
  date: text(r.date),
  expectedDate: str(r.expected_date),
  status: text(r.status, 'draft') as PurchaseOrder['status'],
  items: lines.map(l => ({
    itemId: text(l.item_id),
    quantity: num(l.quantity),
    rate: num(l.rate),
    receivedQuantity: num(l.received_quantity)
  })),
  totalAmount: num(r.total_amount),
  destinationWarehouseId: str(r.destination_warehouse_id),
  receivedDate: str(r.received_date)
});

export const salesOrderFromRow = (r: Row, lines: Row[]): SalesOrder => ({
  id: text(r.id),
  customerId: text(r.customer_id),
  customerName: text(r.customer_name),
  date: text(r.date),
  shippedAt: isoOrUndefined(r.shipped_at),
  deliveredAt: isoOrUndefined(r.delivered_at),
  status: text(r.status, 'pending') as SalesOrder['status'],
  items: lines.map(l => ({ itemId: text(l.item_id), quantity: num(l.quantity), rate: num(l.rate) })),
  totalAmount: num(r.total_amount)
});

export const invoiceFromRow = (r: Row): Invoice => ({
  id: text(r.id),
  orderId: text(r.order_id),
  orderType: text(r.order_type, 'sales') as Invoice['orderType'],
  date: text(r.date),
  dueDate: text(r.due_date),
  totalAmount: num(r.total_amount),
  paidAmount: num(r.paid_amount),
  status: text(r.status, 'unpaid') as Invoice['status'],
  irn: str(r.irn),
  ackNumber: str(r.ack_number),
  ackDate: str(r.ack_date),
  ...(r.irn_generated === true ? { irnGenerated: true } : {}),
  cgst: num(r.cgst),
  sgst: num(r.sgst),
  igst: num(r.igst),
  taxableAmount: num(r.taxable_amount),
  lines: Array.isArray(r.lines) ? (r.lines as InvoiceLine[]) : []
});

export const paymentFromRow = (r: Row): Payment => ({
  id: text(r.id),
  invoiceId: text(r.invoice_id),
  date: text(r.date),
  amount: num(r.amount),
  method: text(r.method, 'other') as Payment['method'],
  reference: str(r.reference)
});

export const adjustmentFromRow = (r: Row): InventoryAdjustment => ({
  id: text(r.id),
  itemId: text(r.item_id),
  warehouseId: text(r.warehouse_id),
  type: text(r.type, 'correction') as InventoryAdjustment['type'],
  quantity: num(r.quantity),
  date: text(r.date),
  reason: text(r.reason),
  disposition: str(r.disposition) as InventoryAdjustment['disposition'],
  severity: str(r.severity) as InventoryAdjustment['severity']
});

export const auditLogFromRow = (r: Row): StrictAuditEvent => {
  const operatorName = str(r.operator_name) ?? 'System Operator';
  const operatorRole = str(r.operator_role) ?? 'system';
  const details = text(r.details, 'No description provided');
  const entityType = text(r.entity_type, 'General');
  const entityId = text(r.entity_id, 'N/A');
  return {
    id: text(r.id),
    timestamp: isoOrUndefined(r.timestamp) ?? Clock.getCurrentDate().toISOString(),
    operatorName,
    user: operatorName,
    operatorRole,
    role: operatorRole,
    action: text(r.action, 'Unknown Action'),
    details,
    description: details,
    entityId,
    entityType,
    itemReference: `${entityType}:${entityId}`,
    operatorId: str(r.operator_id)
  };
};

// ---------- domain -> row (for direct master-data inserts) ----------
const nul = <T>(v: T | undefined): T | null => (v === undefined ? null : v);

export const itemToRow = (i: InventoryItem): Row => ({
  id: i.id,
  name: i.name,
  sku: i.sku,
  barcode: nul(i.barcode),
  category_id: i.categoryId || null,
  ...(i.subcategoryId ? { subcategory_id: i.subcategoryId } : {}),
  unit: i.unit || 'pcs',
  uqc: nul(i.uqc),
  min_stock: i.minStock ?? 0,
  daily_consumption: i.dailyConsumption ?? 0,
  lead_time: i.leadTime ?? 0,
  safety_stock: i.safetyStock ?? 0,
  description: nul(i.description),
  image: nul(i.image),
  hsn_code: nul(i.hsnCode),
  gst_rate: nul(i.gstRate),
  variants: nul(i.variants)
});

export const customerToRow = (c: Customer): Row => ({
  id: c.id,
  name: c.name,
  contact: c.contact ?? '',
  email: c.email ?? '',
  address: nul(c.address),
  legal_name: nul(c.legalName),
  address_lines: c.addressLines ?? [],
  gstin: nul(c.gstin),
  state_code: nul(c.stateCode),
  state: nul(c.state),
  city: nul(c.city),
  pin: nul(c.pin)
});

export const supplierToRow = (s: Supplier): Row => ({
  id: s.id,
  name: s.name,
  contact: s.contact ?? '',
  email: s.email ?? '',
  category: s.category ?? '',
  legal_name: nul(s.legalName),
  gstin: nul(s.gstin),
  address_lines: s.addressLines ?? [],
  state_code: nul(s.stateCode),
  state: nul(s.state),
  city: nul(s.city),
  pin: nul(s.pin)
});
