import { canonicalSource, validId } from '../../stock/model';
import {
  readAllocationBalances, type AllocationDraft, type AllocationDraftLine, type AllocationState
} from './contracts';

export interface SalesDraftLine extends AllocationDraftLine {
  readonly rate: number;
  readonly warehouseId?: string;
}

export interface SalesDraftInput {
  readonly id: string;
  readonly customerId: string;
  readonly lines: readonly SalesDraftLine[];
}

export interface PersistedSalesDraft extends AllocationDraft, SalesDraftInput {
  readonly lines: readonly SalesDraftLine[];
  readonly actorId: string;
  readonly postedOrderId?: string;
}

export interface SalesAllocationData {
  readonly drafts: readonly PersistedSalesDraft[];
  readonly history: AllocationState;
}

export const emptySalesAllocation: SalesAllocationData = {
  drafts: [], history: { revision: 0, events: [], receipts: [] }
};

export function validSalesDraft(input: SalesDraftInput): boolean {
  return !!input && validId(input.id) && validId(input.customerId) && Array.isArray(input.lines) &&
    input.lines.length > 0 && new Set(input.lines.map(line => line?.id)).size === input.lines.length &&
    input.lines.every(line => line && validId(line.id) && validId(line.itemId) &&
      Number.isFinite(line.quantity) && line.quantity > 0 && Number.isFinite(line.rate) && line.rate >= 0 &&
      (line.warehouseId === undefined || validId(line.warehouseId)));
}

export function validateSalesAllocation(value: unknown): string | undefined {
  if (value === undefined) return;
  const invalid = 'Backup contains invalid sales draft or stock allocation history.';
  const data = value as SalesAllocationData;
  if (!data || !Array.isArray(data.drafts) || !data.history || !Array.isArray(data.history.events) ||
      !Array.isArray(data.history.receipts) || data.history.revision !== data.history.receipts.length) return invalid;
  const drafts = new Map<string, PersistedSalesDraft>();
  const postedOrders = new Set<string>();
  for (const draft of data.drafts) {
    if (!validSalesDraft(draft) || drafts.has(draft.id) || !validId(draft.actorId) ||
        !['open', 'posted', 'cancelled'].includes(draft.status)) return invalid;
    if (draft.status === 'posted') {
      if (!validId(draft.postedOrderId) || postedOrders.has(draft.postedOrderId)) return invalid;
      postedOrders.add(draft.postedOrderId);
    } else if (draft.postedOrderId !== undefined) return invalid;
    drafts.set(draft.id, draft);
  }
  const allReceiptIds = new Set<string>();
  const receiptOrders = new Set<string>();
  let eventIndex = 0;
  for (const [index, receipt] of data.history.receipts.entries()) {
    if (!receipt || !validId(receipt.operationId) || allReceiptIds.has(receipt.operationId) || !validId(receipt.actorId) ||
        !validId(receipt.commandBinding) || receipt.revision !== index + 1 || !Array.isArray(receipt.effect?.changes)) return invalid;
    allReceiptIds.add(receipt.operationId);
    if (receipt.effect.orderId !== undefined) {
      if (!postedOrders.has(receipt.effect.orderId) || receiptOrders.has(receipt.effect.orderId)) return invalid;
      receiptOrders.add(receipt.effect.orderId);
    }
    for (const change of receipt.effect.changes) {
      const event = data.history.events[eventIndex++];
      if (!event || !change || !drafts.has(change.draftId) || event.actorId !== receipt.actorId ||
          event.operationId !== receipt.operationId || !validId(event.at) || !Number.isFinite(Date.parse(event.at))) return invalid;
      const { actorId: _actor, operationId: _operation, at: _at, ...recorded } = event;
      if (canonicalSource(recorded) !== canonicalSource(change)) return invalid;
    }
  }
  if (eventIndex !== data.history.events.length || receiptOrders.size !== postedOrders.size) return invalid;

  try {
    for (const balance of readAllocationBalances(data.history.events)) {
      const draft = drafts.get(balance.draftId);
      if (!draft || balance.committedUnits > 0 || (balance.consumedUnits > 0 && draft.status !== 'posted')) return invalid;
      if (balance.reservedUnits > 0 && (draft.status !== 'open' ||
          !draft.lines.some(line => line.id === balance.lineId && line.itemId === balance.position.itemId))) return invalid;
    }
  } catch {
    return invalid;
  }
}

export function matchesSalesAllocation(left?: SalesAllocationData, right?: SalesAllocationData): boolean {
  return left === right || canonicalSource(left ?? emptySalesAllocation) === canonicalSource(right ?? emptySalesAllocation);
}

export function hasSalesHold(data: SalesAllocationData | undefined, itemId: string, warehouseId?: string): boolean {
  return data !== undefined && readAllocationBalances(data.history.events).some(balance =>
    balance.reservedUnits > 0 && balance.position.itemId === itemId &&
    (warehouseId === undefined || balance.position.warehouseId === warehouseId));
}
