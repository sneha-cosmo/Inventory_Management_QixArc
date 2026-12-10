import {
  compareText, immutableCopy, positionKey, quantityFromUnits, quantityUnits, requireStock, assertPositionKey,
  stockItemMap, validId, positiveQuantityUnits as validateQuantity,
  type StockLocation, type StockMovementEntry, type StockMovementPlan,
  type StockPosition, type ValidatedLedgerContext, type WarehouseAllocation
} from './model';
import {
  assertValidatedContext, planContextReversal, projectMovement, validatePositions, validatePlanAgainstContext
} from './ledger';
import { getWarehouseAllocationReadiness, isPhysicallyEligiblePosition } from './selectors';
export { positiveQuantityUnits as validateQuantity } from './model';
export { projectMovement, validatePositions, validateStockConservation } from './ledger';

export function planIncomingStock(kind: 'opening' | 'receipt', positions: readonly StockPosition[], context: ValidatedLedgerContext): StockMovementPlan {
  assertValidatedContext(context);
  const items = context.manifest.items;
  validatePositions(positions, items);
  const plan: StockMovementPlan = { kind, entries: positions.map(({ quantity, ...position }) => ({ position, delta: quantity })) };
  validatePlanAgainstContext(context, plan);
  return immutableCopy(plan);
}

export function planBatchRecall(context: ValidatedLedgerContext, batchId: string): StockMovementPlan {
  assertValidatedContext(context);
  const batch = context.batches.find(b => b.batchId === batchId);
  requireStock(batch, 'unknown_batch', 'Recall requires a known historical batch.');
  const plan: StockMovementPlan = { kind: 'batch_recall', entries: [], batchStatus: { batchId, itemId: batch.itemId, status: 'recalled' } };
  validatePlanAgainstContext(context, plan);
  return immutableCopy(plan);
}

/** Explicit warehouse, eligible batches first, then verified unbatched stock. */
export function allocateWarehouseStock(
  context: ValidatedLedgerContext, itemId: string,
  warehouseId: string, quantity: number, businessDate: string
): WarehouseAllocation {
  assertValidatedContext(context);
  const items = context.manifest.items;
  requireStock(validId(warehouseId), 'warehouse_required', 'Select a warehouse explicitly.');
  const item = stockItemMap(items).get(itemId);
  requireStock(item, 'unknown_item', 'Unknown item.');
  let remaining = validateQuantity(quantity, item);
  const readiness = getWarehouseAllocationReadiness(context, item, warehouseId, businessDate);
  requireStock(readiness.blockers.length === 0, 'unknown_manufacture_date', 'Verify batch manufacturing dates before FIFO allocation.');
  requireStock(remaining <= quantityUnits(readiness.executableQuantity, item), 'insufficient_stock', 'Selected warehouse has insufficient executable stock.');
  const candidates = context.positions.filter(p => p.itemId === itemId && p.location.kind === 'warehouse' &&
    p.location.warehouseId === warehouseId && isPhysicallyEligiblePosition(p, businessDate));
  const sorted = [...candidates].sort((a, b) => {
    if ((a.batchId === null) !== (b.batchId === null)) return a.batchId === null ? 1 : -1;
    return compareText(a.manufactureDate ?? '', b.manufactureDate ?? '') ||
      compareText(a.batchId ?? '', b.batchId ?? '') || compareText(positionKey(a), positionKey(b));
  });
  const positions: StockPosition[] = [];
  for (const p of sorted) {
    if (remaining === 0) break;
    const units = Math.min(remaining, quantityUnits(p.quantity, item));
    positions.push({ ...p, quantity: quantityFromUnits(units, item) });
    remaining -= units;
  }
  requireStock(remaining === 0, 'insufficient_stock', 'Selected warehouse has insufficient eligible stock.');
  return immutableCopy({ itemId, warehouseId, quantity, positions });
}

export function planStockIssue(
  context: ValidatedLedgerContext, itemId: string,
  warehouseId: string, quantity: number, businessDate: string
): StockMovementPlan {
  const allocation = allocateWarehouseStock(context, itemId, warehouseId, quantity, businessDate);
  const plan: StockMovementPlan = { kind: 'issue', entries: allocation.positions.map(({ quantity: q, ...position }) => ({ position, delta: -q })) };
  projectMovement(context.positions, plan, context.manifest.items);
  return immutableCopy(plan);
}

/** Generic paired movement foundation, not a transfer workflow integration. */
export function planRelocation(
  context: ValidatedLedgerContext, allocations: readonly StockPosition[], destination: StockLocation
): StockMovementPlan {
  assertValidatedContext(context);
  const items = context.manifest.items;
  validatePositions(allocations, items);
  const entries = new Map<string, StockMovementEntry>();
  const catalog = stockItemMap(items);
  const sources = new Map(context.positions.map(p => [positionKey(p), p]));
  // Validate the original request before any debit/credit cancellation can hide it.
  for (const allocation of allocations) {
    const sourceKey = positionKey(allocation);
    const target = { ...allocation, location: destination };
    assertPositionKey(target, catalog);
    requireStock(sourceKey !== positionKey(target), 'same_location', 'Relocation source must differ from destination.');
    const source = sources.get(sourceKey);
    requireStock(source, 'missing_source', 'Requested source position does not exist.');
    const item = catalog.get(allocation.itemId)!;
    requireStock(quantityUnits(allocation.quantity, item) <= quantityUnits(source.quantity, item),
      'insufficient_stock', 'Insufficient stock for the requested source allocation.');
  }
  const add = (entry: StockMovementEntry) => {
    const key = positionKey(entry.position);
    const item = catalog.get(entry.position.itemId)!;
    const units = quantityUnits(entries.get(key)?.delta ?? 0, item) + quantityUnits(entry.delta, item);
    if (units === 0) entries.delete(key);
    else entries.set(key, { position: entry.position, delta: quantityFromUnits(units, item) });
  };
  for (const { quantity, ...position } of allocations) {
    add({ position, delta: -quantity });
    add({ position: { ...position, location: destination }, delta: quantity });
  }
  const plan: StockMovementPlan = { kind: 'relocate', entries: [...entries.values()] };
  projectMovement(context.positions, plan, items);
  return immutableCopy(plan);
}


/** Full exact reversal only, using one validated history/projection context. */
export function planLinkedReversal(context: ValidatedLedgerContext, movementId: string): StockMovementPlan {
  return planContextReversal(context, movementId);
}
