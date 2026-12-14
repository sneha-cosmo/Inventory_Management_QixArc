import { buildSnapshot, ensureUniqueId, estimateSnapshotBytes, MAX_SNAPSHOT_BYTES, validateSnapshot, type BackupSnapshot } from '../persistence/snapshot';
import type { SnapshotStorage } from '../persistence/snapshotStorage';
import { createAuditEvent } from '../rules/audit';
import { Clock } from '../rules/clock';
import { createInvoiceFromSalesOrder } from '../rules/invoice';
import { can } from '../rules/permissions';
import { planSaleStock } from '../rules/saleStockPosting';
import { planOptionASaleIssue } from '../rules/stockAllocation/commitments';
import { AllocationError, executeAllocation, readAllocationBalances, type AllocationBalance, type AllocationChange, type AllocationErrorCode } from '../rules/stockAllocation/contracts';
import { applySalesIssue, verifySalesStockEvidence, type SalesStockChanges } from '../rules/stockAllocation/positionEvidence';
import { planReservation, type ReservationCommand } from '../rules/stockAllocation/reservations';
import {
  emptySalesAllocation, validSalesDraft,
  type PersistedSalesDraft, type SalesDraftInput
} from '../rules/stockAllocation/salesDrafts';
import { StockValidationError, type ValidatedLedgerContext } from '../stock/model';
import type { Invoice, SalesOrder } from '../types';

export type SalesAllocationCommand =
  | { readonly kind: 'saveDraft'; readonly draft: SalesDraftInput }
  | { readonly kind: 'cancelDraft'; readonly draftId: string }
  | { readonly kind: 'createOrder'; readonly draftId: string; readonly draft?: SalesDraftInput }
  | { readonly kind: 'reservation'; readonly command: ReservationCommand };

export interface SalesAllocationRequest {
  readonly actorId: string;
  readonly operationId: string;
  readonly expectedRevision: number;
  readonly command: SalesAllocationCommand;
}

export type SalesAllocationTransactionResult =
  | { readonly ok: false; readonly error: AllocationErrorCode | 'invoiceInvalid' }
  | { readonly ok: true; readonly snapshot: BackupSnapshot; readonly replayed: boolean; readonly orderId?: string };

/** Integration boundary for authoritative position evidence from the same workspace revision. */
export type SalesStockEvidence = (snapshot: BackupSnapshot) => ValidatedLedgerContext | undefined;

function releaseReserved(rows: readonly AllocationBalance[]): AllocationChange[] {
  return rows.filter(row => row.reservedUnits > 0).map(row => ({
    kind: 'releaseReservation', allocationId: row.allocationId,
    draftId: row.draftId, lineId: row.lineId, position: row.position,
    policyKey: row.policyKey, quantityUnits: row.reservedUnits
  }));
}

function releaseChangedLines(existing: PersistedSalesDraft | undefined, input: SalesDraftInput, balances: readonly AllocationBalance[]) {
  const changed = new Set(existing?.lines.filter(line => !input.lines.some(next =>
    next.id === line.id && next.itemId === line.itemId &&
    next.quantity === line.quantity && next.warehouseId === line.warehouseId)).map(line => line.id));
  return releaseReserved(balances.filter(row => changed.has(row.lineId)));
}

function draftBusinessInput(input: SalesDraftInput): SalesDraftInput {
  return { id: input.id, customerId: input.customerId, lines: input.lines.map(({ id, itemId, quantity, rate, warehouseId }) =>
    ({ id, itemId, quantity, rate, ...(warehouseId ? { warehouseId } : {}) })) };
}

function getDraftId(command: SalesAllocationCommand): string {
  if (command.kind === 'saveDraft') return command.draft.id;
  if (command.kind === 'reservation') return command.command.draftId;
  return command.draftId;
}

function validateDraftReferences(snapshot: BackupSnapshot, input: SalesDraftInput): void {
  const { inventory, customers, warehouses } = snapshot.data;
  if (!validSalesDraft(input) || customers.filter(row => row.id === input.customerId).length !== 1) {
    throw new AllocationError('invalidDraft');
  }
  for (const line of input.lines) {
    if (inventory.filter(row => row.id === line.itemId).length !== 1) throw new AllocationError('invalidItem');
    if (line.warehouseId && warehouses.filter(row => row.id === line.warehouseId).length !== 1) {
      throw new AllocationError('invalidWarehouse');
    }
  }
}

function makeSale(snapshot: BackupSnapshot, draft: PersistedSalesDraft, businessDate: string): SalesOrder {
  validateDraftReferences(snapshot, draft);
  const customer = snapshot.data.customers.find(row => row.id === draft.customerId)!;
  const id = ensureUniqueId('SO-' + Clock.getCurrentDate().getTime(), snapshot.data.salesOrders.map(row => row.id), 'SO-');
  return {
    id, customerId: draft.customerId, customerName: customer.name, date: businessDate, status: 'pending',
    items: draft.lines.map(({ itemId, quantity, rate }) => ({ itemId, quantity, rate })),
    totalAmount: draft.lines.reduce((total, line) => total + line.quantity * line.rate, 0)
  };
}

export async function transactSalesAllocation(
  storage: SnapshotStorage, request: SalesAllocationRequest, readStock?: SalesStockEvidence
): Promise<SalesAllocationTransactionResult> {
  try {
    return await storage.transactCurrent<SalesAllocationTransactionResult>(current => {
      if (!current) return { result: { ok: false, error: 'unavailable' } };
      const parsed = validateSnapshot(current);
      if (parsed.valid === false) return { result: { ok: false, error: 'invalidHistory' } };
      const snapshot = parsed.snapshot;
      const { actorId, operationId, command } = request;
      const actor = snapshot.data.staff.find(member => member.id === actorId);
      if (!actor || !can(actor, 'createSO')) return { result: { ok: false, error: 'denied' } };

      const data = snapshot.data.salesAllocation ?? emptySalesAllocation;
      const draftId = getDraftId(command);
      const existing = data.drafts.find(draft => draft.id === draftId);
      const timestamp = Clock.getCurrentDate().toISOString();
      const operation = { id: operationId, actorId, at: timestamp, expectedRevision: data.history.revision };
      let nextDraft = existing;
      let sale: SalesOrder | undefined;
      let invoice: Invoice | undefined;
      let stockChanges: SalesStockChanges | undefined;
      let stockDetail = '';

      const allocation = executeAllocation(data.history, operation, true, command, balances => {
        if (current.revision !== request.expectedRevision) throw new AllocationError('stale');
        if (existing && existing.actorId !== actorId) throw new AllocationError('denied');
        if ((existing && existing.status !== 'open') || (!existing && command.kind !== 'saveDraft')) {
          throw new AllocationError('invalidDraft');
        }
        const draftBalances = balances.filter(balance => balance.draftId === draftId);
        if (command.kind === 'saveDraft') {
          validateDraftReferences(snapshot, command.draft);
          nextDraft = { ...draftBusinessInput(command.draft), actorId, status: 'open' };
          return { changes: releaseChangedLines(existing, command.draft, draftBalances) };
        }
        if (command.kind === 'cancelDraft') {
          nextDraft = { ...existing!, status: 'cancelled' };
          return { changes: releaseReserved(draftBalances) };
        }
        if (command.kind === 'reservation') {
          const reservation = command.command;
          if (reservation.kind === 'release') {
            const changes = releaseReserved(draftBalances.filter(row =>
              row.lineId === reservation.lineId && row.position.warehouseId === reservation.warehouseId));
            if (!changes.length) throw new AllocationError('invalidTransition');
            return { changes };
          }
          const stock = readStock?.(snapshot);
          if (!stock) throw new AllocationError('unavailable');
          const line = existing!.lines.find(row => row.id === reservation.lineId);
          if (!line) throw new AllocationError('invalidLine');
          if (line.warehouseId && line.warehouseId !== reservation.warehouseId) throw new AllocationError('invalidWarehouse');
          verifySalesStockEvidence(snapshot.data, stock, new Set([line.itemId]));
          return planReservation({
            stock, draft: existing!, businessDate: Clock.getCurrentDateString(),
            warehouseIds: snapshot.data.warehouses.map(row => row.id)
          }, reservation, balances);
        }

        if (command.draft && command.draft.id !== draftId) throw new AllocationError('invalidDraft');
        if (command.draft) validateDraftReferences(snapshot, command.draft);
        const workingDraft = command.draft ? { ...existing!, ...draftBusinessInput(command.draft) } : existing!;
        const date = Clock.getCurrentDateString();
        const posted = makeSale(snapshot, workingDraft, date);
        const released = command.draft ? releaseChangedLines(existing, workingDraft, draftBalances) : [];
        const activeBalances = released.length ? readAllocationBalances([...data.history.events, ...released]) : balances;
        const itemIds = new Set(posted.items.map(line => line.itemId));
        const hasHold = activeBalances.some(row => row.reservedUnits > 0 && itemIds.has(row.position.itemId));
        const explicitlyScoped = workingDraft.lines.some(line => !!line.warehouseId);
        const evidence = hasHold || explicitlyScoped ? readStock?.(snapshot) : undefined;
        const issue = evidence ? planOptionASaleIssue({
          stock: evidence, draft: workingDraft, orderId: posted.id, businessDate: date,
          warehouseIds: snapshot.data.warehouses.map(row => row.id),
          lines: workingDraft.lines.flatMap(line => line.warehouseId ? [{ lineId: line.id, warehouseId: line.warehouseId }] : [])
        }, activeBalances) : undefined;
        if ((hasHold || explicitlyScoped) && (!evidence || !issue?.issue)) throw new AllocationError('unavailable');

        const invoiceId = ensureUniqueId('INV-' + posted.id.slice(3), snapshot.data.invoices.map(row => row.id), 'INV-');
        const invoiceResult = createInvoiceFromSalesOrder({
          id: invoiceId, salesOrder: posted,
          customer: snapshot.data.customers.find(row => row.id === posted.customerId),
          inventory: snapshot.data.inventory, invoiceDate: date, dueDate: Clock.offsetDaysString(14, date)
        });
        if (!invoiceResult.valid || !invoiceResult.invoice) throw new InvoiceValidationError();
        invoice = invoiceResult.invoice;
        sale = { ...posted, totalAmount: invoice.totalAmount };
        nextDraft = { ...workingDraft, status: 'posted', postedOrderId: sale.id };
        if (evidence && issue?.issue) {
          stockChanges = applySalesIssue(snapshot.data, evidence, issue.issue);
          stockDetail = issue.issue.map(({ position, delta }) =>
            [position.itemId, position.location.kind === 'warehouse' ? position.location.warehouseId : '',
              position.batchId ?? 'unbatched', delta].join(' / ')).join(', ');
        } else {
          const { inventory, stockLevels, batches, warehouses } = snapshot.data;
          try {
            const planned = planSaleStock(inventory, stockLevels, batches, warehouses, posted.items);
            stockChanges = { inventory: planned.inventory, stockLevels: planned.stockLevels, batches: planned.batches };
            stockDetail = planned.details;
          } catch {
            throw new AllocationError('allocationConflict');
          }
        }
        return { ...issue, changes: [...released, ...(issue?.changes ?? [])], orderId: sale.id };
      });

      if (allocation.ok === false) return { result: allocation };
      if (allocation.replayed) {
        return { result: { ok: true, snapshot, replayed: true, orderId: allocation.receipt.effect.orderId } };
      }
      const next = buildSnapshot({
        revision: current.revision + 1, createdAt: timestamp, appVersion: snapshot.appVersion, localStorage: snapshot.localStorage,
        data: {
          ...snapshot.data, ...stockChanges,
          ...(sale && invoice ? {
            salesOrders: [sale, ...snapshot.data.salesOrders], invoices: [invoice, ...snapshot.data.invoices],
            auditLogs: [createAuditEvent({
              action: 'Create Sales Order', entityType: 'SalesOrder', entityId: sale.id,
              details: 'Invoice ' + invoice.id + ' generated. ' + stockDetail,
              operatorId: actorId, operatorName: actor.name, operatorRole: actor.role, customTimestamp: timestamp
            }), ...snapshot.data.auditLogs]
          } : {}),
          salesAllocation: {
            drafts: existing ? data.drafts.map(draft => draft.id === draftId ? nextDraft! : draft) : [...data.drafts, nextDraft!],
            history: allocation.state
          }
        }
      });
      if (estimateSnapshotBytes(next) > MAX_SNAPSHOT_BYTES) return { result: { ok: false, error: 'unavailable' } };
      const output = validateSnapshot(next);
      if (output.valid === false) return { result: { ok: false, error: 'invalidHistory' } };
      return { next: output.snapshot, result: { ok: true, snapshot: output.snapshot, replayed: false, orderId: sale?.id } };
    });
  } catch (error) {
    if (error instanceof InvoiceValidationError) return { ok: false, error: 'invoiceInvalid' };
    if (error instanceof StockValidationError) return { ok: false, error: 'allocationConflict' };
    return { ok: false, error: 'unavailable' };
  }
}

class InvoiceValidationError extends Error {}
