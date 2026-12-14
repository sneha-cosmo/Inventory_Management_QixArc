import {
  compareText, immutableCopy, isStockDate, quantityFromUnits, quantityUnits, StockValidationError, validId,
  type StockItem, type StockMovementEntry, type StockPosition, type ValidatedLedgerContext
} from '../../stock/model';
import {
  allocationIdFor, allocationPolicyKey, allocationPositionKey, AllocationError, executeAllocation,
  type AllocationBalance, type AllocationChange, type AllocationDraft, type AllocationDraftLine,
  type AllocationEffect, type AllocationOperation, type AllocationPosition, type AllocationResult, type AllocationState
} from './contracts';
import { projectWarehouseAllocation } from './availability';

interface CommitmentContext {
  readonly draft: AllocationDraft;
  readonly stock: ValidatedLedgerContext;
  readonly warehouseIds: readonly string[];
  readonly businessDate: string;
}

interface ExistingCommitmentRequest extends CommitmentContext {
  readonly lineId: string;
  readonly allocationId: string;
  readonly quantity: number;
}

interface DirectCommitmentRequest extends CommitmentContext {
  readonly lineId: string;
  readonly warehouseId: string;
  readonly quantity: number;
}

export interface OptionASaleIssueRequest extends CommitmentContext {
  readonly orderId: string;
  readonly lines: readonly {
    readonly lineId: string;
    readonly warehouseId: string;
  }[];
}

function requireOpenDraft(draft: AllocationDraft): void {
  if (!validId(draft.id) || draft.status !== 'open') throw new AllocationError('invalidDraft');
  const ids = draft.lines.map(line => line.id);
  if (!ids.length || ids.some(id => !validId(id)) || new Set(ids).size !== ids.length) {
    throw new AllocationError('invalidLine');
  }
}

function lineFor(draft: AllocationDraft, lineId: string): AllocationDraftLine {
  const line = draft.lines.find(candidate => candidate.id === lineId);
  if (!line) throw new AllocationError('invalidLine');
  return line;
}

function itemFor(stock: ValidatedLedgerContext, line: AllocationDraftLine): StockItem {
  const item = stock.manifest.items.find(candidate => candidate.id === line.itemId);
  if (!item) throw new AllocationError('invalidItem');
  return item;
}

function positiveUnits(quantity: number, item: StockItem): number {
  if (!Number.isFinite(quantity) || quantity <= 0) throw new AllocationError('invalidQuantity');
  try {
    return quantityUnits(quantity, item);
  } catch {
    throw new AllocationError('invalidPrecision');
  }
}

function lineBalances(balances: readonly AllocationBalance[], draftId: string, line: AllocationDraftLine, item: StockItem) {
  return balances.filter(balance => balance.draftId === draftId && balance.lineId === line.id).map(balance => {
    if (balance.position.itemId !== line.itemId || balance.policyKey !== allocationPolicyKey(item)) {
      throw new AllocationError('allocationConflict');
    }
    return balance;
  });
}

function existingBalance(request: ExistingCommitmentRequest, balances: readonly AllocationBalance[]) {
  requireOpenDraft(request.draft);
  const line = lineFor(request.draft, request.lineId);
  const item = itemFor(request.stock, line);
  const related = lineBalances(balances, request.draft.id, line, item);
  const balance = related.find(candidate => candidate.allocationId === request.allocationId);
  if (!balance) throw new AllocationError('invalidTransition');
  return { balance, item, line, related, units: positiveUnits(request.quantity, item) };
}

function change(
  kind: AllocationChange['kind'], draftId: string, lineId: string,
  position: AllocationPosition, item: StockItem, units: number
): AllocationChange {
  return {
    kind, allocationId: allocationIdFor(draftId, lineId, position), draftId, lineId,
    position, policyKey: allocationPolicyKey(item), quantityUnits: units
  };
}

type WarehouseProjection = ReturnType<typeof projectWarehouseAllocation>;

function requireWarehouse(context: CommitmentContext, warehouseId: string): void {
  if (!validId(warehouseId) || context.warehouseIds.filter(id => id === warehouseId).length !== 1) {
    throw new AllocationError('invalidWarehouse');
  }
}

function warehouseProjection(
  context: CommitmentContext, item: StockItem, warehouseId: string, balances: readonly AllocationBalance[]
): WarehouseProjection {
  requireWarehouse(context, warehouseId);
  if (!isStockDate(context.businessDate)) throw new AllocationError('unavailable');
  try {
    return projectWarehouseAllocation(context.stock, item, warehouseId, context.businessDate, balances);
  } catch (error) {
    if (error instanceof StockValidationError) throw new AllocationError('allocationConflict');
    throw error;
  }
}

function executableHeldPosition(balance: AllocationBalance, projection: WarehouseProjection): StockPosition {
  const key = allocationPositionKey(balance.position);
  const position = projection.executableByPosition.get(key);
  if (!position || projection.conflicts.some(conflict => allocationPositionKey(conflict.position) === key)) {
    throw new AllocationError('allocationConflict');
  }
  return position;
}

function heldOrIssuedUnits(balances: readonly AllocationBalance[]): number {
  return balances.reduce((total, balance) => total + balance.reservedUnits + balance.committedUnits + balance.consumedUnits, 0);
}

function issueEntry(position: StockPosition, item: StockItem, units: number): StockMovementEntry {
  const { quantity: _quantity, ...key } = position;
  return { position: key, delta: -quantityFromUnits(units, item) };
}

function selectDirectSlices(projection: WarehouseProjection, units: number) {
  const slices: { position: StockPosition; quantityUnits: number; allocationPosition: AllocationPosition }[] = [];
  let remaining = units;
  for (const slice of projection.allocatable) {
    if (!remaining) break;
    const position = projection.executableByPosition.get(allocationPositionKey(slice.position));
    if (!position) throw new AllocationError('allocationConflict');
    const selected = Math.min(remaining, slice.quantityUnits);
    slices.push({ position, quantityUnits: selected, allocationPosition: slice.position });
    remaining -= selected;
  }
  if (remaining) {
    const blocked = projection.fifoBlockedBatchIds.length > 0 ||
      projection.conflicts.some(conflict => conflict.code === 'ambiguous_position');
    throw new AllocationError(blocked ? 'allocationConflict' : 'insufficientStock');
  }
  return slices;
}

export function planCommitReservation(request: ExistingCommitmentRequest, balances: readonly AllocationBalance[]): AllocationEffect {
  const { balance, item, line, related, units } = existingBalance(request, balances);
  if (units > balance.reservedUnits || heldOrIssuedUnits(related) > positiveUnits(line.quantity, item)) {
    throw new AllocationError('invalidTransition');
  }
  const projection = warehouseProjection(request, item, balance.position.warehouseId, balances);
  executableHeldPosition(balance, projection);
  return immutableCopy({ changes: [change('commit', request.draft.id, request.lineId, balance.position, item, units)] });
}

/** A transition primitive for an approved domain workflow. Option A does not expose it as a separate write. */
export function planDirectCommitment(request: DirectCommitmentRequest, balances: readonly AllocationBalance[]): AllocationEffect {
  requireOpenDraft(request.draft);
  const line = lineFor(request.draft, request.lineId);
  const item = itemFor(request.stock, line);
  const units = positiveUnits(request.quantity, item);
  const heldOrIssued = heldOrIssuedUnits(lineBalances(balances, request.draft.id, line, item));
  if (units > positiveUnits(line.quantity, item) - heldOrIssued) throw new AllocationError('invalidTransition');
  const projection = warehouseProjection(request, item, request.warehouseId, balances);
  return immutableCopy({
    changes: selectDirectSlices(projection, units).map(slice =>
      change('directCommit', request.draft.id, line.id, slice.allocationPosition, item, slice.quantityUnits))
  });
}

/** Release before recording cancellation in the same transaction, including when the lot is restricted. */
export function planReleaseCommitment(request: ExistingCommitmentRequest, balances: readonly AllocationBalance[]): AllocationEffect {
  const { balance, item, units } = existingBalance(request, balances);
  if (units > balance.committedUnits) throw new AllocationError('invalidTransition');
  return immutableCopy({ changes: [change('releaseCommitment', request.draft.id, request.lineId, balance.position, item, units)] });
}

export function planConsumeCommitment(request: ExistingCommitmentRequest, balances: readonly AllocationBalance[]): AllocationEffect {
  const { balance, item, line, related, units } = existingBalance(request, balances);
  if (units > balance.committedUnits || heldOrIssuedUnits(related) > positiveUnits(line.quantity, item)) {
    throw new AllocationError('invalidTransition');
  }
  const projection = warehouseProjection(request, item, balance.position.warehouseId, balances);
  const position = executableHeldPosition(balance, projection);
  return immutableCopy({
    changes: [change('consume', request.draft.id, request.lineId, balance.position, item, units)],
    issue: [issueEntry(position, item, units)]
  });
}

function addPlannedHold(
  balances: AllocationBalance[], draftId: string, lineId: string,
  position: AllocationPosition, item: StockItem, units: number
) {
  const allocationId = allocationIdFor(draftId, lineId, position);
  const previous = balances.findIndex(balance => balance.allocationId === allocationId);
  if (previous >= 0) {
    const balance = balances[previous];
    balances[previous] = { ...balance, committedUnits: balance.committedUnits + units };
    return;
  }
  balances.push({
    allocationId, draftId, lineId, position, policyKey: allocationPolicyKey(item),
    reservedUnits: 0, committedUnits: units, releasedUnits: 0, consumedUnits: 0
  });
}

function physicalIssue(takes: readonly { position: StockPosition; item: StockItem; units: number }[]): StockMovementEntry[] {
  const grouped = new Map<string, { position: StockPosition; item: StockItem; units: number }>();
  for (const take of takes) {
    if (take.position.location.kind !== 'warehouse') throw new AllocationError('allocationConflict');
    const key = allocationPositionKey({
      itemId: take.position.itemId,
      warehouseId: take.position.location.warehouseId,
      batchId: take.position.batchId
    });
    const previous = grouped.get(key);
    grouped.set(key, { ...take, units: (previous?.units ?? 0) + take.units });
  }
  return [...grouped.values()].map(({ position, item, units }) => issueEntry(position, item, units));
}

/** Convert and consume in one posting effect. Nothing here changes the draft, invoice, stock, or storage. */
export function planOptionASaleIssue(
  request: OptionASaleIssueRequest, balances: readonly AllocationBalance[]
): AllocationEffect {
  requireOpenDraft(request.draft);
  if (!validId(request.orderId)) throw new AllocationError('invalidDraft');
  const warehouseByLine = new Map<string, string>();
  for (const choice of request.lines) {
    lineFor(request.draft, choice.lineId);
    if (warehouseByLine.has(choice.lineId)) throw new AllocationError('invalidLine');
    requireWarehouse(request, choice.warehouseId);
    warehouseByLine.set(choice.lineId, choice.warehouseId);
  }
  const draftBalances = balances.filter(balance => balance.draftId === request.draft.id);
  if (draftBalances.some(balance => balance.consumedUnits > 0)) throw new AllocationError('invalidTransition');
  for (const balance of draftBalances) {
    if (balance.committedUnits || balance.reservedUnits) lineFor(request.draft, balance.lineId);
  }

  const pendingHolds = [...balances];
  const changes: AllocationChange[] = [];
  const takes: { position: StockPosition; item: StockItem; units: number }[] = [];
  for (const line of request.draft.lines) {
    const item = itemFor(request.stock, line);
    const ordered = positiveUnits(line.quantity, item);
    const bound = lineBalances(balances, request.draft.id, line, item);
    let held = 0;
    for (const balance of bound) {
      const units = balance.reservedUnits + balance.committedUnits;
      if (!units) continue;
      const projection = warehouseProjection(request, item, balance.position.warehouseId, pendingHolds);
      const position = executableHeldPosition(balance, projection);
      held += units;
      if (balance.reservedUnits) changes.push(change('commit', request.draft.id, line.id, balance.position, item, balance.reservedUnits));
      changes.push(change('consume', request.draft.id, line.id, balance.position, item, units));
      takes.push({ position, item, units });
    }
    if (held > ordered) throw new AllocationError('invalidTransition');
    if (held === ordered) continue;
    const warehouseId = warehouseByLine.get(line.id);
    if (!warehouseId) throw new AllocationError('invalidWarehouse');
    const projection = warehouseProjection(request, item, warehouseId, pendingHolds);
    for (const slice of selectDirectSlices(projection, ordered - held)) {
      const { allocationPosition, position, quantityUnits: units } = slice;
      changes.push(change('directCommit', request.draft.id, line.id, allocationPosition, item, units));
      changes.push(change('consume', request.draft.id, line.id, allocationPosition, item, units));
      // Earlier draft lines still occupy stock until the combined physical issue is committed.
      addPlannedHold(pendingHolds, request.draft.id, line.id, allocationPosition, item, units);
      takes.push({ position, item, units });
    }
  }
  return immutableCopy({ changes, issue: physicalIssue(takes), orderId: request.orderId });
}

export function executeOptionASaleIssue(
  state: AllocationState, operation: AllocationOperation, authorized: boolean, request: OptionASaleIssueRequest
): AllocationResult {
  const command = {
    kind: 'optionASaleIssue', draftId: request.draft.id, orderId: request.orderId,
    draftLines: request.draft.lines.map(({ id, itemId, quantity }) => ({ id, itemId, quantity })),
    businessDate: request.businessDate,
    warehouses: [...request.lines].sort((left, right) => compareText(left.lineId, right.lineId))
  };
  // Retries return the original receipt. The caller must only apply its physical issue on the first commit.
  return executeAllocation(state, operation, authorized, command, balances => {
    if (state.receipts.some(receipt => receipt.effect.orderId === request.orderId)) {
      throw new AllocationError('invalidTransition');
    }
    return planOptionASaleIssue(request, balances);
  });
}
