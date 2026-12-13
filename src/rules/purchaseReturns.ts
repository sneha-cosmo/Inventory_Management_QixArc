import type { PersistedStoreData } from '../persistence/snapshot';
import type { ApprovalPolicy, ApprovalPostingContext } from '../services/approvalEngine';
import { ApprovalError } from './approvalWorkflow';
import { Clock } from './clock';
import type { Batch, InventoryItem, PurchaseOrder, Warehouse } from '../types';

export const purchaseReturnKind = 'purchase-return';
export const supplierSettlementKind = 'supplier-return-settlement';

interface PostingRecord {
  id: string;
  operationId: string;
  requestId: string;
  postedAt: string;
  postedBy: string;
}

export interface PurchaseReturnPayload {
  purchaseOrderId: string;
  supplierId: string;
  receiptAuditId: string;
  warehouseId: string;
  batchId: string;
  itemId: string;
  quantity: number;
  reason: string;
}

export interface SupplierSettlementPayload {
  purchaseReturnId: string;
  supplierId: string;
  invoiceId: string;
  kind: 'credit' | 'refund';
  amountPaise: number;
  evidenceReference: string;
}

export type PurchaseReturn = PostingRecord & PurchaseReturnPayload;
export type SupplierCredit = PostingRecord & SupplierSettlementPayload;
export interface PurchaseReturnRecords { purchaseReturns: PurchaseReturn[]; supplierCredits: SupplierCredit[] }

function requireEvidence(condition: unknown, reason: string): asserts condition {
  if (!condition) throw new ApprovalError('invalid', reason);
}

function unique<T>(rows: readonly T[], match: (row: T) => boolean, message: string): T {
  const found = rows.filter(match);
  requireEvidence(found.length === 1, message);
  return found[0];
}

function fixed(value: number, scale: number): bigint {
  const integral = Math.round(value * scale);
  requireEvidence(Number.isSafeInteger(integral) && value >= 0 && integral / scale === value,
    'Quantity or amount is negative, outside the safe range, or uses unsupported precision.');
  return BigInt(integral);
}

function sum(values: bigint[]): bigint {
  return values.reduce((total, value) => total + value, 0n);
}

function text(value: unknown): value is string {
  return typeof value === 'string' && value.trim() === value && value.length > 0 && value.length <= 128;
}

function record(ctx: ApprovalPostingContext): PostingRecord {
  return { id: ctx.operationId, operationId: ctx.operationId, requestId: ctx.request.id,
    postedAt: Clock.getCurrentDate().toISOString(), postedBy: ctx.actorId };
}

function verifiedReceipt(data: PersistedStoreData, order: PurchaseOrder, item: InventoryItem,
  warehouse: Warehouse, batch: Batch, receiptId: string) {
  // Only the exact receipt evidence emitted by the existing receiving handler can link a PO to a lot.
  const receipt = unique(data.auditLogs, row => row.id === receiptId, 'Receipt audit record missing or ambiguous.');
  const prefix = 'Goods received for PO ' + order.id + ': ';
  const suffix = ' ' + (item.unit || 'units') + ' of ' + (item.name || 'item') +
    ' delivered to ' + (warehouse.name || warehouse.id) + ' under Batch Lot #' + batch.batchNumber + '. Status updated to ';
  const heldReceipt = (details: string) => ['received.', 'partially_received.'].some(status => details.endsWith(suffix + status));
  requireEvidence(receipt.action === 'Goods Receipt' && receipt.entityType === 'PurchaseOrder' &&
    receipt.entityId === order.id && receipt.details.startsWith(prefix) && heldReceipt(receipt.details) &&
    Clock.formatDate(receipt.timestamp) === batch.manufactureDate, 'Receipt does not prove the selected item, warehouse and lot.');
  unique(data.auditLogs, row => row.action === 'Goods Receipt' && row.entityType === 'PurchaseOrder' &&
    heldReceipt(row.details), 'More than one receipt claims this lot.');
  const receiptQty = receipt.details.slice(prefix.length).split(' ', 1)[0];
  requireEvidence(/^\d+(\.\d+)?$/.test(receiptQty), 'Receipt quantity is not usable.');
  requireEvidence(['received.', 'partially_received.'].some(status => receipt.details === prefix + receiptQty + suffix + status),
    'Receipt contains unexpected evidence for this lot.');
  const receiptLimit = fixed(Number(receiptQty), 1000);
  return { id: receipt.id, timestamp: receipt.timestamp, limit: receiptLimit };
}

/** A return form sees only evidence for its selected lot. The posting policy rechecks it. */
export function purchaseReturnReceipts(data: PersistedStoreData, purchaseOrderId: string, batchId: string) {
  if (!purchaseOrderId || !batchId) return [];
  try {
    const order = unique(data.purchaseOrders, row => row.id === purchaseOrderId, 'Purchase order missing or ambiguous.');
    const batch = unique(data.batches, row => row.id === batchId, 'Batch missing or ambiguous.');
    const item = unique(data.inventory, row => row.id === batch.itemId, 'Item missing or ambiguous.');
    const warehouse = unique(data.warehouses, row => row.id === batch.warehouseId, 'Warehouse missing or ambiguous.');
    if (!['received', 'partially_received'].includes(order.status) || batch.recalled || batch.quantity <= 0 ||
        !text(batch.batchNumber) || order.items[0]?.itemId !== item.id ||
        order.items.filter(line => line.itemId === item.id).length !== 1 ||
        data.batches.filter(row => row.itemId === item.id && row.warehouseId === warehouse.id &&
          row.batchNumber === batch.batchNumber).length !== 1) return [];
    const received = fixed(order.items[0].receivedQuantity ?? 0, 1000);
    if (received > fixed(order.items[0].quantity, 1000)) return [];
    return data.auditLogs.flatMap(log => {
      if (log.action !== 'Goods Receipt' || log.entityType !== 'PurchaseOrder' || log.entityId !== order.id) return [];
      try {
        const receipt = verifiedReceipt(data, order, item, warehouse, batch, log.id);
        return receipt.limit <= received ? [{ id: receipt.id, timestamp: receipt.timestamp }] : [];
      } catch (error) {
        if (!(error instanceof ApprovalError)) throw error;
        return [];
      }
    });
  } catch (error) {
    if (!(error instanceof ApprovalError)) throw error;
    return [];
  }
}

export function planPurchaseReturn(ctx: ApprovalPostingContext, history: PurchaseReturnRecords) {
  requireEvidence(ctx.request.kind === purchaseReturnKind && ctx.request.status === 'approved', 'An approved purchase return is required.');
  const payload = ctx.request.payload as unknown as PurchaseReturnPayload;
  requireEvidence(payload && [payload.purchaseOrderId, payload.supplierId, payload.itemId, payload.warehouseId,
    payload.batchId, payload.receiptAuditId, payload.reason].every(text), 'Incomplete purchase return evidence.');
  const quantity = fixed(payload.quantity, 1000);
  requireEvidence(quantity > 0n, 'Return quantity must be positive.');
  const data = ctx.snapshot.data;
  const order = unique(data.purchaseOrders, row => row.id === payload.purchaseOrderId, 'Purchase order missing or ambiguous.');
  requireEvidence(order.supplierId === payload.supplierId && ['received', 'partially_received'].includes(order.status),
    'The purchase order must belong to the supplier and have been received.');
  unique(data.suppliers, row => row.id === payload.supplierId, 'Supplier missing or ambiguous.');
  const item = unique(data.inventory, row => row.id === payload.itemId, 'Item missing or ambiguous.');
  const warehouse = unique(data.warehouses, row => row.id === payload.warehouseId, 'Warehouse missing or ambiguous.');
  requireEvidence(order.items[0]?.itemId === item.id && order.items.filter(line => line.itemId === item.id).length === 1,
    'The receipt must identify one supported purchase order line.');
  const line = order.items[0];
  const received = fixed(line.receivedQuantity ?? 0, 1000);
  requireEvidence(received <= fixed(line.quantity, 1000), 'The purchase order received quantity is inconsistent.');
  const batch = unique(data.batches, row => row.id === payload.batchId, 'Batch missing or ambiguous.');
  requireEvidence(batch.itemId === item.id && batch.warehouseId === warehouse.id && !batch.recalled && text(batch.batchNumber),
    'The stock batch must match the item and warehouse and must not be recalled.');
  unique(data.batches, row => row.itemId === item.id && row.warehouseId === warehouse.id &&
    row.batchNumber === batch.batchNumber, 'Conflicting batch numbers make this lot ambiguous.');

  const receipt = verifiedReceipt(data, order, item, warehouse, batch, payload.receiptAuditId);
  const receiptLimit = receipt.limit;
  requireEvidence(receiptLimit <= received, 'Receipt quantity exceeds recorded PO receipts.');
  const priorReceipt = history.purchaseReturns.filter(row => row.receiptAuditId === receipt.id);
  const priorOrder = history.purchaseReturns.filter(row => row.purchaseOrderId === order.id && row.itemId === item.id);
  requireEvidence(quantity + sum(priorReceipt.map(row => fixed(row.quantity, 1000))) <= receiptLimit &&
    quantity + sum(priorOrder.map(row => fixed(row.quantity, 1000))) <= received,
    'Return exceeds the remaining received quantity.');

  const balances = data.stockLevels.filter(row => row.itemId === item.id);
  const balance = unique(balances, row => row.warehouseId === warehouse.id, 'Warehouse balance missing or ambiguous.');
  requireEvidence(new Set(balances.map(row => row.warehouseId)).size === balances.length &&
    balances.every(row => data.warehouses.filter(wh => wh.id === row.warehouseId).length === 1) &&
    sum(balances.map(row => fixed(row.quantity, 1000))) === fixed(item.currentStock, 1000),
    'Item and warehouse balances disagree. Reconcile this item before returning stock.');
  const lotQty = fixed(batch.quantity, 1000);
  const available = fixed(balance.quantity, 1000);
  const itemLots = data.batches.filter(row => row.itemId === item.id);
  requireEvidence(new Set(itemLots.map(row => row.id)).size === itemLots.length &&
    itemLots.every(lot => balances.some(row => row.warehouseId === lot.warehouseId)) &&
    balances.every(row => sum(itemLots.filter(lot => lot.warehouseId === row.warehouseId)
      .map(lot => fixed(lot.quantity, 1000))) <= fixed(row.quantity, 1000)) &&
    lotQty <= receiptLimit - sum(priorReceipt.map(row => fixed(row.quantity, 1000))) &&
    quantity <= lotQty && quantity <= available,
    'Lot stock or warehouse stock is insufficient or inconsistent.');
  const asQty = (value: bigint) => {
    const quantityOut = Number(value) / 1000;
    requireEvidence(fixed(quantityOut, 1000) === value, 'Updated quantity cannot be represented exactly.');
    return quantityOut;
  };
  const returned: PurchaseReturn = { ...record(ctx), purchaseOrderId: order.id, supplierId: order.supplierId,
    receiptAuditId: receipt.id, warehouseId: warehouse.id, batchId: batch.id, itemId: item.id,
    quantity: payload.quantity, reason: payload.reason };
  return { changes: {
    inventory: data.inventory.map(row => row === item ? { ...row, currentStock: asQty(fixed(row.currentStock, 1000) - quantity) } : row),
    stockLevels: data.stockLevels.map(row => row === balance ? { ...row, quantity: asQty(available - quantity) } : row),
    batches: data.batches.map(row => row === batch ? { ...row, quantity: asQty(lotQty - quantity) } : row),
    purchaseReturns: [...history.purchaseReturns, returned]
  }, effectIds: [returned.id] };
}

/** Invoice credits reduce payables. A refund returns previously paid cash without reopening a payable. */
export function projectSupplierReturnBalance(data: PersistedStoreData, history: PurchaseReturnRecords, invoiceId: string) {
  const invoice = unique(data.invoices, row => row.id === invoiceId && row.orderType === 'purchase' &&
    ['unpaid', 'partial', 'paid', 'overdue'].includes(row.status), 'An active linked purchase invoice is required.');
  const order = unique(data.purchaseOrders, row => row.id === invoice.orderId, 'Original purchase order is missing.');
  const total = fixed(invoice.totalAmount, 100);
  const payments = data.payments.filter(row => row.invoiceId === invoice.id);
  requireEvidence(new Set(payments.map(row => row.id)).size === payments.length, 'Payment references are ambiguous.');
  const paid = payments.length ? sum(payments.map(row => fixed(row.amount, 100))) : fixed(invoice.paidAmount, 100);
  const settlements = history.supplierCredits.filter(row => row.invoiceId === invoice.id);
  requireEvidence(new Set(settlements.map(row => row.id)).size === settlements.length && settlements.every(row => {
    const source = history.purchaseReturns.filter(physical => physical.id === row.purchaseReturnId);
    return source.length === 1 && source[0].purchaseOrderId === order.id && source[0].supplierId === order.supplierId &&
      row.supplierId === order.supplierId && (row.kind === 'credit' || row.kind === 'refund') && row.amountPaise > 0;
  }), 'Supplier settlement history does not match the original invoice.');
  const credited = sum(settlements.filter(row => row.kind === 'credit').map(row => fixed(row.amountPaise, 1)));
  const refunded = sum(settlements.filter(row => row.kind === 'refund').map(row => fixed(row.amountPaise, 1)));
  requireEvidence(paid <= total && credited <= total - paid && refunded <= paid,
    'Recorded supplier payments, credits, or refunds exceed the linked invoice amounts.');
  return {
    invoiceId, supplierId: order.supplierId, totalPaise: Number(total), paidPaise: Number(paid),
    creditedPaise: Number(credited), refundedPaise: Number(refunded), outstandingPaise: Number(total - paid - credited),
    netCashPaidPaise: Number(paid - refunded), paymentCount: payments.length
  };
}

export function planSupplierSettlement(ctx: ApprovalPostingContext, history: PurchaseReturnRecords) {
  requireEvidence(ctx.request.kind === supplierSettlementKind && ctx.request.status === 'approved', 'An approved supplier settlement is required.');
  const payload = ctx.request.payload as unknown as SupplierSettlementPayload;
  requireEvidence(payload && [payload.purchaseReturnId, payload.supplierId, payload.invoiceId, payload.evidenceReference].every(text) &&
    (payload.kind === 'credit' || payload.kind === 'refund') && Number.isSafeInteger(payload.amountPaise) && payload.amountPaise > 0,
    'Settlement requires positive whole paise and verifiable evidence.');
  const amount = BigInt(payload.amountPaise);
  const physical = unique(history.purchaseReturns, row => row.id === payload.purchaseReturnId, 'A posted physical return is required.');
  const data = ctx.snapshot.data;
  const order = unique(data.purchaseOrders, row => row.id === physical.purchaseOrderId, 'Original purchase order is missing.');
  requireEvidence(physical.supplierId === payload.supplierId && order.supplierId === payload.supplierId,
    'The supplier does not match the posted return and purchase order.');
  const invoice = unique(data.invoices, row => row.orderId === order.id && row.orderType === 'purchase' &&
    ['unpaid', 'partial', 'paid', 'overdue'].includes(row.status), 'An active linked purchase invoice is required.');
  requireEvidence(invoice.id === payload.invoiceId, 'The selected invoice is not the uniquely linked supplier invoice.');
  const line = unique(invoice.lines ?? [], row => row.itemId === physical.itemId, 'A uniquely priced invoice line is required.');
  const billed = fixed(line.quantity, 1000);
  const gross = fixed(line.lineTotal, 100);
  const invoiceTotal = fixed(invoice.totalAmount, 100);
  requireEvidence(billed > 0n && billed === fixed(order.items[0]?.receivedQuantity ?? 0, 1000) &&
    invoice.lines?.length === 1 && gross === invoiceTotal,
    'Invoice needs a single, fully receipt-matched priced line with an agreeing total.');
  const priorForReturn = history.supplierCredits.filter(row => row.purchaseReturnId === physical.id);
  requireEvidence(priorForReturn.every(row => row.invoiceId === invoice.id), 'The return already has settlement evidence against another invoice.');
  requireEvidence(!history.supplierCredits.some(row => row.supplierId === payload.supplierId &&
    row.evidenceReference.toLowerCase() === payload.evidenceReference.toLowerCase()), 'This supplier evidence reference was already used.');
  const allowed = gross * fixed(physical.quantity, 1000) / billed;
  const byInvoice = history.supplierCredits.filter(row => row.invoiceId === invoice.id);
  const used = (rows: SupplierCredit[]) => sum(rows.map(row => BigInt(row.amountPaise)));
  requireEvidence(used(priorForReturn) + amount <= allowed && used(byInvoice) + amount <= invoiceTotal, 'Settlement exceeds posted return value.');
  const balance = projectSupplierReturnBalance(data, history, invoice.id);
  requireEvidence(payload.kind !== 'refund' || balance.paymentCount > 0, 'Refund evidence requires a linked supplier payment.');
  const remaining = payload.kind === 'refund' ? balance.netCashPaidPaise : balance.outstandingPaise;
  requireEvidence(amount <= BigInt(remaining), 'Credit exceeds the outstanding balance or refund exceeds the recorded payment.');
  const settlement: SupplierCredit = { ...record(ctx), purchaseReturnId: physical.id, supplierId: physical.supplierId,
    invoiceId: invoice.id, kind: payload.kind, amountPaise: payload.amountPaise, evidenceReference: payload.evidenceReference };
  return { changes: { supplierCredits: [...history.supplierCredits, settlement] }, effectIds: [settlement.id] };
}

// The coordinator binds these pure planners to the shared persisted schema once the new keys exist.
export const purchaseReturnPolicy = {
  makerPermissions: ['receivePO'], postingPermissions: ['receivePO', 'makeAdjustments'],
  writableCollections: ['inventory', 'stockLevels', 'batches', 'purchaseReturns']
} as const satisfies Omit<ApprovalPolicy, 'writableCollections' | 'planPosting'> & { writableCollections: readonly string[] };

export const supplierSettlementPolicy = {
  makerPermissions: ['receivePO', 'recordPayment'], postingPermissions: ['receivePO', 'recordPayment'],
  writableCollections: ['supplierCredits']
} as const satisfies Omit<ApprovalPolicy, 'writableCollections' | 'planPosting'> & { writableCollections: readonly string[] };

export type PurchaseReturnSnapshot = PersistedStoreData & PurchaseReturnRecords;
