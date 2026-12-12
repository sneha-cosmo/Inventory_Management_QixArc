import { approvalObject, isApprovalId, type ApprovalEvent, type ApprovalWorkflowState } from '../rules/approvalWorkflow';

interface PostedRecord { id: string; operationId: string; requestId: string; postedAt: string; postedBy: string }
export interface StockTakeLine {
  itemId: string; warehouseId: string; batchId?: string; expected: number; counted: number;
  variance: number; counts: number[]; adjustmentId?: string;
}
export interface StockTakeRecord extends PostedRecord { lines: StockTakeLine[] }
export type QuarantineCondition = 'faulty' | 'damaged' | 'expired' | 'unsellable';
export interface SalesReturnLine {
  lineIndex: number; itemId: string; warehouseId: string; batchId?: string; quantity: number;
  resalableQuantity: number; quarantine: { condition: QuarantineCondition; quantity: number }[];
}
export interface SalesReturnRecord extends PostedRecord { invoiceId: string; customerId: string; reason: string; lines: SalesReturnLine[] }
interface MoneyBreakdown { taxablePaise: number; cgstPaise: number; sgstPaise: number; igstPaise: number; totalPaise: number }
export interface CreditNoteLine extends MoneyBreakdown { lineIndex: number; itemId: string; quantity: number; gstRate: number }
export interface CreditNoteRecord extends PostedRecord, MoneyBreakdown {
  returnId: string; invoiceId: string; customerId: string; lines: CreditNoteLine[];
}
export interface CustomerRefundRecord extends PostedRecord {
  invoiceId: string; customerId: string; creditNoteId: string; amountPaise: number;
  method: 'cash' | 'bank_transfer' | 'check' | 'other'; reference: string;
}
export interface ReturnDispositionRecord extends PostedRecord {
  returnId: string; invoiceId: string; itemId: string; warehouseId: string; lineIndex: number;
  condition: QuarantineCondition; quantity: number; status: 'quarantined';
}
export interface PurchaseReturnRecord extends PostedRecord {
  purchaseOrderId: string; supplierId: string; receiptAuditId: string; warehouseId: string;
  batchId: string; itemId: string; quantity: number; reason: string;
}
export interface SupplierCreditRecord extends PostedRecord {
  purchaseReturnId: string; supplierId: string; invoiceId: string; kind: 'credit' | 'refund';
  amountPaise: number; evidenceReference: string;
}
export interface PostingRecords {
  stockTakes: StockTakeRecord[];
  salesReturns: SalesReturnRecord[];
  creditNotes: CreditNoteRecord[];
  customerRefunds: CustomerRefundRecord[];
  returnDispositions: ReturnDispositionRecord[];
  purchaseReturns: PurchaseReturnRecord[];
  supplierCredits: SupplierCreditRecord[];
}

export function normalizePostingRecords(data?: Partial<PostingRecords>): PostingRecords {
  return {
    stockTakes: data?.stockTakes ?? [], salesReturns: data?.salesReturns ?? [],
    creditNotes: data?.creditNotes ?? [], customerRefunds: data?.customerRefunds ?? [],
    returnDispositions: data?.returnDispositions ?? [], purchaseReturns: data?.purchaseReturns ?? [],
    supplierCredits: data?.supplierCredits ?? []
  };
}

export function matchesPostingRecords(left?: Partial<PostingRecords>, right?: Partial<PostingRecords>) {
  return JSON.stringify(normalizePostingRecords(left)) === JSON.stringify(normalizePostingRecords(right));
}

const text = (value: unknown, length = 256): value is string =>
  typeof value === 'string' && !!value.trim() && value.length <= length;
const integer = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value);
const nonnegativeInt = (value: unknown): value is number => integer(value) && value >= 0;
function scaled(value: unknown, precision: number): bigint | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return;
  const units = Math.round(value * precision);
  if (Number.isSafeInteger(units) && units / precision === value) return BigInt(units);
}
const amount = (value: unknown) => integer(value) && value > 0;
const quantity = (value: unknown, precision: number, minimum = 1n) => (scaled(value, precision) ?? -1n) >= minimum;
const condition = (value: unknown) => value === 'faulty' || value === 'damaged' || value === 'expired' || value === 'unsellable';
const reference = (value: unknown) => text(value, 128);
const newRows = (value: unknown, check: (row: Record<string, unknown>) => boolean) =>
  Array.isArray(value) && value.length > 0 && value.every(row => approvalObject(row) && check(row));
const location = (row: Record<string, unknown>) =>
  text(row.itemId) && text(row.warehouseId) && (row.batchId === undefined || text(row.batchId));
const sourceLine = (row: Record<string, unknown>) => nonnegativeInt(row.lineIndex) && text(row.itemId);
const moneyKeys = ['taxablePaise', 'cgstPaise', 'sgstPaise', 'igstPaise'] as const;
const hasMoney = (row: Record<string, unknown>) =>
  nonnegativeInt(row.totalPaise) && moneyKeys.every(key => nonnegativeInt(row[key])) &&
  moneyKeys.reduce((sum, key) => sum + BigInt(row[key] as number), 0n) === BigInt(row.totalPaise);

function stockTakeLine(row: Record<string, unknown>) {
  const expected = scaled(row.expected, 1000), counted = scaled(row.counted, 1000), variance = scaled(row.variance, 1000);
  return location(row) && expected !== undefined && expected >= 0n && counted !== undefined && counted >= 0n &&
    variance === counted - expected && Array.isArray(row.counts) && row.counts.length > 0 &&
    row.counts.every(count => quantity(count, 1000, 0n)) && row.counts.at(-1) === row.counted &&
    (variance === 0n ? row.adjustmentId === undefined : isApprovalId(row.adjustmentId));
}

function salesReturnLine(row: Record<string, unknown>) {
  return location(row) && sourceLine(row) && quantity(row.quantity, 1000000) &&
    quantity(row.resalableQuantity, 1000000, 0n) && Array.isArray(row.quarantine) &&
    row.quarantine.every(entry => approvalObject(entry) && condition(entry.condition) && quantity(entry.quantity, 1000000)) &&
    row.quarantine.reduce((sum, entry) => sum + scaled(entry.quantity, 1000000)!, scaled(row.resalableQuantity, 1000000)!) ===
    scaled(row.quantity, 1000000);
}

const validators: Record<keyof PostingRecords, (row: Record<string, unknown>) => boolean> = {
  stockTakes: row => newRows(row.lines, stockTakeLine),
  salesReturns: row => text(row.invoiceId) && text(row.customerId) && text(row.reason, 1024) && newRows(row.lines, salesReturnLine),
  creditNotes: row => text(row.returnId) && text(row.invoiceId) && text(row.customerId) && amount(row.totalPaise) && hasMoney(row) &&
    newRows(row.lines, line => sourceLine(line) && quantity(line.quantity, 1000000) &&
      typeof line.gstRate === 'number' && Number.isFinite(line.gstRate) && line.gstRate >= 0 && hasMoney(line)) &&
    [...moneyKeys, 'totalPaise'].every(key =>
      (row.lines as Record<string, number>[]).reduce((total, line) => total + BigInt(line[key]), 0n) === BigInt(row[key] as number)),
  customerRefunds: row => text(row.invoiceId) && text(row.customerId) && text(row.creditNoteId) && amount(row.amountPaise) &&
    ['cash', 'bank_transfer', 'check', 'other'].some(value => value === row.method) && reference(row.reference),
  returnDispositions: row => text(row.returnId) && text(row.invoiceId) && text(row.warehouseId) &&
    sourceLine(row) && condition(row.condition) && quantity(row.quantity, 1000000) && row.status === 'quarantined',
  purchaseReturns: row => text(row.purchaseOrderId) && text(row.supplierId) && text(row.receiptAuditId) &&
    location(row) && text(row.batchId) && quantity(row.quantity, 1000) && reference(row.reason),
  supplierCredits: row => text(row.purchaseReturnId) && text(row.supplierId) && text(row.invoiceId) &&
    (row.kind === 'credit' || row.kind === 'refund') && amount(row.amountPaise) && reference(row.evidenceReference)
};

const workflowKind: Record<keyof PostingRecords, string> = {
  stockTakes: 'stock-take', salesReturns: 'sales-return', creditNotes: 'sales-return',
  customerRefunds: 'customer-refund', returnDispositions: 'sales-return', purchaseReturns: 'purchase-return',
  supplierCredits: 'supplier-return-settlement'
};

/** Call after validating the workflow event log. Legacy backups may omit these arrays. */
export function validatePostingRecords(value: Record<string, unknown>, approval?: ApprovalWorkflowState): string | undefined {
  const keys = Object.keys(validators) as (keyof PostingRecords)[];
  const created = new Map<string, string>(), posts = new Map<string, ApprovalEvent>();
  for (const event of approval?.events ?? []) {
    if (event.command.action === 'create') created.set(event.command.requestId, event.command.kind);
    if (event.command.action === 'post') posts.set(event.command.commandId, event);
  }
  const ids = new Set<string>();
  const counts = new Map<string, Map<keyof PostingRecords, number>>();
  for (const key of keys) {
    const entries = value[key];
    if (entries === undefined) continue;
    if (!Array.isArray(entries)) return 'Backup data.' + key + ' must be an array.';
    for (const row of entries) {
      if (!approvalObject(row) || !isApprovalId(row.id) || ids.has(row.id) || !isApprovalId(row.operationId) ||
        !isApprovalId(row.requestId) || !isApprovalId(row.postedBy) || !text(row.postedAt) ||
        !Number.isFinite(Date.parse(row.postedAt)) || !validators[key](row)) {
        return 'Invalid or duplicate posted record in backup data.' + key + '.';
      }
      const post = posts.get(row.operationId);
      if (!post || post.command.requestId !== row.requestId || post.actorId !== row.postedBy ||
        created.get(row.requestId) !== workflowKind[key] || !post.effectIds?.includes(row.id)) {
        return 'Backup data.' + key + ' has a posted record without its matching approval effect.';
      }
      ids.add(row.id);
      const operation = counts.get(row.operationId) ?? new Map<keyof PostingRecords, number>();
      operation.set(key, (operation.get(key) ?? 0) + 1);
      counts.set(row.operationId, operation);
    }
  }
  for (const [id, event] of posts) {
    const kind = created.get(event.command.requestId);
    const expected = keys.filter(key => workflowKind[key] === kind && key !== 'returnDispositions');
    if (expected.some(key => counts.get(id)?.get(key) !== 1)) {
      return 'Backup approval posting does not include its required business records.';
    }
  }
  const data = normalizePostingRecords(value as Partial<PostingRecords>);
  const returns = new Map(data.salesReturns.map(row => [row.id, row]));
  const notes = new Map(data.creditNotes.map(row => [row.id, row]));
  const purchases = new Map(data.purchaseReturns.map(row => [row.id, row]));
  for (const note of data.creditNotes) {
    const source = returns.get(note.returnId);
    if (!source || source.operationId !== note.operationId || source.invoiceId !== note.invoiceId || source.customerId !== note.customerId ||
        !note.lines.every(line => source.lines.some(row => row.lineIndex === line.lineIndex && row.itemId === line.itemId))) {
      return 'Credit note does not match its saved sales return.';
    }
  }
  const dispositionCounts = new Map<string, number>();
  for (const row of data.returnDispositions) {
    dispositionCounts.set(row.returnId, (dispositionCounts.get(row.returnId) ?? 0) + 1);
    const source = returns.get(row.returnId);
    if (!source || source.operationId !== row.operationId || source.invoiceId !== row.invoiceId ||
        !source.lines.some(line => line.itemId === row.itemId && line.warehouseId === row.warehouseId &&
          line.lineIndex === row.lineIndex && line.quarantine.some(entry => entry.condition === row.condition && entry.quantity === row.quantity))) {
      return 'Quarantine record does not match its saved sales return.';
    }
  }
  for (const source of data.salesReturns) {
    if ((dispositionCounts.get(source.id) ?? 0) !== source.lines.reduce((sum, line) => sum + line.quarantine.length, 0)) {
      return 'Saved sales return does not include all quarantine records.';
    }
  }
  for (const refund of data.customerRefunds) {
    const note = notes.get(refund.creditNoteId);
    if (!note || note.invoiceId !== refund.invoiceId || note.customerId !== refund.customerId) {
      return 'Refund does not match its saved credit note.';
    }
  }
  for (const settlement of data.supplierCredits) {
    if (purchases.get(settlement.purchaseReturnId)?.supplierId !== settlement.supplierId) {
      return 'Supplier settlement does not match its saved purchase return.';
    }
  }
}
