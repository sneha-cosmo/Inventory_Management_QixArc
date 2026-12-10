import {
  isStockDate, quantityFromUnits, quantityUnits, requireStock, validId, immutableCopy,
  type StockItem, type StockPosition, type ValidatedLedgerContext, type WarehouseAllocationReadiness
} from './model';
import { contextItem } from './ledger';

export interface StockFilter {
  readonly warehouseId?: string;
  readonly batchId?: string | null;
}
function matches(position: StockPosition, item: StockItem, filter: StockFilter): boolean {
  return position.itemId === item.id &&
    (filter.warehouseId === undefined || (position.location.kind === 'warehouse' && position.location.warehouseId === filter.warehouseId)) &&
    (filter.batchId === undefined || position.batchId === filter.batchId);
}
function sumStock(projection: ValidatedLedgerContext, item: StockItem, predicate: (p: StockPosition) => boolean): number {
  contextItem(projection, item);
  const units = projection.positions.filter(p => p.itemId === item.id && predicate(p))
    .reduce((sum, p) => sum + quantityUnits(p.quantity, item), 0);
  return quantityFromUnits(units, item);
}
export function assertBusinessDate(businessDate: string): void {
  requireStock(isStockDate(businessDate), 'invalid_date', 'Supply an explicit valid business date.');
}
/** Physical eligibility alone does not establish executable FIFO ordering. */
export function isPhysicallyEligiblePosition(position: StockPosition, businessDate: string): boolean {
  assertBusinessDate(businessDate);
  return position.location.kind === 'warehouse' && !position.recalled && !position.quarantined &&
    position.expiryDate !== null && isStockDate(position.expiryDate) && position.expiryDate > businessDate;
}
export function selectPhysicalStock(projection: ValidatedLedgerContext, item: StockItem, filter: StockFilter = {}): number {
  return sumStock(projection, item, p => p.location.kind === 'warehouse' && matches(p, item, filter));
}
export function selectWarehouseStock(projection: ValidatedLedgerContext, item: StockItem, warehouseId: string): number {
  return selectPhysicalStock(projection, item, { warehouseId });
}
/** Batch stock is physical on-hand; transit is queried separately. */
export function selectBatchStock(projection: ValidatedLedgerContext, item: StockItem, batchId: string, warehouseId?: string): number {
  return selectPhysicalStock(projection, item, { batchId, warehouseId });
}
export function selectUnbatchedStock(projection: ValidatedLedgerContext, item: StockItem, warehouseId?: string): number {
  return selectPhysicalStock(projection, item, { batchId: null, warehouseId });
}
export function selectAvailableStock(projection: ValidatedLedgerContext, item: StockItem, businessDate: string, filter: StockFilter = {}): number {
  return selectExecutableStock(projection, item, businessDate, filter);
}
export function selectPhysicallyEligibleStock(projection: ValidatedLedgerContext, item: StockItem, businessDate: string, filter: StockFilter = {}): number {
  assertBusinessDate(businessDate);
  return sumStock(projection, item, p => matches(p, item, filter) && isPhysicallyEligiblePosition(p, businessDate));
}
export function getWarehouseAllocationReadiness(context: ValidatedLedgerContext, item: StockItem, warehouseId: string, businessDate: string): WarehouseAllocationReadiness {
  contextItem(context, item);
  assertBusinessDate(businessDate);
  requireStock(validId(warehouseId), 'warehouse_required', 'Select a warehouse explicitly.');
  const candidates = context.positions.filter(p => p.itemId === item.id && p.location.kind === 'warehouse' &&
    p.location.warehouseId === warehouseId && isPhysicallyEligiblePosition(p, businessDate));
  const blockers = candidates.filter(p => p.batchId !== null && p.manufactureDate === null)
    .map(p => ({ code: 'unknown_manufacture_date' as const, batchId: p.batchId! }));
  const physicallyEligibleQuantity = selectPhysicallyEligibleStock(context, item, businessDate, { warehouseId });
  return immutableCopy({ itemId: item.id, warehouseId, physicallyEligibleQuantity,
    executableQuantity: blockers.length ? 0 : physicallyEligibleQuantity, blockers });
}
export function selectExecutableStock(context: ValidatedLedgerContext, item: StockItem, businessDate: string, filter: StockFilter = {}): number {
  contextItem(context, item);
  assertBusinessDate(businessDate);
  const blockedWarehouses = new Set(context.positions.filter(p => p.itemId === item.id && p.location.kind === 'warehouse' &&
    isPhysicallyEligiblePosition(p, businessDate) && p.batchId !== null && p.manufactureDate === null)
    .map(p => p.location.kind === 'warehouse' ? p.location.warehouseId : ''));
  return sumStock(context, item, p => matches(p, item, filter) && isPhysicallyEligiblePosition(p, businessDate) &&
    p.location.kind === 'warehouse' && !blockedWarehouses.has(p.location.warehouseId));
}
/** Union of unavailable on-hand positions; overlapping reasons count only once. */
export function selectRestrictedStock(projection: ValidatedLedgerContext, item: StockItem, businessDate: string, filter: StockFilter = {}): number {
  assertBusinessDate(businessDate);
  return sumStock(projection, item, p => p.location.kind === 'warehouse' && matches(p, item, filter) && !isPhysicallyEligiblePosition(p, businessDate));
}
export function selectExpiredStock(projection: ValidatedLedgerContext, item: StockItem, businessDate: string, filter: StockFilter = {}): number {
  assertBusinessDate(businessDate);
  return sumStock(projection, item, p => p.location.kind === 'warehouse' && matches(p, item, filter) &&
    p.expiryDate !== null && p.expiryDate <= businessDate);
}
export function selectRecalledStock(projection: ValidatedLedgerContext, item: StockItem, filter: StockFilter = {}): number {
  return sumStock(projection, item, p => p.location.kind === 'warehouse' && matches(p, item, filter) && p.recalled);
}
export function selectQuarantinedStock(projection: ValidatedLedgerContext, item: StockItem, filter: StockFilter = {}): number {
  return sumStock(projection, item, p => p.location.kind === 'warehouse' && matches(p, item, filter) && p.quarantined);
}
export function selectUnknownExpiryStock(projection: ValidatedLedgerContext, item: StockItem, filter: StockFilter = {}): number {
  return sumStock(projection, item, p => p.location.kind === 'warehouse' && matches(p, item, filter) && p.expiryDate === null);
}
export function selectInTransitStock(projection: ValidatedLedgerContext, item: StockItem, transferId?: string): number {
  return sumStock(projection, item, p => p.location.kind === 'transit' &&
    (transferId === undefined || p.location.transferId === transferId));
}
