import type { PersistedStoreData } from '../../persistence/snapshot';
import { assertValidatedContext } from '../../stock/ledger';
import { positionKey, quantityFromUnits, quantityUnits, type StockMovementEntry, type ValidatedLedgerContext } from '../../stock/model';
import { AllocationError } from './contracts';

export type SalesStockChanges = Pick<PersistedStoreData, 'inventory' | 'stockLevels' | 'batches'>;

/** Verify the covered item data against supplied trusted positions. Legacy balances never create evidence. */
export function verifySalesStockEvidence(
  data: SalesStockChanges, stock: ValidatedLedgerContext, itemIds: ReadonlySet<string>
): void {
  assertValidatedContext(stock);
  for (const id of itemIds) {
    const item = stock.manifest.items.find(row => row.id === id);
    const matching = data.inventory.filter(row => row.id === id);
    if (!item || matching.length !== 1 || item.unit !== matching[0].unit) throw new AllocationError('allocationConflict');

    const actual = new Map<string, number>();
    const actualBatches = new Map<string, number>();
    for (const position of stock.positions) {
      if (position.itemId !== id || position.location.kind !== 'warehouse') continue;
      const warehouse = position.location.warehouseId;
      const units = quantityUnits(position.quantity, item);
      actual.set(warehouse, (actual.get(warehouse) ?? 0) + units);
      if (position.batchId !== null) {
        const batch = data.batches.find(row => row.id === position.batchId);
        if (!batch || batch.itemId !== id || batch.warehouseId !== warehouse ||
            (batch.manufactureDate || null) !== position.manufactureDate || (batch.expiryDate || null) !== position.expiryDate ||
            Boolean(batch.recalled) !== position.recalled) throw new AllocationError('allocationConflict');
        actualBatches.set(batch.id, (actualBatches.get(batch.id) ?? 0) + units);
      }
    }
    const levels = data.stockLevels.filter(row => row.itemId === id);
    const batches = data.batches.filter(row => row.itemId === id);
    if (new Set(levels.map(row => row.warehouseId)).size !== levels.length ||
        new Set(batches.map(row => row.id)).size !== batches.length ||
        levels.some(row => quantityUnits(row.quantity, item) !== (actual.get(row.warehouseId) ?? 0)) ||
        [...actual.keys()].some(warehouse => !levels.some(row => row.warehouseId === warehouse)) ||
        batches.some(row => quantityUnits(row.quantity, item) !== (actualBatches.get(row.id) ?? 0)) ||
        quantityUnits(matching[0].currentStock, item) !== [...actual.values()].reduce((sum, units) => sum + units, 0)) {
      throw new AllocationError('allocationConflict');
    }
  }
}

/** Apply only the verified exact-position issue. All callers persist this with the allocation receipt. */
export function applySalesIssue(
  data: SalesStockChanges, stock: ValidatedLedgerContext, issue: readonly StockMovementEntry[]
): SalesStockChanges {
  const itemIds = new Set(issue.map(entry => entry.position.itemId));
  verifySalesStockEvidence(data, stock, itemIds);
  if (!issue.length) throw new AllocationError('invalidQuantity');
  const seen = new Set<string>();
  const byItem = new Map<string, number>();
  const byWarehouse = new Map<string, number>();
  const byBatch = new Map<string, number>();
  const warehouseKey = (itemId: string, warehouseId: string) => JSON.stringify([itemId, warehouseId]);

  for (const { position, delta } of issue) {
    const key = positionKey(position);
    const source = stock.positions.find(row => positionKey(row) === key);
    if (!source || seen.has(key) || position.location.kind !== 'warehouse' ||
        position.recalled || position.quarantined || !(delta < 0)) throw new AllocationError('allocationConflict');
    seen.add(key);
    const item = stock.manifest.items.find(row => row.id === position.itemId)!;
    const units = -quantityUnits(delta, item);
    if (units > quantityUnits(source.quantity, item)) throw new AllocationError('allocationConflict');
    byItem.set(item.id, (byItem.get(item.id) ?? 0) + units);
    const warehouse = warehouseKey(item.id, position.location.warehouseId);
    byWarehouse.set(warehouse, (byWarehouse.get(warehouse) ?? 0) + units);
    if (position.batchId !== null) byBatch.set(position.batchId, (byBatch.get(position.batchId) ?? 0) + units);
  }

  const remaining = (itemId: string, before: number, used: number): number => {
    const item = stock.manifest.items.find(row => row.id === itemId)!;
    const units = quantityUnits(before, item) - used;
    if (units < 0) throw new AllocationError('allocationConflict');
    return quantityFromUnits(units, item);
  };
  return {
    inventory: data.inventory.map(row => byItem.has(row.id)
      ? { ...row, currentStock: remaining(row.id, row.currentStock, byItem.get(row.id)!) } : row),
    stockLevels: data.stockLevels.map(row => {
      const used = byWarehouse.get(warehouseKey(row.itemId, row.warehouseId));
      return used ? { ...row, quantity: remaining(row.itemId, row.quantity, used) } : row;
    }),
    batches: data.batches.map(row => byBatch.has(row.id)
      ? { ...row, quantity: remaining(row.itemId, row.quantity, byBatch.get(row.id)!) } : row)
  };
}
