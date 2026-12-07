import type { AuditLog, InventoryAdjustment, InventoryItem, Invoice, PurchaseOrder, SalesOrder, Supplier } from '../types';
import { Clock } from './clock';
import { formatCurrency } from './valuation';
import { purchaseReceiptEvidence } from './purchaseReceiptEvidence';

export const riskCategories = {
  stock_damage: 'Stock damage or write-off',
  stock_reduction: 'Unusually large stock reduction',
  repeated_reductions: 'Repeated stock reductions',
  sales_price: 'Unusually low selling rate',
  below_cost: 'Sale below recorded receipt rate',
  duplicate_invoice: 'Potential duplicate invoices',
  late_purchase: 'Very late purchase order'
} as const;

export type RiskCategory = keyof typeof riskCategories;
export type RiskSeverity = 'high' | 'medium' | 'low';
export type RiskReviewStatus = 'open' | 'reviewed' | 'dismissed';

export interface RiskAlert {
  id: string;
  category: RiskCategory;
  severity: RiskSeverity;
  date: string;
  references: string[];
  subject: string;
  observed: string;
  comparison: string;
  explanation: string;
  operator?: string;
}

export interface RiskInput {
  inventory: readonly InventoryItem[];
  adjustments: readonly InventoryAdjustment[];
  salesOrders: readonly SalesOrder[];
  purchaseOrders: readonly PurchaseOrder[];
  invoices: readonly Invoice[];
  auditLogs: readonly AuditLog[];
  suppliers: readonly Supplier[];
  now: Date;
}

interface DailyRecord<T> {
  day: string;
  record: T;
}

interface SalesRate {
  id: string;
  itemId: string;
  day: string;
  completedDay?: string;
  quantity: number;
  rate: number;
}

interface ReceiptRate {
  id: string;
  day: string;
  rate: number;
}

const severityRank = { high: 0, medium: 1, low: 2 };
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const MIN_HISTORY = 6;
const HISTORY_DAYS = 90;
const REPEAT_DAYS = 14;

function dayOf(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const day = Clock.formatDate(value);
  return day && Clock.offsetDaysString(0, day) === day ? day : undefined;
}

function uniqueRecords<T extends { id: string }>(records: readonly T[]): T[] {
  const byId = new Map<string, T>();
  const ambiguousIds = new Set<string>();
  for (const record of records) {
    if (!record.id || ambiguousIds.has(record.id)) continue;
    if (byId.has(record.id)) {
      byId.delete(record.id);
      ambiguousIds.add(record.id);
    } else {
      byId.set(record.id, record);
    }
  }
  return [...byId.values()];
}

function groupBy<T>(records: readonly T[], key: (record: T) => string): Map<string, T[]> {
  const groups = new Map<string, T[]>();
  for (const record of records) {
    const groupKey = key(record);
    const group = groups.get(groupKey);
    if (group) group.push(record);
    else groups.set(groupKey, [record]);
  }
  return groups;
}

function median(values: number[]): number {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function historicalMedian<T extends { day: string }>(
  previous: readonly T[],
  index: number,
  day: string,
  valueOf: (record: T) => number | undefined
): { typical: number; count: number } | undefined {
  const floor = Clock.offsetDaysString(-HISTORY_DAYS, day);
  const samples: number[] = [];
  const dates = new Set<string>();
  for (let pos = index - 1; pos >= 0 && samples.length < 50; pos--) {
    const candidate = previous[pos];
    if (candidate.day < floor) break;
    if (candidate.day >= day) continue;
    const value = valueOf(candidate);
    if (value === undefined) continue;
    samples.push(value);
    dates.add(candidate.day);
  }
  if (samples.length < MIN_HISTORY || dates.size < 3) return undefined;
  return { typical: median(samples), count: samples.length };
}

function makeRiskAlert(
  category: RiskCategory,
  input: Omit<RiskAlert, 'id' | 'category'>,
  evidence: readonly (number | string)[]
): RiskAlert {
  return { ...input, category, id: JSON.stringify([category, ...input.references, input.date, ...evidence]) };
}

function byDateAndId<T extends { day: string; id: string }>(a: T, b: T): number {
  return a.day.localeCompare(b.day) || a.id.localeCompare(b.id);
}

function taskAudit(logs: readonly AuditLog[]) {
  const operators = new Map<string, string>();
  const knownActions = new Set(['Inventory Adjustment', 'Create Sales Order', 'Create Purchase Order', 'Create Invoice', 'Generate Invoice']);
  for (const log of logs) {
    if (knownActions.has(log.action) && log.operatorName && dayOf(log.timestamp)) {
      const key = JSON.stringify([log.entityType, log.entityId, dayOf(log.timestamp)]);
      const prior = operators.get(key);
      operators.set(key, prior === undefined || prior === log.operatorName ? log.operatorName : '');
    }
  }
  return {
    operatorFor: (type: string, id: string, day: string) =>
      operators.get(JSON.stringify([type, id, day])) || undefined
  };
}

function buildAdjustments(
  adjustments: readonly InventoryAdjustment[],
  today: string,
  items: ReadonlyMap<string, InventoryItem>,
  operatorFor: ReturnType<typeof taskAudit>['operatorFor']
): RiskAlert[] {
  const results: RiskAlert[] = [];
  const reductions = uniqueRecords(adjustments).flatMap(record => {
    const day = dayOf(record.date);
    return day && day <= today && record.type !== 'return' && Number.isFinite(record.quantity) && record.quantity < 0
      ? [{ id: record.id, day, record }] : [];
  }).sort(byDateAndId);
  const byScope = groupBy(reductions, entry => JSON.stringify([entry.record.itemId, entry.record.warehouseId]));
  for (const group of byScope.values()) {
    let repeatNextEligible = '';
    let repeatStart = 0;
    group.forEach(({ day, record }, index) => {
      const item = items.get(record.itemId);
      const itemLabel = item?.name ?? record.itemId;
      const quantity = Math.abs(record.quantity);
      const common = {
        date: day, subject: itemLabel, references: [record.id],
        operator: operatorFor('InventoryAdjustment', record.id, day)
      };
      const unit = item?.unit ?? 'units';
      const damageThreshold = item && Number.isFinite(item.minStock) && item.minStock > 0
        ? Math.max(10, Math.ceil(item.minStock / 4)) : undefined;
      const explicitLoss = record.severity === 'Total Loss' || (record.type === 'damage' && record.severity === 'Severe');
      const isDamage = record.type === 'damage' || record.disposition === 'Scrapped';
      if (isDamage && (explicitLoss || (damageThreshold !== undefined && quantity >= damageThreshold))) {
        results.push(makeRiskAlert('stock_damage', {
          ...common,
          severity: explicitLoss || (damageThreshold !== undefined && quantity >= damageThreshold * 2) ? 'high' : 'medium',
          observed: [`${number.format(quantity)} ${unit} removed`, record.disposition, record.severity].filter(Boolean).join(' · '),
          comparison: explicitLoss ? 'Recorded as severe damage or total loss' : `At least ${number.format(damageThreshold ?? 10)} ${unit} (25% of minimum stock, with a 10-unit floor)`,
          explanation: 'Review the reason and disposal record for this recorded damage or write-off.'
        }, [record.itemId, record.warehouseId, quantity, record.type, record.disposition ?? '', record.severity ?? '', damageThreshold ?? '']));
      } else {
        const history = historicalMedian(group, index, day, other =>
          other.record.type === record.type ? Math.abs(other.record.quantity) : undefined
        );
        if (history) {
          const threshold = Math.max(10, history.typical * 3);
          if (quantity >= threshold) {
            results.push(makeRiskAlert('stock_reduction', {
              ...common,
              severity: quantity >= threshold * 2 ? 'high' : 'medium',
              observed: `${number.format(quantity)} ${unit} removed`,
              comparison: `Median ${number.format(history.typical)} ${unit} across ${history.count} prior comparable adjustments. Trigger at ${number.format(threshold)} ${unit}.`,
              explanation: 'The reduction is at least three times the recent median for this item, warehouse and adjustment type, and meets the minimum size.'
            }, [record.itemId, record.warehouseId, record.type, quantity, history.typical, history.count]));
          }
        }
      }

      const repeatFloor = Clock.offsetDaysString(1 - REPEAT_DAYS, day);
      while (group[repeatStart].day < repeatFloor) repeatStart++;
      if (day < repeatNextEligible || index - repeatStart + 1 < 3) return;
      const episode = group.slice(repeatStart, index + 1);
      const removed = episode.reduce((total, entry) => total - entry.record.quantity, 0);
      results.push(makeRiskAlert('repeated_reductions', {
        ...common,
        severity: 'medium',
        references: episode.map(entry => entry.record.id),
        observed: `${episode.length} reductions · ${number.format(removed)} ${unit} removed`,
        comparison: `Three negative adjustments within ${REPEAT_DAYS} calendar days at the same warehouse`,
        explanation: 'The concentration warrants review together. Repetition alone does not establish a problem.'
      }, [record.itemId, record.warehouseId, ...episode.flatMap(entry => [entry.day, entry.record.quantity, entry.record.type])]));
      repeatNextEligible = Clock.offsetDaysString(REPEAT_DAYS, day);
    });
  }
  return results;
}

function buildReceiptRates(
  purchases: readonly DailyRecord<PurchaseOrder>[],
  receipts: ReturnType<typeof purchaseReceiptEvidence>,
  today: string
): Map<string, ReceiptRate[]> {
  const records = purchases.flatMap(({ day, record }) => {
    if (record.status !== 'received' && record.status !== 'partially_received') return [];
    const suppliedDay = dayOf(record.receivedDate);
    const auditedDays = receipts.get(record.id)?.days ?? [];
    return record.items.flatMap((line, index) => {
      // The existing goods-receipt workflow records only the first PO line.
      const receiptDays = new Set(index === 0 ? auditedDays : []);
      if (suppliedDay) receiptDays.add(suppliedDay);
      const confirmedQuantity = line.receivedQuantity ??
        (suppliedDay && record.status === 'received' ? line.quantity : 0);
      return line.itemId && Number.isFinite(confirmedQuantity) && confirmedQuantity > 0 &&
        Number.isFinite(line.rate) && line.rate > 0
        ? [...receiptDays].filter(receiptDay => receiptDay >= day && receiptDay <= today)
          .map(receiptDay => ({ id: record.id, itemId: line.itemId, day: receiptDay, rate: line.rate }))
        : [];
    });
  });
  const groups = groupBy(records.sort(byDateAndId), record => record.itemId);
  return groups;
}

function latestKnownCost(records: readonly ReceiptRate[], saleDay: string): ReceiptRate | undefined {
  let left = 0;
  let right = records.length;
  while (left < right) {
    const mid = Math.floor((left + right) / 2);
    if (records[mid].day < saleDay) left = mid + 1;
    else right = mid;
  }
  const latest = records[left - 1];
  if (!latest) return undefined;
  for (let i = left - 2; i >= 0 && records[i].day === latest.day; i--) {
    if (records[i].rate !== latest.rate) return undefined;
  }
  return latest;
}

function salesRates(sales: readonly SalesOrder[], today: string): SalesRate[] {
  return uniqueRecords(sales).flatMap(sale => {
    const day = dayOf(sale.date);
    if (!day || day > today || sale.status === 'cancelled') return [];
    const rawCompletion = sale.shippedAt || sale.deliveredAt || sale.date;
    const completion = sale.status === 'shipped' || sale.status === 'delivered' ? dayOf(rawCompletion) : undefined;
    const completedDay = completion && completion >= day && completion <= today ? completion : undefined;
    const items = groupBy(sale.items, line => line.itemId);
    return [...items].flatMap(([itemId, lines]) => {
      if (!itemId || lines.some(line =>
        !Number.isFinite(line.quantity) || line.quantity <= 0 || !Number.isFinite(line.rate) || line.rate < 0
      )) return [];
      const quantity = lines.reduce((sum, line) => sum + line.quantity, 0);
      const rate = lines.reduce((sum, line) => sum + line.quantity * line.rate, 0) / quantity;
      return Number.isFinite(quantity) && Number.isFinite(rate)
        ? [{ id: sale.id, itemId, day, completedDay, rate, quantity }] : [];
    });
  }).sort(byDateAndId);
}

function buildSales(
  sales: readonly SalesOrder[],
  today: string,
  items: ReadonlyMap<string, InventoryItem>,
  receipts: ReadonlyMap<string, ReceiptRate[]>,
  operatorFor: ReturnType<typeof taskAudit>['operatorFor']
): RiskAlert[] {
  const results: RiskAlert[] = [];
  const byItem = groupBy(salesRates(sales, today), sale => sale.itemId);
  for (const itemSales of byItem.values()) itemSales.forEach((sale, index) => {
    const { day, id, itemId, rate, quantity } = sale;
    const subject = items.get(itemId)?.name ?? itemId;
    const operator = operatorFor('SalesOrder', id, day);
    const observed = `${formatCurrency(rate)} per unit across ${number.format(quantity)} sold`;
    const history = historicalMedian(itemSales, index, day, other =>
      other.completedDay && other.completedDay < day && other.rate > 0 ? other.rate : undefined
    );
    const deviation = history ? (history.typical - rate) / history.typical : 0;
    const cost = latestKnownCost(receipts.get(itemId) ?? [], day);
    if (cost && Math.round((cost.rate - rate) * 100) >= 1) {
      const lossRatio = (cost.rate - rate) / cost.rate;
      results.push(makeRiskAlert('below_cost', {
        date: day, subject, references: [id, cost.id], operator, observed,
        severity: lossRatio >= 0.2 ? 'high' : 'medium',
        comparison: `${formatCurrency(cost.rate)} per unit in the latest unambiguous prior receipt (${cost.day})`,
        explanation: `The sale rate is ${number.format(lossRatio * 100)}% below the recorded purchase rate before tax. This receipt rate is a cost proxy, not exact profit.${history && deviation >= 0.25 ? ` The sale is also ${number.format(deviation * 100)}% below the recent same-item median of ${formatCurrency(history.typical)}.` : ''}`
      }, [itemId, rate, quantity, cost.day, cost.rate, history?.typical ?? '', history?.count ?? '']));
      return;
    }
    if (history && deviation >= 0.25) {
      results.push(makeRiskAlert('sales_price', {
        date: day, subject, references: [id], operator, observed,
        severity: deviation >= 0.5 ? 'high' : 'medium',
        comparison: `Median ${formatCurrency(history.typical)} across ${history.count} comparable prior completed orders. Trigger at 25% below the median.`,
        explanation: `The rate is ${number.format(deviation * 100)}% below the historical median. This is an implied price reduction, not a recorded discount.`
      }, [itemId, rate, quantity, history.typical, history.count]));
    }
  });
  return results;
}

function buildInvoices(
  invoices: readonly Invoice[],
  today: string,
  operatorFor: ReturnType<typeof taskAudit>['operatorFor']
): RiskAlert[] {
  const active = uniqueRecords(invoices).flatMap(record => {
    const day = dayOf(record.date);
    if (!day || day > today || !record.orderId || record.status === 'draft' || record.status === 'void') return [];
    return [{ id: record.id, day, record }];
  }).sort(byDateAndId);
  const groups = groupBy(active, entry => JSON.stringify([entry.record.orderType, entry.record.orderId]));
  return [...groups.values()].flatMap(group => {
    if (group.length < 2) return [];
    const latest = group[group.length - 1];
    const { orderId, orderType } = latest.record;
    const references = group.map(entry => entry.id);
    const totals = group.flatMap(entry => Number.isFinite(entry.record.totalAmount)
      ? [`${entry.id}: ${formatCurrency(entry.record.totalAmount)}`] : []);
    return [makeRiskAlert('duplicate_invoice', {
      date: latest.day, references, severity: 'high',
      subject: `${orderType === 'sales' ? 'Sales' : 'Purchase'} order ${orderId}`,
      observed: `${group.length} active invoices${totals.length ? ` · ${totals.join(' · ')}` : ''}`,
      comparison: 'Normally one active invoice per recorded sales or purchase order',
      explanation: 'These invoice IDs reference the same order. Confirm whether separate invoices were intentional before making changes.',
      operator: operatorFor('Invoice', latest.id, latest.day)
    }, [orderType, orderId, ...group.flatMap(entry => [entry.day, String(entry.record.totalAmount)])])];
  });
}

function buildLatePurchases(
  purchases: readonly DailyRecord<PurchaseOrder>[],
  today: string,
  suppliers: readonly Supplier[],
  operatorFor: ReturnType<typeof taskAudit>['operatorFor']
): RiskAlert[] {
  const supplierNames = new Map(suppliers.map(supplier => [supplier.id, supplier.name]));
  return purchases.flatMap(({ day, record }) => {
    if (record.status !== 'pending' && record.status !== 'partially_received') return [];
    const expected = dayOf(record.expectedDate);
    if (!expected || expected < day) return [];
    const starts = Clock.offsetDaysString(14, expected);
    if (today < starts) return [];
    const severe = Clock.offsetDaysString(30, expected);
    const severity = today >= severe ? 'medium' : 'low';
    return [makeRiskAlert('late_purchase', {
      date: starts, references: [record.id], severity,
      subject: supplierNames.get(record.supplierId) ?? 'Purchase order',
      observed: `Expected ${expected} · ${record.status === 'pending' ? 'Pending' : 'Partially received'}`,
      comparison: 'Still open 14 calendar days after the recorded expected date; medium severity after 30 days',
      explanation: 'The order remains open past the recorded delivery date. Confirm the delivery status or expected date.',
      operator: operatorFor('PurchaseOrder', record.id, day)
    }, [record.supplierId, day, expected, record.status, severity])];
  });
}

export function detectRiskAlerts(input: RiskInput): RiskAlert[] {
  const today = Clock.formatDate(input.now);
  if (!today) return [];
  const items = new Map(input.inventory.map(item => [item.id, item]));
  const { operatorFor } = taskAudit(input.auditLogs);
  const receipts = purchaseReceiptEvidence(input.auditLogs);
  const purchases = uniqueRecords(input.purchaseOrders).flatMap(record => {
    const day = dayOf(record.date);
    return day && day <= today ? [{ day, record }] : [];
  });
  return [
    ...buildAdjustments(input.adjustments, today, items, operatorFor),
    ...buildSales(input.salesOrders, today, items, buildReceiptRates(purchases, receipts, today), operatorFor),
    ...buildInvoices(input.invoices, today, operatorFor),
    ...buildLatePurchases(purchases, today, input.suppliers, operatorFor)
  ].sort((left, right) =>
    severityRank[left.severity] - severityRank[right.severity] ||
    right.date.localeCompare(left.date) || left.id.localeCompare(right.id)
  );
}
