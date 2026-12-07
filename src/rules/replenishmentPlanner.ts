import type { AuditLog, Category, InventoryItem, PurchaseOrder, SalesOrder, Supplier } from '../types';
import { Clock } from './clock';
import { purchaseReceiptEvidence } from './purchaseReceiptEvidence';
import { DEFAULT_COVER_DAYS, hasDraftPoFor, onOrderQuantity, reorderLevel } from './reorderPo';

const DEMAND_WINDOW_DAYS = 90;
const DELIVERY_SAMPLE_MIN = 3;
const RECEIPT_WINDOW_DAYS = 365;

// Below 2^46 rupees, adjacent Number values are less than one paise apart.
// The endpoint itself is exact, so every cent through it survives JSON serialization.
export const MAX_PLANNER_PAISE = 2 ** 46 * 100;

export interface PlannerSource {
  inventory: InventoryItem[];
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  salesOrders: SalesOrder[];
  categories?: Category[];
  auditLogs?: AuditLog[];
  now: Date;
}

export interface SupplierOffer {
  supplierId: string;
  name: string;
  rate: number | null;
  priceDate: string | null;
  priceOrderId: string | null;
  leadDays: number | null;
  leadSamples: number;
  onTimeRatio: number | null;
  reliabilitySamples: number;
}

export interface ReplenishmentRow {
  item: InventoryItem;
  threshold: number;
  onOrder: number;
  dailyDemand: number | null;
  demandOrderDays: number;
  urgency: 'Stockout' | 'Urgent' | 'Reorder';
  daysOnHand: number | null;
  offers: SupplierOffer[];
  suggestedQuantity: number;
  blocked: 'Existing draft' | 'Covered by incoming stock' | null;
}

export interface PlannerDraftRequest {
  itemId: string;
  supplierId: string;
  quantity: number;
  rate: number;
  minimumQuantity: number | null;
}

export interface PlannerSelection {
  supplierId?: string;
  quantity?: string;
  minimums?: Record<string, string>;
}

export interface PlannerLine {
  row: ReplenishmentRow;
  offer: SupplierOffer | undefined;
  quantity: number;
  maximumSuggestedQuantity: number;
  minimumQuantity: number | null;
  costPaise: number;
  issue: string | null;
  budgetNote: string | null;
}

function positive(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

export function isSupportedPlannerPaise(amount: number): boolean {
  return Number.isSafeInteger(amount) && amount >= 0 && amount <= MAX_PLANNER_PAISE;
}

function decimalParts(value: number) {
  const [decimal, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = decimal.split('.');
  return { digits: BigInt(whole + fraction), scale: fraction.length - Number(exponent) };
}

export function amountPaise(quantity: number, rate: number): number {
  if (!Number.isFinite(quantity) || !Number.isFinite(rate) || quantity < 0 || rate < 0) return Infinity;
  const units = decimalParts(quantity);
  const price = decimalParts(rate);
  const product = units.digits * price.digits;
  const scale = units.scale + price.scale - 2;
  const divisor = 10n ** BigInt(Math.max(0, scale));
  const rounded = scale > 0 ? (product + divisor / 2n) / divisor : product * 10n ** BigInt(-scale);
  const amount = Number(rounded);
  return isSupportedPlannerPaise(amount) ? amount : Infinity;
}

export function parseBudget(value: string): number | null | undefined {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^(?:\d+|\d*\.\d{1,2}|\d+\.)$/.test(trimmed)) return undefined;
  const [whole, fraction = ''] = trimmed.split('.');
  const amount = Number(BigInt((whole || '0') + fraction.padEnd(2, '0')));
  return isSupportedPlannerPaise(amount) ? amount : undefined;
}

function calendarDate(value?: string): string | null {
  if (!value) return null;
  const day = Clock.formatDate(value);
  if (!day) return null;
  return Clock.offsetDaysString(0, day) === day ? day : null;
}

function uniqueOrders<T extends { id: string }>(records: T[]): T[] {
  const counts = new Map<string, number>();
  for (const record of records) counts.set(record.id, (counts.get(record.id) ?? 0) + 1);
  return records.filter(record => record.id && counts.get(record.id) === 1);
}

function demandByItem(salesOrders: SalesOrder[], today: string) {
  const byItem = new Map<string, Map<string, number>>();
  const start = Clock.offsetDaysString(1 - DEMAND_WINDOW_DAYS, today);
  for (const sale of uniqueOrders(salesOrders)) {
    if (sale.status !== 'delivered') continue;
    const day = calendarDate(sale.date);
    if (!day || day < start || day > today) continue;
    for (const line of sale.items) {
      if (!positive(line.quantity)) continue;
      const byDay = byItem.get(line.itemId) ?? new Map<string, number>();
      byDay.set(day, (byDay.get(day) ?? 0) + line.quantity);
      byItem.set(line.itemId, byDay);
    }
  }
  return byItem;
}

function categoryKey(value: unknown): string | undefined {
  if (typeof value === 'string') return value.trim() || undefined;
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value);
  return undefined;
}

function categoryLabels(categories: readonly Category[]): Map<string, string | undefined> {
  const labels = new Map<string, string | undefined>();
  for (const category of categories) {
    const key = categoryKey(category?.id);
    if (!key) continue;
    const label = typeof category.name === 'string' ? category.name.trim().toLowerCase() || undefined : undefined;
    if (!labels.has(key) || labels.get(key) === label) labels.set(key, label);
    else labels.set(key, undefined);
  }
  return labels;
}

function supplierOffers(
  item: InventoryItem,
  suppliers: Supplier[],
  receipts: PurchaseOrder[],
  categoryNames: ReadonlyMap<string, string | undefined>,
  receiptEvidence: ReturnType<typeof purchaseReceiptEvidence>,
  today: string,
  daysOnHand: number | null
): SupplierOffer[] {
  const earliest = Clock.offsetDaysString(-RECEIPT_WINDOW_DAYS, today);
  const itemReceipts = receipts.filter(order => order.items.some(line => line.itemId === item.id));
  const supplierIds = new Set(itemReceipts.map(order => order.supplierId));
  const itemCategory = categoryKey(item.categoryId);
  const itemLabel = itemCategory ? categoryNames.get(itemCategory) : undefined;
  const options = suppliers.filter(supplier => {
    if (supplierIds.has(supplier.id)) return true;
    const supplierCategory = categoryKey(supplier.category);
    if (!itemCategory || !supplierCategory) return false;
    if (supplierCategory === itemCategory) return true;
    // Numeric values and recognized IDs do not double as category labels.
    return typeof supplier.category === 'string' && !categoryNames.has(supplierCategory) &&
      supplierCategory.toLowerCase() === itemLabel;
  });
  return options.map(supplier => {
    const orders = itemReceipts.filter(order => order.supplierId === supplier.id);
    const leadDays: number[] = [];
    let deadlines = 0;
    let onTime = 0;
    let price: { rate: number; date: string; id: string } | null = null;
    for (const order of orders) {
      const ordered = calendarDate(order.date);
      if (!ordered || ordered < earliest || ordered > today) continue;
      const explicitDate = calendarDate(order.receivedDate);
      if (explicitDate && (explicitDate < ordered || explicitDate > today)) continue;
      const completionDays = [...(receiptEvidence.get(order.id)?.completionDays ?? [])]
        .filter(day => day >= ordered && day <= today);
      const actual = explicitDate ?? (completionDays.length === 1 ? completionDays[0] : null);
      const expected = calendarDate(order.expectedDate);
      if (actual) {
        const duration = Clock.diffInDays(actual, ordered);
        if (Number.isFinite(duration)) leadDays.push(duration);
        if (expected && expected >= ordered) {
          deadlines++;
          if (actual <= expected) onTime++;
        }
      }
      const lines = order.items.filter(line => line.itemId === item.id && positive(line.quantity));
      if (lines.length === 1 && positive(lines[0].rate) &&
          (!price || ordered > price.date || (ordered === price.date && order.id > price.id))) {
        price = { rate: lines[0].rate, date: ordered, id: order.id };
      }
    }
    leadDays.sort((a, b) => a - b);
    const middle = Math.floor(leadDays.length / 2);
    const median = leadDays.length < DELIVERY_SAMPLE_MIN
      ? null : Math.ceil((leadDays[Math.floor((leadDays.length - 1) / 2)] + leadDays[middle]) / 2);
    return {
      supplierId: supplier.id,
      name: supplier.name,
      rate: price?.rate ?? null,
      priceDate: price?.date ?? null,
      priceOrderId: price?.id ?? null,
      leadDays: median,
      leadSamples: leadDays.length,
      onTimeRatio: deadlines >= DELIVERY_SAMPLE_MIN ? onTime / deadlines : null,
      reliabilitySamples: deadlines
    };
  }).sort((a, b) => compareOffers(a, b, daysOnHand));
}

function timingRank(offer: SupplierOffer, daysOnHand: number | null): number {
  if (offer.leadDays === null || daysOnHand === null) return 1;
  return offer.leadDays <= daysOnHand ? 0 : 2;
}

function compareOffers(a: SupplierOffer, b: SupplierOffer, daysOnHand: number | null): number {
  if ((a.rate === null) !== (b.rate === null)) return a.rate === null ? 1 : -1;
  const timing = timingRank(a, daysOnHand) - timingRank(b, daysOnHand);
  if (timing !== 0) return timing;
  if (timingRank(a, daysOnHand) === 2 && a.leadDays !== b.leadDays) {
    return (a.leadDays ?? Infinity) - (b.leadDays ?? Infinity);
  }
  const reliabilityRank = (offer: SupplierOffer) =>
    offer.onTimeRatio === null ? 1 : Number(offer.onTimeRatio < 0.8) * 2;
  return reliabilityRank(a) - reliabilityRank(b) ||
    (a.rate ?? 0) - (b.rate ?? 0) ||
    (b.onTimeRatio ?? -1) - (a.onTimeRatio ?? -1) ||
    a.name.localeCompare(b.name) || a.supplierId.localeCompare(b.supplierId);
}

function quantityFor(row: ReplenishmentRow, offer?: SupplierOffer): number {
  if (row.blocked) return 0;
  const planningLead = offer?.leadDays ?? (positive(row.item.leadTime) ? row.item.leadTime : 0);
  const demandTarget = row.dailyDemand === null ? 0
    : row.dailyDemand * (DEFAULT_COVER_DAYS + planningLead) + Math.max(0, row.item.safetyStock || 0);
  const target = Math.max(row.threshold + 1, demandTarget);
  const amount = Math.max(0, Math.ceil(target - row.item.currentStock - row.onOrder));
  return Number.isSafeInteger(amount) ? amount : 0;
}

export function buildReplenishmentRows(source: PlannerSource): ReplenishmentRow[] {
  const today = Clock.formatDate(source.now);
  if (!today) return [];
  const sales = demandByItem(source.salesOrders, today);
  const receipts = uniqueOrders(source.purchaseOrders).filter(order => order.status === 'received');
  const categoryNames = categoryLabels(source.categories ?? []);
  const receiptEvidence = purchaseReceiptEvidence(source.auditLogs ?? []);
  const rows: ReplenishmentRow[] = [];
  for (const item of source.inventory) {
    if (!Number.isFinite(item.currentStock)) continue;
    const configuredMinimum = positive(item.minStock) ? item.minStock : 0;
    const threshold = Math.max(configuredMinimum, reorderLevel(item));
    if (!Number.isFinite(threshold) || item.currentStock > threshold) continue;
    const byDay = sales.get(item.id) ?? new Map<string, number>();
    const dates = [...byDay.keys()].sort();
    const span = dates.length ? Clock.diffInDays(dates[dates.length - 1], dates[0]) : 0;
    const observedSpan = dates.length ? Clock.diffInDays(today, dates[0]) + 1 : 0;
    const rawDemand = dates.length >= 4 && span >= 21 && observedSpan > 0
      ? [...byDay.values()].reduce((sum, quantity) => sum + quantity, 0) / observedSpan : null;
    const dailyDemand = rawDemand !== null && positive(rawDemand) ? rawDemand : null;
    const daysOnHand = dailyDemand === null ? null : Math.max(0, item.currentStock) / dailyDemand;
    const offers = supplierOffers(item, source.suppliers, receipts, categoryNames, receiptEvidence, today, daysOnHand);
    const incoming = onOrderQuantity(item.id, source.purchaseOrders);
    const row: ReplenishmentRow = {
      item, threshold, onOrder: incoming, dailyDemand, demandOrderDays: dates.length, daysOnHand, offers,
      urgency: item.currentStock <= 0 ? 'Stockout'
        : ((daysOnHand !== null && daysOnHand <= 7) || item.currentStock <= threshold / 2) ? 'Urgent' : 'Reorder',
      suggestedQuantity: 0,
      blocked: hasDraftPoFor(item.id, source.purchaseOrders) ? 'Existing draft' : null
    };
    row.suggestedQuantity = quantityFor(row, offers[0]);
    if (!row.blocked && row.suggestedQuantity === 0) row.blocked = 'Covered by incoming stock';
    rows.push(row);
  }
  const priority = { Stockout: 0, Urgent: 1, Reorder: 2 };
  return rows.sort((a, b) => priority[a.urgency] - priority[b.urgency] ||
    (a.daysOnHand ?? Infinity) - (b.daysOnHand ?? Infinity) ||
    (a.item.currentStock / Math.max(a.threshold, 1)) - (b.item.currentStock / Math.max(b.threshold, 1)) ||
    a.item.id.localeCompare(b.item.id));
}

function wholeQuantity(text: string): number | null {
  if (!/^\d+$/.test(text)) return null;
  const parsed = Number(text);
  return Number.isSafeInteger(parsed) ? parsed : null;
}

function affordableQuantity(quantity: number, rate: number, budget: number): number {
  let lower = 0;
  let upper = quantity;
  while (lower < upper) {
    const mid = lower + Math.ceil((upper - lower) / 2);
    if (amountPaise(mid, rate) <= budget) lower = mid;
    else upper = mid - 1;
  }
  return lower;
}

export function planReplenishment(
  rows: ReplenishmentRow[],
  selections: Record<string, PlannerSelection>,
  budgetPaise: number | null | undefined
) {
  let remaining = budgetPaise ?? Infinity;
  const lines: PlannerLine[] = rows.map(row => {
    const selected = Object.hasOwn(selections, row.item.id) ? selections[row.item.id] : undefined;
    const offer = selected?.supplierId
      ? row.offers.find(option => option.supplierId === selected.supplierId) : row.offers[0];
    const rawMinimum = offer && selected?.minimums && Object.hasOwn(selected.minimums, offer.supplierId)
      ? selected.minimums[offer.supplierId] : '';
    const minimumQuantity = rawMinimum ? wholeQuantity(rawMinimum) : null;
    const preferred = Math.max(quantityFor(row, offer), minimumQuantity ?? 0);
    const editedQuantity = selected?.quantity === undefined ? null : wholeQuantity(selected.quantity);
    const minimumInvalid = Boolean(rawMinimum && (!minimumQuantity || minimumQuantity < 1));
    let quantity = selected?.quantity === undefined ? preferred : (editedQuantity ?? 0);
    let issue: string | null = minimumInvalid ? 'Enter a positive whole-number MOQ.'
      : selected?.quantity !== undefined && editedQuantity === null ? 'Enter a nonnegative whole-number quantity.' : null;
    let budgetNote: string | null = null;
    if (row.blocked) quantity = 0;
    if (!row.blocked && !issue && quantity > 0 && (minimumQuantity ?? 0) > quantity) {
      issue = 'Quantity is below the entered minimum.';
    }
    if (!row.blocked && !issue && quantity > 0 && (offer?.rate === null || offer?.rate === undefined)) {
      issue = 'No usable received-order price for this supplier.';
    }
    if (!row.blocked && !issue && selected?.quantity === undefined && offer?.rate && Number.isFinite(remaining)) {
      const affordable = affordableQuantity(quantity, offer.rate, Math.max(0, remaining));
      if (affordable < quantity) {
        quantity = affordable >= (minimumQuantity ?? 1) ? affordable : 0;
        budgetNote = quantity > 0 ? 'Quantity reduced to fit the budget.' : 'Excluded by the remaining budget or MOQ.';
      }
    }
    const plannedCost = amountPaise(quantity, offer?.rate ?? 0);
    if (!Number.isFinite(plannedCost)) issue = 'This line exceeds the planner currency limit.';
    const costPaise = issue ? 0 : plannedCost;
    remaining -= costPaise;
    return { row, offer, quantity, maximumSuggestedQuantity: preferred, minimumQuantity, costPaise, issue, budgetNote };
  });
  const groups = new Map<string, { supplier: SupplierOffer; lines: PlannerLine[]; totalPaise: number }>();
  const requests: PlannerDraftRequest[] = [];
  let totalPaise = 0;
  for (const line of lines) {
    const offer = line.offer;
    if (line.issue || !line.quantity || !offer?.rate || line.row.blocked) continue;
    const group = groups.get(offer.supplierId) ?? { supplier: offer, lines: [], totalPaise: 0 };
    group.lines.push(line);
    group.totalPaise += line.costPaise;
    groups.set(offer.supplierId, group);
    totalPaise += line.costPaise;
    requests.push({
      itemId: line.row.item.id, supplierId: offer.supplierId, quantity: line.quantity,
      rate: offer.rate, minimumQuantity: line.minimumQuantity
    });
  }
  const overCurrencyLimit = !isSupportedPlannerPaise(totalPaise);
  return {
    lines, groups: [...groups.values()], requests, totalPaise, overCurrencyLimit,
    overBudget: budgetPaise !== null && budgetPaise !== undefined && totalPaise > budgetPaise,
    hasErrors: budgetPaise === undefined || (budgetPaise !== null && !isSupportedPlannerPaise(budgetPaise)) ||
      overCurrencyLimit ||
      lines.some(line => Boolean(line.issue && line.issue !== 'No usable received-order price for this supplier.'))
  };
}

export function validatePlannerDrafts(
  requests: PlannerDraftRequest[],
  budgetPaise: number | null,
  source: PlannerSource
): boolean {
  if (!requests.length || (budgetPaise !== null && !isSupportedPlannerPaise(budgetPaise))) return false;
  const rows = new Map(buildReplenishmentRows(source).map(row => [row.item.id, row]));
  const seen = new Set<string>();
  let total = 0;
  for (const request of requests) {
    const row = rows.get(request.itemId);
    const offer = row?.offers.find(candidate => candidate.supplierId === request.supplierId);
    if (!row || row.blocked || seen.has(request.itemId) || !offer || offer.rate !== request.rate ||
        !positive(request.rate) || !Number.isSafeInteger(request.quantity) || request.quantity < 1) return false;
    if (request.minimumQuantity !== null && (!Number.isSafeInteger(request.minimumQuantity) ||
        request.minimumQuantity < 1 || request.quantity < request.minimumQuantity)) return false;
    total += amountPaise(request.quantity, request.rate);
    if (!isSupportedPlannerPaise(total) || (budgetPaise !== null && total > budgetPaise)) return false;
    seen.add(request.itemId);
  }
  return true;
}
