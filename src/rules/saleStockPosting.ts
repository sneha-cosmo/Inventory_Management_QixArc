import { Clock } from './clock';
import type { Batch, InventoryItem, SalesOrder, StockLevel, Warehouse } from '../types';

const scale = 1000000;
function quantity(value: number): bigint {
  const scaled = Math.round(value * scale);
  if (value < 0 || !Number.isSafeInteger(scaled) || scaled / scale !== value) throw Error('Stock quantity cannot be verified at supported precision.');
  return BigInt(scaled);
}
function output(value: bigint): number {
  const number = Number(value) / scale;
  if (quantity(number) !== value) throw Error('Updated stock cannot be represented exactly.');
  return number;
}
const sum = (quantities: Iterable<bigint>) => [...quantities].reduce((total, value) => total + value, 0n);

/** Plan one physical depletion across item, warehouse and FIFO batch balances. */
export function planSaleStock(
  inventory: InventoryItem[], stockLevels: StockLevel[], batches: Batch[], warehouses: Warehouse[], lines: SalesOrder['items']
) {
  const requested = new Map<string, bigint>();
  const itemUpdates = new Map<string, number>();
  const levelUpdates = new Map<StockLevel, number>();
  const batchUpdates = new Map<Batch, number>();
  const descriptions: string[] = [];
  for (const line of lines) {
    const count = quantity(line.quantity);
    if (count <= 0n) throw Error('Sale quantity must be positive.');
    requested.set(line.itemId, (requested.get(line.itemId) ?? 0n) + count);
  }
  for (const [id, sold] of requested) {
    const items = inventory.filter(item => item.id === id);
    if (items.length !== 1) throw Error('The selected item is missing or ambiguous.');
    const item = items[0];
    const levels = stockLevels.filter(row => row.itemId === id);
    const quantityByLocation = new Map(levels.map(row => [row.warehouseId, quantity(row.quantity)]));
    if (quantityByLocation.size !== levels.length ||
        levels.some(row => warehouses.filter(warehouse => warehouse.id === row.warehouseId).length !== 1) ||
        sum(quantityByLocation.values()) !== quantity(item.currentStock) || sold > quantity(item.currentStock)) {
      throw Error('Item and warehouse balances disagree or cannot cover this sale. Reconcile the item before selling it.');
    }
    const itemBatches = batches.filter(batch => batch.itemId === id);
    const warehouseLots = new Map<string, bigint>();
    const batchIds = new Set<string>();
    for (const batch of itemBatches) {
      if (batchIds.has(batch.id) || !quantityByLocation.has(batch.warehouseId)) {
        throw Error('Batch identity or warehouse is ambiguous. Reconcile the item before selling it.');
      }
      batchIds.add(batch.id);
      warehouseLots.set(batch.warehouseId, (warehouseLots.get(batch.warehouseId) ?? 0n) + quantity(batch.quantity));
    }
    const unbatched = new Map(quantityByLocation);
    for (const [location, lots] of warehouseLots) {
      const total = quantityByLocation.get(location)!;
      if (lots > total) throw Error('Batch stock exceeds its warehouse balance. Reconcile the lot before selling it.');
      unbatched.set(location, total - lots);
    }
    let remaining = sold;
    const fifo = itemBatches.filter(batch => !batch.recalled && quantity(batch.quantity) > 0n);
    if (fifo.some(batch => !Number.isFinite(Clock.parse(batch.manufactureDate)))) throw Error('A stock batch has no usable FIFO date.');
    fifo.sort((a, b) => Clock.parse(a.manufactureDate) - Clock.parse(b.manufactureDate));
    for (const batch of fifo) {
      if (remaining === 0n) break;
      const inBatch = quantity(batch.quantity);
      const take = inBatch < remaining ? inBatch : remaining;
      batchUpdates.set(batch, output(inBatch - take));
      quantityByLocation.set(batch.warehouseId, quantityByLocation.get(batch.warehouseId)! - take);
      descriptions.push(batch.batchNumber + ' (-' + output(take) + ' ' + item.unit + ' from ' + batch.warehouseId + ')');
      remaining -= take;
    }
    if (remaining > 0n) {
      const locations = [...unbatched].filter(([, count]) => count > 0n);
      if (locations.length !== 1 || locations[0][1] < remaining) {
        throw Error('The remaining quantity has no unambiguous warehouse allocation. Reconcile unbatched or recalled stock before selling it.');
      }
      const [location] = locations[0];
      quantityByLocation.set(location, quantityByLocation.get(location)! - remaining);
      descriptions.push('Unbatched (-' + output(remaining) + ' ' + item.unit + ' from ' + location + ')');
    }
    itemUpdates.set(id, output(sum(quantityByLocation.values())));
    for (const level of levels) {
      const next = output(quantityByLocation.get(level.warehouseId)!);
      if (next !== level.quantity) levelUpdates.set(level, next);
    }
  }
  return {
    inventory: inventory.map(item => itemUpdates.has(item.id) ? { ...item, currentStock: itemUpdates.get(item.id)! } : item),
    stockLevels: stockLevels.map(level => levelUpdates.has(level) ? { ...level, quantity: levelUpdates.get(level)! } : level),
    batches: batches.map(batch => batchUpdates.has(batch) ? { ...batch, quantity: batchUpdates.get(batch)! } : batch),
    details: descriptions.join(', ')
  };
}
