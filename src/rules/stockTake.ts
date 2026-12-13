import type { BackupSnapshot, PersistedStoreData } from '../persistence/snapshot';
import type { ApprovalPostingContext } from '../services/approvalEngine';
import type { InventoryAdjustment, InventoryItem } from '../types';
import { approvalBinding, approvalObject, isApprovalId, type ApprovalValue } from './approvalWorkflow';
import { Clock } from './clock';
import { sha256Hex } from './einvoice';
import { compareText, isStockDate, positiveQuantityUnits, quantityFromUnits, quantityUnits, type StockItem } from '../stock/model';

export const STOCK_TAKE_KIND = 'stock-take';
const MAX_LINES = 100;
const MAX_COUNTS = 10;

export interface StockTakeLine {
  itemId: string;
  warehouseId: string;
  batchId?: string;
  expected: number;
  counts: number[];
}

export interface StockTakeScope {
  itemId: string;
  warehouseId: string;
  baseline: string;
  unbatchedConfirmed: boolean;
  lines: StockTakeLine[];
}

export interface StockTakePayload {
  version: 1;
  scopes: StockTakeScope[];
}

export interface StockTakePostedLine extends StockTakeLine {
  counted: number;
  variance: number;
  adjustmentId?: string;
}

export interface StockTakeRecord {
  id: string;
  operationId: string;
  requestId: string;
  postedAt: string;
  postedBy: string;
  lines: StockTakePostedLine[];
}

export interface StockTakePostingResult {
  changes: Partial<Pick<PersistedStoreData, 'inventory' | 'stockLevels' | 'batches' | 'adjustments'>> & {
    stockTakes: StockTakeRecord[];
  };
  effectIds: string[];
}

function requireCount(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function unique<T extends { id: string }>(rows: readonly T[], id: string, label: string): T {
  const matches = rows.filter(row => row.id === id);
  requireCount(matches.length === 1, 'Missing or ambiguous ' + label + ' ' + id + '.');
  return matches[0];
}

const byId = <T extends { id: string }>(a: T, b: T) => compareText(a.id, b.id);
const scopeKey = (itemId: string, warehouseId: string) => JSON.stringify([itemId, warehouseId]);
const positionKey = (row: StockTakeLine) => JSON.stringify([row.itemId, row.warehouseId, row.batchId ?? null]);
const measurableCodes = new Set(['GMS', 'KGS', 'LTR', 'MLT', 'MTR', 'CMS', 'SQM', 'CBM']);
const measurableUnits = new Set(['g', 'gm', 'kg', 'l', 'ml', 'm', 'cm', 'sqm', 'cbm', 'meter', 'meters', 'metre', 'metres', 'litre', 'litres', 'kilogram', 'kilograms']);
const knownCountUnits = new Set(['pcs', 'pc', 'nos', 'no', 'piece', 'pieces', 'pack', 'packs', 'box', 'boxes', 'each', 'units']);
const knownCountCodes = new Set(['PCS', 'NOS', 'PAC', 'BOX', 'UNT']);

function policyFor(item: InventoryItem): StockItem {
  const unit = item.unit.trim().toLowerCase();
  const code = item.uqc?.trim().toUpperCase();
  requireCount(unit.length, 'The catalog item has no valid unit.');
  const measured = measurableUnits.has(unit) || (!!code && measurableCodes.has(code));
  const indivisible = knownCountUnits.has(unit) || (!!code && knownCountCodes.has(code));
  requireCount(!(measured && indivisible), 'The catalog unit and unit code conflict. Reconcile the item before counting.');
  return { id: item.id, unit: item.unit, quantityPolicy: { kind: measured ? 'measurable' : 'indivisible', decimalPlaces: measured ? 3 : 0 } };
}

function addUnits(total: number, amount: number): number {
  const result = total + amount;
  requireCount(Number.isSafeInteger(result), 'The count exceeds safe quantity precision.');
  return result;
}

function captureStock(data: PersistedStoreData, itemId: string, warehouseId: string) {
  requireCount(isApprovalId(itemId) && isApprovalId(warehouseId), 'Item or warehouse ID cannot be used in an approval request.');
  const item = unique(data.inventory, itemId, 'item');
  unique(data.warehouses, warehouseId, 'warehouse');
  const policy = policyFor(item);
  const toUnits = (quantity: number) => positiveQuantityUnits(quantity, policy, true);
  const levels = data.stockLevels.filter(row => row.itemId === itemId).sort((a, b) => compareText(a.warehouseId, b.warehouseId));
  const batchRows = data.batches.filter(row => row.itemId === itemId).sort(byId);
  const levelMap = new Map(levels.map(row => [row.warehouseId, row]));
  requireCount(levelMap.size === levels.length, 'Duplicate warehouse balances must be reconciled before counting.');
  for (const row of levels) unique(data.warehouses, row.warehouseId, 'warehouse');
  requireCount(levels.reduce((sum, row) => addUnits(sum, toUnits(row.quantity)), 0) === toUnits(item.currentStock),
    'Item and warehouse balances disagree. Reconcile them before counting.');
  const level = levelMap.get(warehouseId);
  requireCount(level, 'The selected warehouse has no recorded balance for this item.');
  requireCount(!data.transfers.some(row => row.itemId === itemId && row.status === 'transit' &&
    (row.sourceWarehouseId === warehouseId || row.destWarehouseId === warehouseId)),
  'An in-transit transfer affects this location. Verify receipt or reconcile it before counting.');

  const batchTotals = new Map<string, number>();
  for (const batch of batchRows) {
    requireCount(isApprovalId(batch.id), 'A batch ID cannot be used in an approval request.');
    unique(data.batches, batch.id, 'batch');
    requireCount(levelMap.has(batch.warehouseId), 'A recorded batch has no warehouse balance. Reconcile it before counting.');
    requireCount(isStockDate(batch.manufactureDate) && isStockDate(batch.expiryDate) && batch.expiryDate >= batch.manufactureDate,
      'A recorded batch has invalid manufacture or expiry dates.');
    batchTotals.set(batch.warehouseId, addUnits(batchTotals.get(batch.warehouseId) ?? 0, toUnits(batch.quantity)));
  }
  for (const [locationId, units] of batchTotals) {
    requireCount(units === toUnits(levelMap.get(locationId)!.quantity),
      'Batch and warehouse quantities disagree. Verify lot coverage before counting.');
  }

  const batchIds = new Set(batchRows.map(row => row.id));
  const evidence = approvalBinding({
    item: [item.id, item.unit, item.uqc ?? '', item.currentStock],
    levels: levels.map(row => [row.warehouseId, row.quantity]),
    batches: batchRows.map(row => [row.id, row.warehouseId, row.batchNumber, row.manufactureDate, row.expiryDate, !!row.recalled, row.quantity]),
    adjustments: data.adjustments.filter(row => row.itemId === itemId).sort(byId)
      .map(row => [row.id, row.warehouseId, row.type, row.quantity, row.date, row.disposition ?? '']),
    transfers: data.transfers.filter(row => row.itemId === itemId).sort(byId)
      .map(row => [row.id, row.status, row.quantity, row.sourceWarehouseId, row.destWarehouseId]),
    purchases: data.purchaseOrders.filter(row => row.items.some(line => line.itemId === itemId)).sort(byId)
      .map(row => [row.id, row.status, row.items.filter(line => line.itemId === itemId).map(line => [line.quantity, line.receivedQuantity ?? null])]),
    sales: data.salesOrders.filter(row => row.items.some(line => line.itemId === itemId)).sort(byId)
      .map(row => [row.id, row.status, row.items.filter(line => line.itemId === itemId).map(line => line.quantity)]),
    production: data.orders.filter(row => row.items.some(line => line.itemId === itemId)).sort(byId)
      .map(row => [row.id, row.status, row.items.filter(line => line.itemId === itemId).map(line => [line.plannedQty, line.actualQty ?? null])]),
    approvedPostings: (data.approvalWorkflow?.events ?? []).filter(event => event.command.action === 'post')
      .map(event => event.command.commandId),
    audit: data.auditLogs.filter(row =>
      (row.entityType === 'InventoryItem' && row.entityId === itemId) ||
      (row.entityType === 'Batch' && batchIds.has(row.entityId))).sort(byId).map(row => [row.id, row.action, row.details, row.timestamp])
  });
  const batches = batchRows.filter(row => row.warehouseId === warehouseId);
  return { policy, evidence, baseline: 'sha256:' + sha256Hex(evidence), batches, level };
}

function stockPositions(stock: ReturnType<typeof captureStock>, itemId: string, warehouseId: string): StockTakeLine[] {
  return stock.batches.length
    ? stock.batches.map(batch => ({ itemId, warehouseId, batchId: batch.id, expected: batch.quantity, counts: [] }))
    : [{ itemId, warehouseId, expected: stock.level.quantity, counts: [] }];
}

export function captureStockTakeScope(snapshot: BackupSnapshot, itemId: string, warehouseId: string, confirmedUnbatched: boolean): StockTakeScope {
  const stock = captureStock(snapshot.data, itemId, warehouseId);
  requireCount(stock.batches.length || confirmedUnbatched, 'Verify that the selected location is intentionally unbatched before counting.');
  return {
    itemId, warehouseId, baseline: stock.baseline, unbatchedConfirmed: !stock.batches.length && confirmedUnbatched,
    lines: stockPositions(stock, itemId, warehouseId)
  };
}

function sameKeys(record: Record<string, unknown>, keys: string[]) {
  return Object.keys(record).length === keys.length && keys.every(key => Object.hasOwn(record, key));
}

export function parseStockTakePayload(value: unknown): StockTakePayload {
  requireCount(approvalObject(value) && sameKeys(value, ['version', 'scopes']) && value.version === 1 &&
    Array.isArray(value.scopes) && value.scopes.length, 'Stock take requires one or more count scopes.');
  const seen = new Set<string>();
  let totalLines = 0;
  for (const scope of value.scopes) {
    requireCount(approvalObject(scope) && sameKeys(scope, ['itemId', 'warehouseId', 'baseline', 'unbatchedConfirmed', 'lines']) &&
      isApprovalId(scope.itemId) && isApprovalId(scope.warehouseId) && typeof scope.baseline === 'string' && scope.baseline.length &&
      typeof scope.unbatchedConfirmed === 'boolean' && Array.isArray(scope.lines) && scope.lines.length, 'Invalid stock take scope.');
    const key = scopeKey(scope.itemId, scope.warehouseId);
    requireCount(!seen.has(key), 'A stock take cannot count the same item and warehouse twice.');
    seen.add(key);
    totalLines += scope.lines.length;
    requireCount(totalLines <= MAX_LINES, 'Count no more than 100 stock positions in one approval.');
    const positions = new Set<string>();
    for (const line of scope.lines) {
      requireCount(approvalObject(line) && sameKeys(line, ['itemId', 'warehouseId', 'expected', 'counts',
        ...(Object.hasOwn(line, 'batchId') ? ['batchId'] : [])]) && line.itemId === scope.itemId && line.warehouseId === scope.warehouseId &&
        (!Object.hasOwn(line, 'batchId') || isApprovalId(line.batchId)) && typeof line.expected === 'number' &&
        Number.isFinite(line.expected) && line.expected >= 0 && Array.isArray(line.counts) && line.counts.length <= MAX_COUNTS &&
        Array.from(line.counts).every(count => typeof count === 'number' && Number.isFinite(count) && count >= 0),
      'Invalid stock count line or recount history.');
      const pos = (line.batchId as string | undefined) ?? '';
      requireCount(!positions.has(pos), 'A stock take cannot contain duplicate batch positions.');
      positions.add(pos);
    }
  }
  return value as unknown as StockTakePayload;
}

export function stockTakeApprovalValue(draft: StockTakePayload): ApprovalValue {
  return JSON.parse(approvalBinding(parseStockTakePayload(draft))) as ApprovalValue;
}

export function appendStockCount(draft: StockTakePayload, scopeIndex: number, lineIndex: number, value: number, item: InventoryItem): StockTakePayload {
  const line = draft.scopes[scopeIndex]?.lines[lineIndex];
  requireCount(line && line.itemId === item.id, 'Count position is unavailable.');
  requireCount(line.counts.length < MAX_COUNTS, 'This position already has the maximum of ten count attempts.');
  positiveQuantityUnits(value, policyFor(item), true);
  return { ...draft, scopes: draft.scopes.map((scope, i) => i !== scopeIndex ? scope :
    { ...scope, lines: scope.lines.map((entry, j) => j !== lineIndex ? entry : { ...entry, counts: [...entry.counts, value] }) }) };
}

export function stockTakeVariance(line: StockTakeLine, item?: InventoryItem): number | null {
  const count = line.counts.at(-1);
  if (count === undefined) return null;
  if (!item) return null;
  const policy = policyFor(item);
  return quantityFromUnits(quantityUnits(count, policy) - quantityUnits(line.expected, policy), policy);
}

export function planStockTakePosting(
  context: ApprovalPostingContext,
  existing: readonly StockTakeRecord[],
  now: Date = Clock.getCurrentDate()
): StockTakePostingResult {
  const { request, snapshot, operationId, actorId } = context;
  requireCount(request.kind === STOCK_TAKE_KIND && request.status === 'approved' && request.approvedRevision === request.revision,
    'Only the current approved stock take can post adjustments.');
  requireCount(isApprovalId(operationId) && operationId.length <= 100 && isApprovalId(request.id) && isApprovalId(actorId),
    'Invalid stock take posting identity.');
  requireCount(!existing.some(row => row.requestId === request.id || row.operationId === operationId),
    'This stock take already has a posted record.');
  const date = Clock.formatDate(now);
  requireCount(isStockDate(date), 'A valid business date is required.');
  const draft = parseStockTakePayload(request.payload);
  const { data } = snapshot;
  const itemTotals = new Map<string, { policy: StockItem; delta: number }>();
  const warehouseQuantities = new Map<string, number>();
  const batchQuantities = new Map<string, number>();
  const adjustments: InventoryAdjustment[] = [];
  const lines: StockTakePostedLine[] = [];

  for (const scope of draft.scopes) {
    const stock = captureStock(data, scope.itemId, scope.warehouseId);
    const { policy, evidence, baseline, batches, level } = stock;
    // Existing archived requests use the original canonical binding.
    const expectedBaseline = scope.baseline.startsWith('sha256:') ? baseline : evidence;
    requireCount(scope.baseline === expectedBaseline, 'Stock or relevant activity changed after count capture. Start a new count.');
    requireCount(batches.length ? !scope.unbatchedConfirmed : scope.unbatchedConfirmed,
      'The captured batch coverage needs explicit verification.');
    const verified = stockPositions(stock, scope.itemId, scope.warehouseId);
    requireCount(verified.length === scope.lines.length, 'The count does not cover every expected position.');
    const verifiedByPosition = new Map(verified.map(row => [positionKey(row), row.expected] as const));
    let scopeDelta = 0;
    for (const row of scope.lines) {
      requireCount(verifiedByPosition.get(positionKey(row)) === row.expected, 'A count position does not match its recorded baseline.');
      for (const reading of row.counts) positiveQuantityUnits(reading, policy, true);
      const counted = row.counts.at(-1);
      requireCount(counted !== undefined, 'An uncounted position cannot post. Record zero explicitly if the position is empty.');
      const varianceUnits = quantityUnits(counted, policy) - quantityUnits(row.expected, policy);
      const variance = quantityFromUnits(varianceUnits, policy);
      if (varianceUnits === 0) {
        lines.push({ ...row, counted, variance });
        continue;
      }
      if (row.batchId) {
        const batch = unique(batches, row.batchId, 'counted batch');
        requireCount(!batch.recalled && batch.expiryDate > date, 'Reconcile recalled or expired batch variances separately.');
        batchQuantities.set(row.batchId, counted);
      }
      const adjustmentId = 'STADJ:' + operationId + ':' + (lines.length + 1);
      requireCount(!data.adjustments.some(adj => adj.id === adjustmentId), 'A stock adjustment ID already exists for this posting.');
      adjustments.push({ id: adjustmentId, itemId: row.itemId, warehouseId: row.warehouseId, type: 'correction',
        quantity: variance, date, reason: 'Approved stock take ' + request.id });
      lines.push({ ...row, counted, variance, adjustmentId });
      scopeDelta = addUnits(scopeDelta, varianceUnits);
    }
    if (scopeDelta !== 0) {
      const quantity = quantityFromUnits(addUnits(quantityUnits(level.quantity, policy), scopeDelta), policy);
      requireCount(quantity >= 0, 'Posting would create negative warehouse stock.');
      warehouseQuantities.set(scopeKey(scope.itemId, scope.warehouseId), quantity);
      const previous = itemTotals.get(scope.itemId);
      itemTotals.set(scope.itemId, { policy, delta: addUnits(previous?.delta ?? 0, scopeDelta) });
    }
  }

  const id = 'ST:' + operationId;
  requireCount(!existing.some(row => row.id === id), 'The stock take record ID already exists.');
  const record: StockTakeRecord = { id, operationId, requestId: request.id, postedAt: now.toISOString(), postedBy: actorId, lines };
  const changes: StockTakePostingResult['changes'] = { stockTakes: [...existing, record] };
  if (adjustments.length) changes.adjustments = [...adjustments, ...data.adjustments];
  if (batchQuantities.size) changes.batches = data.batches.map(row =>
    batchQuantities.has(row.id) ? { ...row, quantity: batchQuantities.get(row.id)! } : row);
  if (warehouseQuantities.size) changes.stockLevels = data.stockLevels.map(row => {
    const quantity = warehouseQuantities.get(scopeKey(row.itemId, row.warehouseId));
    return quantity === undefined ? row : { ...row, quantity };
  });
  if ([...itemTotals.values()].some(row => row.delta !== 0)) changes.inventory = data.inventory.map(item => {
    const result = itemTotals.get(item.id);
    if (!result || !result.delta) return item;
    const quantity = quantityFromUnits(addUnits(quantityUnits(item.currentStock, result.policy), result.delta), result.policy);
    requireCount(quantity >= 0, 'Posting would create negative item stock.');
    return { ...item, currentStock: quantity };
  });
  return { changes, effectIds: [id, ...adjustments.map(row => row.id)] };
}
