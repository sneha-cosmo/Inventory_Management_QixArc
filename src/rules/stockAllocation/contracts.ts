import {
  canonicalSource, immutableCopy, validId, type StockItem, type StockMovementEntry
} from '../../stock/model';

export interface AllocationPosition {
  readonly itemId: string;
  readonly warehouseId: string;
  readonly batchId: string | null;
}

/** Integer units under the item's verified quantity policy. */
export interface AllocationSlice {
  readonly position: AllocationPosition;
  readonly quantityUnits: number;
}

export interface AllocationDraftLine {
  readonly id: string;
  readonly itemId: string;
  readonly quantity: number;
}

export interface AllocationDraft {
  readonly id: string;
  readonly status: 'open' | 'posted' | 'cancelled';
  readonly lines: readonly AllocationDraftLine[];
}

interface AllocationBinding {
  readonly allocationId: string;
  readonly draftId: string;
  readonly lineId: string;
  readonly position: AllocationPosition;
  readonly policyKey: string;
}

export interface AllocationBalance extends AllocationBinding {
  readonly reservedUnits: number;
  readonly committedUnits: number;
  readonly releasedUnits: number;
  readonly consumedUnits: number;
}

export interface AllocationChange extends AllocationBinding {
  readonly kind: 'reserve' | 'commit' | 'directCommit' | 'releaseReservation' | 'releaseCommitment' | 'consume';
  readonly quantityUnits: number;
}

export interface AllocationEvent extends AllocationChange {
  readonly operationId: string;
  readonly actorId: string;
  readonly at: string;
}

export interface AllocationOperation {
  readonly id: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly at: string;
}

export interface AllocationEffect {
  readonly changes: readonly AllocationChange[];
  /** A plan for the caller to apply in the same transaction, never a completed stock write. */
  readonly issue?: readonly StockMovementEntry[];
  readonly orderId?: string;
}

export interface AllocationReceipt {
  readonly operationId: string;
  readonly actorId: string;
  readonly revision: number;
  readonly commandBinding: string;
  readonly effect: AllocationEffect;
}

export interface AllocationState {
  readonly revision: number;
  readonly events: readonly AllocationEvent[];
  readonly receipts: readonly AllocationReceipt[];
}

export type AllocationErrorCode =
  | 'denied' | 'stale' | 'operationConflict' | 'invalidDraft' | 'invalidLine'
  | 'invalidItem' | 'invalidWarehouse' | 'invalidQuantity' | 'invalidPrecision'
  | 'insufficientStock' | 'allocationConflict' | 'invalidTransition' | 'invalidHistory'
  | 'unavailable';

export class AllocationError extends Error {
  constructor(readonly code: AllocationErrorCode, message: string = code) {
    super(message);
    this.name = 'AllocationError';
  }
}

export type AllocationResult =
  | { readonly ok: true; readonly state: AllocationState; readonly receipt: AllocationReceipt; readonly replayed: boolean }
  | { readonly ok: false; readonly error: AllocationErrorCode };

export function allocationPositionKey(position: AllocationPosition): string {
  return JSON.stringify([position.itemId, position.warehouseId, position.batchId]);
}

export function allocationIdFor(draftId: string, lineId: string, position: AllocationPosition): string {
  return JSON.stringify([draftId, lineId, position.itemId, position.warehouseId, position.batchId]);
}

export function allocationPolicyKey(item: StockItem): string {
  return JSON.stringify([item.unit, item.quantityPolicy.kind, item.quantityPolicy.decimalPlaces]);
}

function assertTransition(condition: unknown): asserts condition {
  if (!condition) throw new AllocationError('invalidTransition');
}

function applyChange(previous: AllocationBalance | undefined, change: AllocationChange): AllocationBalance {
  const { allocationId, draftId, lineId, position, policyKey, quantityUnits } = change;
  assertTransition(position && validId(position.itemId) && validId(position.warehouseId) &&
    (position.batchId === null || validId(position.batchId)) && validId(draftId) && validId(lineId) && validId(policyKey) &&
    allocationId === allocationIdFor(draftId, lineId, position));
  assertTransition(Number.isSafeInteger(quantityUnits) && quantityUnits > 0);
  assertTransition(!previous || previous.policyKey === policyKey);

  let { reservedUnits, committedUnits, releasedUnits, consumedUnits } = previous ??
    { reservedUnits: 0, committedUnits: 0, releasedUnits: 0, consumedUnits: 0 };
  switch (change.kind) {
    case 'reserve':
      reservedUnits += quantityUnits;
      break;
    case 'commit':
      reservedUnits -= quantityUnits;
      committedUnits += quantityUnits;
      break;
    case 'directCommit':
      committedUnits += quantityUnits;
      break;
    case 'releaseReservation':
      reservedUnits -= quantityUnits;
      releasedUnits += quantityUnits;
      break;
    case 'releaseCommitment':
      committedUnits -= quantityUnits;
      releasedUnits += quantityUnits;
      break;
    case 'consume':
      committedUnits -= quantityUnits;
      consumedUnits += quantityUnits;
      break;
    default:
      throw new AllocationError('invalidTransition');
  }

  assertTransition([reservedUnits, committedUnits, releasedUnits, consumedUnits].every(units =>
    Number.isSafeInteger(units) && units >= 0) && Number.isSafeInteger(reservedUnits + committedUnits));
  return immutableCopy({
    allocationId, draftId, lineId, position, policyKey, reservedUnits, committedUnits, releasedUnits, consumedUnits
  });
}

function replayChanges(changes: readonly AllocationChange[]): Map<string, AllocationBalance> {
  const byId = new Map<string, AllocationBalance>();
  assertTransition(Array.isArray(changes));
  for (const change of changes) {
    assertTransition(change && typeof change === 'object');
    byId.set(change.allocationId, applyChange(byId.get(change.allocationId), change));
  }
  return byId;
}

export function readAllocationBalances(events: readonly AllocationChange[]): readonly AllocationBalance[] {
  try {
    return Object.freeze([...replayChanges(events).values()]);
  } catch (error) {
    if (error instanceof AllocationError) throw new AllocationError('invalidHistory');
    throw error;
  }
}

/** Evaluate against one snapshot. The trusted caller must persist the effect and any issue together. */
export function executeAllocation(
  state: AllocationState,
  operation: AllocationOperation,
  authorized: boolean,
  command: object,
  plan: (balances: readonly AllocationBalance[]) => AllocationEffect
): AllocationResult {
  if (!authorized) return { ok: false, error: 'denied' };
  if (!validId(operation.id) || !validId(operation.actorId) || !validId(operation.at) ||
    !Number.isFinite(Date.parse(operation.at))) return { ok: false, error: 'operationConflict' };
  if (!Number.isSafeInteger(operation.expectedRevision) || operation.expectedRevision < 0) {
    return { ok: false, error: 'stale' };
  }

  const commandBinding = canonicalSource(command);
  const prior = state.receipts.find(receipt => receipt.operationId === operation.id);
  if (prior) {
    return prior.actorId === operation.actorId && prior.commandBinding === commandBinding
      ? { ok: true, state, receipt: immutableCopy(prior), replayed: true }
      : { ok: false, error: 'operationConflict' };
  }
  if (!Number.isSafeInteger(state.revision) || state.revision < 0 || state.revision >= Number.MAX_SAFE_INTEGER) {
    return { ok: false, error: 'invalidHistory' };
  }
  if (state.revision !== operation.expectedRevision) return { ok: false, error: 'stale' };

  try {
    const balances = readAllocationBalances(state.events);
    const effect = immutableCopy(plan(balances));
    const byId = new Map(balances.map(balance => [balance.allocationId, balance]));
    for (const change of effect.changes) {
      byId.set(change.allocationId, applyChange(byId.get(change.allocationId), change));
    }
    const events: AllocationEvent[] = effect.changes.map(change => ({
      ...change, operationId: operation.id, actorId: operation.actorId, at: operation.at
    }));
    const receipt: AllocationReceipt = immutableCopy({
      operationId: operation.id, actorId: operation.actorId, revision: state.revision + 1, commandBinding, effect
    });
    const next: AllocationState = {
      revision: receipt.revision, events: [...state.events, ...events], receipts: [...state.receipts, receipt]
    };
    return { ok: true, state: immutableCopy(next), receipt, replayed: false };
  } catch (error) {
    if (error instanceof AllocationError) return { ok: false, error: error.code };
    throw error;
  }
}
