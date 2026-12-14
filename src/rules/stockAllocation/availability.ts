import {
  compareText, immutableCopy, quantityUnits, requireStock,
  type StockItem, type StockPosition, type ValidatedLedgerContext
} from '../../stock/model';
import { allocateWarehouseStock } from '../../stock/movements';
import {
  assertBusinessDate, getWarehouseAllocationReadiness, isPhysicallyEligiblePosition, selectInTransitStock
} from '../../stock/selectors';
import {
  allocationPolicyKey, allocationPositionKey,
  type AllocationBalance, type AllocationPosition, type AllocationSlice
} from './contracts';

export interface AllocationTotals {
  readonly physicalUnits: number;
  readonly physicallyEligibleUnits: number;
  /** Quantity executable by the stock ledger before applying allocation bindings. */
  readonly executableUnits: number;
  readonly restrictedUnits: number;
  readonly reservedUnits: number;
  readonly committedUnits: number;
  readonly availableUnits: number;
}

export interface AllocationBatchProjection {
  readonly batchId: string | null;
  readonly totals: AllocationTotals;
}

export interface AllocationConflict {
  readonly position: AllocationPosition;
  readonly code: 'position_missing' | 'position_restricted' | 'fifo_blocked' | 'ambiguous_position' | 'insufficient_backing';
  readonly heldUnits: number;
  readonly executableUnits: number;
  readonly shortageUnits: number;
}

export interface WarehouseAllocationProjection {
  readonly warehouseId: string;
  readonly totals: AllocationTotals;
  readonly batches: readonly AllocationBatchProjection[];
  readonly allocatable: readonly AllocationSlice[];
  /** Exact FIFO positions before applying holds. */
  readonly executableByPosition: ReadonlyMap<string, StockPosition>;
  readonly conflicts: readonly AllocationConflict[];
  readonly fifoBlockedBatchIds: readonly string[];
}

export interface ItemAllocationProjection {
  readonly totals: AllocationTotals;
  readonly warehouses: readonly WarehouseAllocationProjection[];
  readonly batches: readonly AllocationBatchProjection[];
  readonly inTransitUnits: number;
  readonly conflicts: readonly AllocationConflict[];
}

type MutableTotals = { -readonly [Key in keyof AllocationTotals]: AllocationTotals[Key] };
type Bucket = {
  position: AllocationPosition;
  totals: MutableTotals;
  executablePositions: StockPosition[];
};

const emptyTotals = (): MutableTotals => ({
  physicalUnits: 0, physicallyEligibleUnits: 0, executableUnits: 0, restrictedUnits: 0,
  reservedUnits: 0, committedUnits: 0, availableUnits: 0
});

function addUnits(left: number, right: number): number {
  const total = left + right;
  requireStock(Number.isSafeInteger(right) && right >= 0, 'invalid_quantity', 'Allocation quantities must be nonnegative integer units.');
  requireStock(Number.isSafeInteger(total), 'quantity_overflow', 'Allocation quantity exceeds safe integer precision.');
  return total;
}

function addTotals(total: MutableTotals, next: AllocationTotals): void {
  for (const field of Object.keys(total) as (keyof AllocationTotals)[]) {
    total[field] = addUnits(total[field], next[field]);
  }
}

function addBatch(batches: Map<string | null, MutableTotals>, batchId: string | null, next: AllocationTotals): void {
  const total = batches.get(batchId) ?? emptyTotals();
  addTotals(total, next);
  batches.set(batchId, total);
}

function batchRows(batches: Map<string | null, MutableTotals>): AllocationBatchProjection[] {
  return [...batches].map(([batchId, totals]) => ({ batchId, totals })).sort((a, b) => {
    if (a.batchId === null) return b.batchId === null ? 0 : 1;
    return b.batchId === null ? -1 : compareText(a.batchId, b.batchId);
  });
}

export function projectWarehouseAllocation(
  stock: ValidatedLedgerContext,
  stockItem: StockItem,
  warehouseId: string,
  businessDate: string,
  balances: readonly AllocationBalance[]
): WarehouseAllocationProjection {
  const readiness = getWarehouseAllocationReadiness(stock, stockItem, warehouseId, businessDate);
  const buckets = new Map<string, Bucket>();
  const positionRef = (position: StockPosition): AllocationPosition =>
    ({ itemId: position.itemId, warehouseId, batchId: position.batchId });
  const bucketFor = (position: AllocationPosition): Bucket => {
    const key = allocationPositionKey(position);
    const existing = buckets.get(key);
    if (existing) return existing;
    const bucket = { position, totals: emptyTotals(), executablePositions: [] };
    buckets.set(key, bucket);
    return bucket;
  };

  for (const position of stock.positions) {
    if (position.itemId !== stockItem.id || position.location.kind !== 'warehouse' || position.location.warehouseId !== warehouseId) continue;
    const { totals } = bucketFor(positionRef(position));
    const units = quantityUnits(position.quantity, stockItem);
    totals.physicalUnits = addUnits(totals.physicalUnits, units);
    if (isPhysicallyEligiblePosition(position, businessDate)) {
      totals.physicallyEligibleUnits = addUnits(totals.physicallyEligibleUnits, units);
    } else {
      totals.restrictedUnits = addUnits(totals.restrictedUnits, units);
    }
  }

  const expectedPolicy = allocationPolicyKey(stockItem);
  for (const balance of balances) {
    const { position, policyKey, reservedUnits, committedUnits } = balance;
    if (position.itemId !== stockItem.id || position.warehouseId !== warehouseId || (reservedUnits === 0 && committedUnits === 0)) continue;
    requireStock(policyKey === expectedPolicy, 'policy_mismatch', 'Active allocation quantity policy differs from the verified stock item.');
    const { totals } = bucketFor(position);
    totals.reservedUnits = addUnits(totals.reservedUnits, reservedUnits);
    totals.committedUnits = addUnits(totals.committedUnits, committedUnits);
  }

  // Request the full eligible FIFO sequence, then overlay current holds without editing ledger quantities.
  const fifo = readiness.executableQuantity === 0 ? [] :
    allocateWarehouseStock(stock, stockItem.id, warehouseId, readiness.executableQuantity, businessDate).positions;
  for (const position of fifo) {
    const { executablePositions, totals } = bucketFor(positionRef(position));
    executablePositions.push(position);
    totals.executableUnits = addUnits(totals.executableUnits, quantityUnits(position.quantity, stockItem));
  }

  const totals = emptyTotals();
  const batches = new Map<string | null, MutableTotals>();
  const warehouseAmbiguous = [...buckets.values()].some(bucket => bucket.executablePositions.length > 1);
  const executableByPosition = new Map<string, StockPosition>();
  const conflicts: AllocationConflict[] = [];
  for (const [key, bucket] of buckets) {
    const { position, totals: group, executablePositions } = bucket;
    const heldUnits = addUnits(group.reservedUnits, group.committedUnits);
    const canBind = !warehouseAmbiguous && executablePositions.length === 1;
    if (canBind) {
      executableByPosition.set(key, executablePositions[0]);
      group.availableUnits = Math.max(0, group.executableUnits - heldUnits);
    }
    const boundExecutableUnits = canBind ? group.executableUnits : 0;
    const shortageUnits = Math.max(0, heldUnits - boundExecutableUnits);
    if (executablePositions.length > 1 || shortageUnits > 0) {
      let code: AllocationConflict['code'];
      if (executablePositions.length > 1) code = 'ambiguous_position';
      else if (canBind) code = 'insufficient_backing';
      else if (group.physicalUnits === 0) code = 'position_missing';
      else if (group.physicallyEligibleUnits === 0) code = 'position_restricted';
      else code = 'fifo_blocked';
      conflicts.push({ position, code, heldUnits, executableUnits: boundExecutableUnits, shortageUnits });
    }
    addTotals(totals, group);
    addBatch(batches, position.batchId, group);
  }

  const allocatable = fifo.flatMap(position => {
    const binding = positionRef(position);
    const { availableUnits } = buckets.get(allocationPositionKey(binding))!.totals;
    return availableUnits === 0 ? [] : [{ position: binding, quantityUnits: availableUnits }];
  });
  return {
    warehouseId,
    ...immutableCopy({
      totals, batches: batchRows(batches), allocatable, conflicts,
      fifoBlockedBatchIds: readiness.blockers.map(blocker => blocker.batchId)
    }),
    executableByPosition
  };
}

export function projectItemAllocation(
  stock: ValidatedLedgerContext,
  stockItem: StockItem,
  businessDate: string,
  balances: readonly AllocationBalance[]
): ItemAllocationProjection {
  assertBusinessDate(businessDate);
  const inTransitUnits = quantityUnits(selectInTransitStock(stock, stockItem), stockItem);
  const warehouseIds = new Set<string>();
  for (const position of stock.positions) {
    if (position.itemId === stockItem.id && position.location.kind === 'warehouse') warehouseIds.add(position.location.warehouseId);
  }
  for (const balance of balances) {
    if (balance.position.itemId === stockItem.id && (balance.reservedUnits !== 0 || balance.committedUnits !== 0)) {
      warehouseIds.add(balance.position.warehouseId);
    }
  }
  const warehouses = [...warehouseIds].sort(compareText)
    .map(id => projectWarehouseAllocation(stock, stockItem, id, businessDate, balances));
  const totals = emptyTotals();
  const batches = new Map<string | null, MutableTotals>();
  for (const warehouse of warehouses) {
    addTotals(totals, warehouse.totals);
    for (const row of warehouse.batches) addBatch(batches, row.batchId, row.totals);
  }
  return {
    ...immutableCopy({ totals, batches: batchRows(batches), inTransitUnits }),
    warehouses,
    conflicts: warehouses.flatMap(warehouse => warehouse.conflicts)
  };
}
