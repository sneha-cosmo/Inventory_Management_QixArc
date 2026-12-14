import {
  isStockDate, positiveQuantityUnits, StockValidationError, validId,
  type StockItem, type ValidatedLedgerContext
} from '../../stock/model';
import {
  AllocationError, allocationIdFor, allocationPolicyKey, executeAllocation,
  type AllocationBalance, type AllocationChange, type AllocationDraft, type AllocationDraftLine,
  type AllocationEffect, type AllocationOperation, type AllocationResult, type AllocationState
} from './contracts';
import { projectWarehouseAllocation } from './availability';

interface ReservationReference {
  readonly draftId: string;
  readonly lineId: string;
  readonly warehouseId: string;
}

export type ReservationCommand =
  | (ReservationReference & {
    readonly kind: 'reserve' | 'increase';
    readonly quantity: number;
    readonly allowPartial?: boolean;
  })
  | (ReservationReference & { readonly kind: 'reduce'; readonly quantity: number })
  | (ReservationReference & { readonly kind: 'release' });

export interface ReservationContext {
  readonly draft: AllocationDraft;
  readonly stock: ValidatedLedgerContext;
  readonly warehouseIds: readonly string[];
  readonly businessDate: string;
}

function requestedUnits(quantity: number, item: StockItem): number {
  try {
    return positiveQuantityUnits(quantity, item);
  } catch (error) {
    if (!(error instanceof StockValidationError)) throw error;
    if (error.code === 'quantity_precision' || error.code === 'quantity_overflow') {
      throw new AllocationError('invalidPrecision');
    }
    throw new AllocationError('invalidQuantity');
  }
}

function findTarget(context: ReservationContext, command: ReservationCommand): {
  line: AllocationDraftLine;
  item: StockItem;
} {
  const { draft, stock, warehouseIds } = context;
  if (!validId(command.draftId) || draft.id !== command.draftId || draft.status !== 'open') {
    throw new AllocationError('invalidDraft');
  }
  const lines = draft.lines.filter(line => line.id === command.lineId);
  if (!validId(command.lineId) || lines.length !== 1) throw new AllocationError('invalidLine');
  const line = lines[0];
  const item = stock.manifest.items.find(candidate => candidate.id === line.itemId);
  if (!item || !validId(line.itemId)) throw new AllocationError('invalidItem');
  if (!validId(command.warehouseId) || warehouseIds.filter(id => id === command.warehouseId).length !== 1) {
    throw new AllocationError('invalidWarehouse');
  }
  return { line, item };
}

function releaseChanges(
  balances: readonly AllocationBalance[],
  units: number
): AllocationChange[] {
  const changes: AllocationChange[] = [];
  let remaining = units;
  // Release positions in reverse acquisition order, using their first appearance in history.
  for (const balance of [...balances].reverse()) {
    if (remaining === 0) break;
    const quantityUnits = Math.min(remaining, balance.reservedUnits);
    changes.push({
      kind: 'releaseReservation',
      allocationId: balance.allocationId,
      draftId: balance.draftId,
      lineId: balance.lineId,
      position: balance.position,
      policyKey: balance.policyKey,
      quantityUnits
    });
    remaining -= quantityUnits;
  }
  if (remaining !== 0) throw new AllocationError('invalidQuantity');
  return changes;
}

export function planReservation(
  context: ReservationContext,
  command: ReservationCommand,
  balances: readonly AllocationBalance[]
): AllocationEffect {
  if (!['reserve', 'increase', 'reduce', 'release'].includes(command.kind)) {
    throw new AllocationError('invalidTransition');
  }
  const { line, item } = findTarget(context, command);
  const policyKey = allocationPolicyKey(item);
  const lineBalances = balances.filter(balance => balance.draftId === command.draftId && balance.lineId === line.id);
  if (lineBalances.some(balance => balance.position.itemId !== item.id)) {
    throw new AllocationError('allocationConflict');
  }

  const warehouseHolds = lineBalances.filter(balance =>
    balance.position.warehouseId === command.warehouseId && balance.reservedUnits > 0
  );
  const reservedUnits = warehouseHolds.reduce((total, balance) => total + balance.reservedUnits, 0);
  if (!Number.isSafeInteger(reservedUnits)) throw new AllocationError('invalidHistory');
  if (command.kind === 'release') {
    if (reservedUnits === 0) throw new AllocationError('invalidTransition');
    return { changes: releaseChanges(warehouseHolds, reservedUnits) };
  }

  const units = requestedUnits(command.quantity, item);
  if (lineBalances.some(balance => balance.policyKey !== policyKey &&
      (balance.reservedUnits > 0 || balance.committedUnits > 0 || balance.consumedUnits > 0))) {
    throw new AllocationError('allocationConflict');
  }
  if (command.kind === 'reduce') {
    if (reservedUnits === 0) throw new AllocationError('invalidTransition');
    return { changes: releaseChanges(warehouseHolds, units) };
  }

  if (balances.some(balance => balance.draftId === command.draftId && balance.consumedUnits > 0)) {
    throw new AllocationError('invalidDraft');
  }
  if (command.allowPartial !== undefined && typeof command.allowPartial !== 'boolean') {
    throw new AllocationError('invalidQuantity');
  }
  if ((command.kind === 'reserve' && reservedUnits !== 0) ||
      (command.kind === 'increase' && reservedUnits === 0)) {
    throw new AllocationError('invalidTransition');
  }
  const requiredUnits = requestedUnits(line.quantity, item);
  const alreadyAllocated = lineBalances.reduce((total, balance) =>
    total + balance.reservedUnits + balance.committedUnits + balance.consumedUnits, 0
  );
  if (!Number.isSafeInteger(alreadyAllocated)) throw new AllocationError('invalidHistory');
  if (units > requiredUnits - alreadyAllocated) throw new AllocationError('invalidQuantity');

  if (!isStockDate(context.businessDate)) throw new AllocationError('unavailable');
  let projection: ReturnType<typeof projectWarehouseAllocation>;
  try {
    projection = projectWarehouseAllocation(context.stock, item, command.warehouseId, context.businessDate, balances);
  } catch (error) {
    if (error instanceof StockValidationError) throw new AllocationError('allocationConflict');
    throw error;
  }

  if (projection.allocatable.length === 0 && (
    projection.fifoBlockedBatchIds.length > 0 || projection.conflicts.some(conflict => conflict.code === 'ambiguous_position')
  )) {
    throw new AllocationError('allocationConflict');
  }

  const changes: AllocationChange[] = [];
  let remaining = units;
  for (const slice of projection.allocatable) {
    if (remaining === 0) break;
    const quantityUnits = Math.min(remaining, slice.quantityUnits);
    changes.push({
      kind: 'reserve',
      allocationId: allocationIdFor(command.draftId, line.id, slice.position),
      draftId: command.draftId,
      lineId: line.id,
      position: slice.position,
      policyKey,
      quantityUnits
    });
    remaining -= quantityUnits;
  }
  if (changes.length === 0 || (remaining !== 0 && !command.allowPartial)) {
    throw new AllocationError('insufficientStock');
  }
  return { changes };
}

/** Plan and record a reservation command without changing any physical stock. */
export function applyReservation(
  state: AllocationState,
  operation: AllocationOperation,
  authorized: boolean,
  context: ReservationContext,
  command: ReservationCommand
): AllocationResult {
  return executeAllocation(state, operation, authorized, command, balances =>
    planReservation(context, command, balances));
}
