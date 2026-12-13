import type { Batch } from '../types';

/** A recall places an allocation hold on a recorded lot. Physical counts remain unchanged. */
export function planBatchRecall(batches: Batch[], batchId: string) {
  const matches = batches.filter(batch => batch.id === batchId);
  if (matches.length !== 1 || matches[0].recalled) return null;
  const held = { ...matches[0], recalled: true };
  return { held, batches: batches.map(batch => batch.id === batchId ? held : batch) };
}

/** Aggregate withdrawals have no lot allocation and cannot prove a held lot stays in place. */
export function hasRecalledStock(batches: readonly Batch[], itemId: string, warehouseId: string) {
  return batches.some(batch => batch.itemId === itemId && batch.warehouseId === warehouseId &&
    batch.recalled && batch.quantity !== 0);
}
