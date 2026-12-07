import type { AuditLog, InventoryItem, Invoice, PurchaseOrder, Supplier } from '../types';
import { Clock } from './clock';
import { can, type UserLike } from './permissions';
import { purchaseReceiptEvidence } from './purchaseReceiptEvidence';
import { comparePurchases, type ThreeWayMatch } from './threeWayMatching';

export const supplierPerformanceRules = {
  minimumOrders: 3,
  minimumCoverage: 0.5,
  attentionThreshold: 80,
  weights: { delivery: 35, quantity: 30, price: 25, completion: 10 }
} as const;

type MetricKey = keyof typeof supplierPerformanceRules.weights;
export const supplierMetricKeys = Object.keys(supplierPerformanceRules.weights) as MetricKey[];

export interface SupplierPeriod { start: string; end: string }

interface Metric {
  value: number | null;
  samples: number;
  eligible: number;
}

interface ReceiptRecord {
  audit: AuditLog;
  day: string;
  completion: boolean;
}

type QuantityStatus = 'Exact' | 'Over' | 'Short' | 'Unavailable';

export interface SupplierOrderEvidence {
  order: PurchaseOrder;
  placed: string;
  expected: string | null;
  actual: string | null;
  closed: boolean;
  overdueOpen: boolean;
  receipts: ReceiptRecord[];
  quantities: Array<{ itemId: string; ordered: number | null; received: number | null; status: QuantityStatus }>;
  delivery: number | null;
  quantity: number | null;
  price: number | null;
  comparison?: ThreeWayMatch;
}

interface Summary {
  metrics: Record<MetricKey, Metric>;
  score: number | null;
}

export interface SupplierPerformanceRow extends Summary {
  supplier: Supplier;
  orders: SupplierOrderEvidence[];
  completedOrders: number;
  receiptCount: number;
  needsAttention: boolean;
  trend: Array<{ month: string; score: number | null }>;
}

interface Source {
  suppliers: readonly Supplier[];
  orders: readonly PurchaseOrder[];
  invoices: readonly Invoice[];
  inventory: readonly InventoryItem[];
  auditLogs: readonly AuditLog[];
  now: Date;
  period: SupplierPeriod;
}

export function canViewSupplierPerformance(user: UserLike | null | undefined): boolean {
  return can(user, 'viewReports') && can(user, 'viewFinancials');
}

function recordDay(value: unknown): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const day = Clock.formatDate(value);
  return day && Clock.offsetDaysString(0, day) === day ? day : null;
}

function group<T>(rows: readonly T[], keyOf: (row: T) => string | undefined) {
  const groups = new Map<string, T[]>();
  for (const row of rows) {
    const key = keyOf(row);
    if (!key) continue;
    const list = groups.get(key);
    if (list) list.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}

function groupReceipts(audits: readonly AuditLog[], today: string) {
  const events = group(audits, audit => audit?.id);
  const records: ReceiptRecord[] = [];
  for (const group of events.values()) {
    const audit = group[0];
    if (group.some(other => other.action !== audit.action || other.entityType !== audit.entityType ||
      other.entityId !== audit.entityId || other.timestamp !== audit.timestamp || other.details !== audit.details)) continue;
    const evidence = purchaseReceiptEvidence([audit]).get(audit.entityId);
    const day = evidence?.days.values().next().value;
    if (day && day <= today) records.push({ audit, day, completion: evidence!.completionDays.has(day) });
  }
  return group(records, record => record.audit.entityId);
}

function measurement(value: unknown, minimum: number, inclusive = true): number | null {
  return typeof value === 'number' && Number.isFinite(value) &&
    (inclusive ? value >= minimum : value > minimum) ? value : null;
}

function actualArrival(order: PurchaseOrder, placed: string, today: string, receipts: ReceiptRecord[]): string | null {
  if (order.status !== 'received') return null;
  const explicit = recordDay(order.receivedDate);
  if (explicit && (explicit < placed || explicit > today)) return null;
  const completionDays = [...new Set(receipts.filter(r => r.completion).map(r => r.day))];
  if (completionDays.length > 1 || (explicit && completionDays.some(day => day !== explicit))) return null;
  // The application’s receipt audit is based on its first-line receiving workflow.
  return explicit ?? (order.items?.length === 1 ? completionDays[0] ?? null : null);
}

function getPriceScore(comparison: ThreeWayMatch | undefined, placed: string, today: string): number | null {
  if (!comparison?.lines.length || !comparison.invoices.length ||
      comparison.documents.length !== comparison.invoices.length) return null;
  if (comparison.invoices.some(invoice => {
    const day = recordDay(invoice.date);
    return !day || day < placed || day > today ||
      !['unpaid', 'partial', 'paid', 'overdue'].includes(invoice.status) || !Array.isArray(invoice.lines) ||
      invoice.lines.length === 0 || invoice.lines.some(line => !line?.itemId);
  })) return null;
  // Use existing exact-decimal comparison output. A price score describes
  // comparable billed units, independently of bill tax or freight totals.
  const unitsByItem = new Map<string, Set<string>>();
  for (const invoice of comparison.invoices) {
    for (const line of invoice.lines ?? []) {
      if (typeof line.uqc !== 'string' || !line.uqc.trim()) continue;
      const units = unitsByItem.get(line.itemId) ?? new Set<string>();
      units.add(line.uqc.trim().toUpperCase());
      if (units.size > 1) return null;
      unitsByItem.set(line.itemId, units);
    }
  }
  const lines = comparison.lines;
  if (lines.some(line => line.billedDifference !== '0' || !(Number(line.received) > 0) ||
      !line.billPrices.length || line.billPrices.some(price => price.difference === undefined) ||
      line.findings.some(finding => finding.kind === 'evidence'))) return null;
  return lines.filter(line => line.billPrices.every(price => price.difference === 0n)).length / lines.length;
}

function orderEvidence(order: PurchaseOrder, placed: string, today: string, events: ReceiptRecord[], comparison?: ThreeWayMatch): SupplierOrderEvidence {
  const closed = order.status === 'received';
  const receipts = events.filter(event => event.day >= placed).sort((a, b) =>
    a.day.localeCompare(b.day) || a.audit.timestamp.localeCompare(b.audit.timestamp));
  const due = recordDay(order.expectedDate);
  const expected = due && due >= placed ? due : null;
  const quantities = (Array.isArray(order.items) ? order.items : []).map(line => {
    const ordered = measurement(line?.quantity, 0, false);
    const received = measurement(line?.receivedQuantity, 0);
    const status: QuantityStatus = !line?.itemId || ordered === null || received === null ? 'Unavailable' :
      received === ordered ? 'Exact' : received > ordered ? 'Over' : 'Short';
    return { itemId: line?.itemId || '', ordered, received, status };
  });
  const allKnown = quantities.length > 0 && quantities.every(line => line.status !== 'Unavailable');
  const actual = actualArrival(order, placed, today, receipts);
  return {
    order, placed, expected, actual, closed, overdueOpen: Boolean(!closed && expected && expected < today),
    receipts, quantities, comparison,
    delivery: actual && expected ? Number(actual <= expected) : null,
    quantity: closed && allKnown ? quantities.filter(line => line.status === 'Exact').length / quantities.length : null,
    price: closed ? getPriceScore(comparison, placed, today) : null
  };
}

function metric(values: Array<number | null>): Metric {
  const known = values.filter((value): value is number => value !== null);
  return {
    samples: known.length,
    eligible: values.length,
    value: known.length >= supplierPerformanceRules.minimumOrders
      ? known.reduce((sum, value) => sum + value, 0) * 100 / known.length : null
  };
}

function summarize(orders: SupplierOrderEvidence[]): Summary {
  const closed = orders.filter(order => order.closed);
  const metrics: Summary['metrics'] = {
    delivery: metric(closed.map(order => order.delivery)),
    quantity: metric(closed.map(order => order.quantity)),
    price: metric(closed.map(order => order.price)),
    completion: metric(orders.filter(order => order.closed || order.overdueOpen).map(order => Number(order.closed)))
  };
  const score = supplierMetricKeys.every(key => {
    const entry = metrics[key];
    return entry.value !== null && entry.samples >= entry.eligible * supplierPerformanceRules.minimumCoverage;
  })
    ? supplierMetricKeys.reduce((total, key) => total + metrics[key].value! * supplierPerformanceRules.weights[key] / 100, 0)
    : null;
  return { metrics, score };
}

export function buildSupplierPerformance({ suppliers, orders, invoices, inventory, auditLogs, now, period }: Source) {
  const today = Clock.formatDate(now);
  const validRange = recordDay(period.start) === period.start && recordDay(period.end) === period.end &&
    Boolean(today && period.start <= period.end && period.end <= today);
  if (!validRange) return { validRange, rows: [] as SupplierPerformanceRow[] };

  const distinctSuppliers = [...group(suppliers, supplier => supplier?.id)].flatMap(([, rows]) =>
    rows.length === 1 ? rows : []);
  const suppliersById = new Set(distinctSuppliers.map(supplier => supplier.id));
  const cohort = [...group(orders, order => order?.id)].flatMap(([, rows]) => {
    if (rows.length !== 1) return [];
    const order = rows[0];
    const placed = recordDay(order.date);
    return placed && placed >= period.start && placed <= period.end && suppliersById.has(order.supplierId) &&
      (order.status === 'received' || order.status === 'pending' || order.status === 'partially_received')
      ? [{ order, placed }] : [];
  });
  const linked = new Set(invoices.filter(invoice => invoice?.orderType === 'purchase' &&
    invoice.status !== 'draft' && invoice.status !== 'void').map(invoice => invoice.orderId));
  const comparisons = comparePurchases({
    orders: cohort.filter(row => linked.has(row.order.id)).map(row => row.order),
    invoices, suppliers: distinctSuppliers, inventory, auditLogs: [], tolerance: 0n
  });
  const byOrder = new Map(comparisons.filter(match => match.order).map(match => [match.key, match]));
  const receipts = groupReceipts(auditLogs, today);
  const evidence = cohort.map(({ order, placed }) =>
    orderEvidence(order, placed, today, receipts.get(order.id) ?? [], byOrder.get(order.id)));
  const bySupplier = group(evidence, row => row.order.supplierId);

  const rows = distinctSuppliers.map(supplier => {
    const history = (bySupplier.get(supplier.id) ?? []).sort((a, b) =>
      b.placed.localeCompare(a.placed) || a.order.id.localeCompare(b.order.id));
    const summary = summarize(history);
    const months = group(history, row => row.placed.slice(0, 7));
    const trend = [...months.entries()].sort(([a], [b]) => a.localeCompare(b))
      .map(([month, records]) => ({ month, score: summarize(records).score }));
    const needsAttention = (summary.score !== null && summary.score < supplierPerformanceRules.attentionThreshold) ||
      history.some(row => row.overdueOpen || row.delivery === 0 || row.quantity !== null && row.quantity < 1 ||
        row.quantities.some(line => line.status === 'Over') || row.price !== null && row.price < 1);
    return {
      supplier, orders: history, ...summary, trend, needsAttention,
      completedOrders: history.filter(row => row.closed).length,
      receiptCount: history.reduce((total, row) => total + row.receipts.length, 0)
    };
  });
  return { validRange, rows };
}
