import type { AuditLog, InventoryItem, Invoice, InvoiceLine, PurchaseOrder, Supplier } from '../types';
import { can, type UserLike } from './permissions';

const matchStates = [
  'Matched', 'Pending receipt', 'Pending supplier bill', 'Quantity mismatch', 'Price mismatch', 'Tax mismatch', 'Requires review'
] as const;
type MatchState = typeof matchStates[number];
export { matchStates };

interface Decimal {
  digits: bigint;
  scale: number;
}
const zero: Decimal = { digits: 0n, scale: 0 };

function decimal(value: unknown): Decimal | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  const [coefficient, exponent = '0'] = value.toString().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  const scale = fraction.length - Number(exponent);
  const digits = BigInt(whole + fraction);
  return scale < 0 ? { digits: digits * 10n ** BigInt(-scale), scale: 0 } : { digits, scale };
}

function combine(left: Decimal, right: Decimal, sign: bigint): Decimal {
  const scale = Math.max(left.scale, right.scale);
  return {
    digits: left.digits * 10n ** BigInt(scale - left.scale) + sign * right.digits * 10n ** BigInt(scale - right.scale),
    scale
  };
}

const add = (a: Decimal, b: Decimal) => combine(a, b, 1n);
const difference = (a: Decimal, b: Decimal) => combine(a, b, -1n);
const multiply = (a: Decimal, b: Decimal): Decimal => ({ digits: a.digits * b.digits, scale: a.scale + b.scale });
const abs = (value: bigint) => value < 0n ? -value : value;

function roundAt(value: Decimal, scale: number): bigint {
  if (value.scale <= scale) return value.digits * 10n ** BigInt(scale - value.scale);
  const divisor = 10n ** BigInt(value.scale - scale);
  const result = (abs(value.digits) + divisor / 2n) / divisor;
  return value.digits < 0n ? -result : result;
}

function decimalText(value: Decimal | undefined): string {
  if (!value) return 'Unavailable';
  const digits = abs(value.digits).toString().padStart(value.scale + 1, '0');
  const sign = value.digits < 0n ? '−' : '';
  if (!value.scale) return sign + digits;
  const fraction = digits.slice(-value.scale).replace(/0+$/, '');
  return sign + digits.slice(0, -value.scale) + (fraction ? '.' + fraction : '');
}

const indianNumber = new Intl.NumberFormat('en-IN');
export function matchMoney(paise: bigint | undefined): string {
  if (paise === undefined) return 'Unavailable';
  const value = abs(paise);
  return (paise < 0n ? '−' : '') + '₹' + indianNumber.format(value / 100n) + '.' + (value % 100n).toString().padStart(2, '0');
}

export function quotedPrice(value: unknown): string {
  const rate = decimal(value);
  return rate ? '₹' + decimalText(rate) : 'Unavailable';
}

export function parseMatchTolerance(input: string): bigint | undefined {
  const clean = input.trim();
  if (!/^\d{1,6}(\.\d{1,2})?$/.test(clean)) return undefined;
  const [rupees, paise = ''] = clean.split('.');
  return BigInt(rupees + paise.padEnd(2, '0'));
}

type FindingKind = 'quantity' | 'price' | 'tax' | 'evidence';
interface Finding {
  kind: FindingKind;
  message: string;
}

export interface MatchingLine {
  itemId: string;
  label: string;
  ordered: string;
  received: string;
  billed: string;
  receiptDifference: string;
  billedDifference: string;
  poUnitPrice: string;
  poLineTotal: bigint | undefined;
  billExpectedSubtotal: bigint | undefined;
  billRecordedSubtotal: bigint | undefined;
  billSubtotalDifference: bigint | undefined;
  billPrices: { invoiceId: string; unitPrice: string; difference: bigint | undefined; percentage: string | undefined }[];
  findings: Finding[];
}

interface DocComparison {
  invoice: Invoice;
  lineTotal: bigint | undefined;
  extraDifference: bigint | undefined;
}

export interface ThreeWayMatch {
  key: string;
  order: PurchaseOrder | undefined;
  supplierName: string;
  invoices: Invoice[];
  documents: DocComparison[];
  receipts: AuditLog[];
  lines: MatchingLine[];
  findings: Finding[];
  status: MatchState;
  evidence: string;
  hasUnverifiedSupplier: boolean;
}

interface BilledLine {
  invoiceId: string;
  data: InvoiceLine;
}
interface Source {
  orders: readonly PurchaseOrder[];
  invoices: readonly Invoice[];
  suppliers: readonly Supplier[];
  inventory: readonly InventoryItem[];
  auditLogs: readonly AuditLog[];
  tolerance: bigint;
}

export function canViewThreeWayMatch(user: UserLike | null | undefined): boolean {
  return can(user, 'viewFinancials') && can(user, 'viewReports');
}

export function canReviewThreeWayMatch(user: UserLike | null | undefined): boolean {
  return canViewThreeWayMatch(user) && can(user, 'manageAuditLogs');
}

function grouped<T>(records: readonly T[], key: (value: T) => string | undefined): Map<string, T[]> {
  const result = new Map<string, T[]>();
  for (const record of records) {
    const id = key(record);
    if (!id) continue;
    const list = result.get(id);
    if (list) list.push(record);
    else result.set(id, [record]);
  }
  return result;
}

function sumValues<T>(records: readonly T[], valueOf: (value: T) => unknown): Decimal | undefined {
  let total = zero;
  for (const record of records) {
    const value = decimal(valueOf(record));
    if (!value) return undefined;
    total = add(total, value);
  }
  return total;
}

function percentChange(value: Decimal, base: Decimal): string | undefined {
  if (!base.digits) return undefined;
  const numerator = value.digits * 10n ** BigInt(base.scale + 4);
  const denominator = base.digits * 10n ** BigInt(value.scale);
  const points = (abs(numerator) + denominator / 2n) / denominator;
  return decimalText({ digits: numerator < 0n ? -points : points, scale: 2 }) + '%';
}

function compareLine(
  itemId: string,
  orderedLines: readonly PurchaseOrder['items'][number][],
  billLines: readonly BilledLine[],
  item: InventoryItem | undefined,
  open: boolean,
  hasInvoices: boolean,
  tolerance: bigint
): MatchingLine {
  const findings: Finding[] = [];
  const ordered = sumValues(orderedLines, line => line.quantity);
  const received = sumValues(orderedLines, line => line.receivedQuantity);
  const billed = hasInvoices ? sumValues(billLines, line => line.data.quantity) : undefined;
  const receiptDifference = received && ordered ? difference(received, ordered) : undefined;
  const billedDifference = billed && received ? difference(billed, received) : undefined;
  if (!ordered || (!billed && hasInvoices)) findings.push({ kind: 'evidence', message: 'Missing or invalid ordered or billed quantity.' });
  if (!received && !open) findings.push({ kind: 'evidence', message: 'The closed order has no reliable recorded receipt quantity for this item.' });
  if (receiptDifference && (receiptDifference.digits > 0n || (!open && receiptDifference.digits < 0n))) {
    findings.push({ kind: 'quantity', message: receiptDifference.digits > 0n
      ? 'Recorded receipt quantity exceeds the order.' : 'Recorded receipt is short on a closed order.' });
  }
  if (billedDifference && (billedDifference.digits > 0n || (!open && billedDifference.digits < 0n))) {
    findings.push({ kind: 'quantity', message: billedDifference.digits > 0n
      ? 'Billed quantity exceeds recorded receipts.' : 'Billed quantity is below recorded receipts.' });
  }
  if (!orderedLines.length) findings.push({ kind: 'quantity', message: 'The item appears on a bill but not on this purchase order.' });

  const rate = decimal(orderedLines[0]?.rate);
  const poRate = rate && orderedLines.every(line => {
    const other = decimal(line.rate);
    return other && difference(other, rate).digits === 0n;
  }) ? rate : undefined;
  if (!poRate && orderedLines.length) findings.push({ kind: 'evidence', message: 'No unambiguous PO unit price is recorded for this item.' });

  const baseUom = typeof item?.uqc === 'string' ? item.uqc.trim().toUpperCase() : '';
  if (baseUom && billLines.some(line => typeof line.data.uqc === 'string' && line.data.uqc.trim()
    && line.data.uqc.trim().toUpperCase() !== baseUom)) {
    findings.push({ kind: 'evidence', message: 'A billed unit code differs from the item master. Verify quantities before relying on this comparison.' });
  }

  const billPrices: MatchingLine['billPrices'] = [];
  let expectedSubtotal = 0n;
  let recordedSubtotal = 0n;
  let validExpected = hasInvoices && poRate !== undefined;
  let validRecorded = hasInvoices;
  for (const { invoiceId, data } of billLines) {
    const unitPrice = decimal(data.unitPrice);
    const quantity = decimal(data.quantity);
    const taxable = decimal(data.taxableAmount);
    if (!unitPrice || !quantity || !taxable) {
      findings.push({ kind: 'evidence', message: invoiceId + ' has incomplete price or taxable-subtotal evidence.' });
    }
    if (unitPrice) {
      const delta = poRate ? difference(unitPrice, poRate) : undefined;
      const paiseDelta = delta ? roundAt(delta, 2) : undefined;
      billPrices.push({
        invoiceId, unitPrice: quotedPrice(data.unitPrice), difference: paiseDelta,
        percentage: delta && poRate ? percentChange(delta, poRate) : undefined
      });
      if (paiseDelta !== undefined && abs(paiseDelta) > tolerance) {
        findings.push({ kind: 'price', message: invoiceId + ' billed unit price differs from the PO beyond tolerance.' });
      }
    }
    if (poRate && quantity) expectedSubtotal += roundAt(multiply(poRate, quantity), 2);
    else validExpected = false;
    if (taxable) recordedSubtotal += roundAt(taxable, 2);
    else validRecorded = false;
    if (taxable && quantity && unitPrice && abs(roundAt(taxable, 2) - roundAt(multiply(quantity, unitPrice), 2)) > tolerance) {
      findings.push({ kind: 'price', message: invoiceId + ' recorded taxable subtotal differs from its billed quantity × unit price.' });
    }
  }
  const billSubtotalDifference = validExpected && validRecorded ? recordedSubtotal - expectedSubtotal : undefined;
  if (billSubtotalDifference !== undefined && abs(billSubtotalDifference) > tolerance) {
    findings.push({ kind: 'price', message: 'Billed taxable subtotal differs from billed quantity × PO unit price beyond tolerance.' });
  }
  return {
    itemId, label: item?.name ?? itemId, ordered: decimalText(ordered), received: decimalText(received),
    billed: decimalText(billed), receiptDifference: decimalText(receiptDifference), billedDifference: decimalText(billedDifference),
    poUnitPrice: poRate ? '₹' + decimalText(poRate) : 'Unavailable',
    poLineTotal: ordered && poRate ? roundAt(multiply(ordered, poRate), 2) : undefined,
    billExpectedSubtotal: validExpected ? expectedSubtotal : undefined,
    billRecordedSubtotal: validRecorded ? recordedSubtotal : undefined,
    billSubtotalDifference, billPrices, findings
  };
}

function inspectDocument(invoice: Invoice, tolerance: bigint, findings: Finding[]): DocComparison {
  const lines = Array.isArray(invoice.lines) ? invoice.lines : [];
  if (!lines.length) {
    findings.push({ kind: 'evidence', message: invoice.id + ' has no recorded bill lines.' });
    return { invoice, lineTotal: undefined, extraDifference: undefined };
  }
  const taxes = { cgst: 0n, sgst: 0n, igst: 0n };
  let lineTotal: bigint | undefined = 0n;
  let taxesComplete = true;
  for (const line of lines) {
    if (!line || typeof line.itemId !== 'string' || !line.itemId) {
      findings.push({ kind: 'evidence', message: invoice.id + ' has a bill line without an item reference.' });
    }
    const total = decimal(line?.lineTotal);
    const taxable = decimal(line?.taxableAmount);
    if (total && lineTotal !== undefined) lineTotal += roundAt(total, 2);
    else lineTotal = undefined;
    const parts = ['cgst', 'sgst', 'igst'] as const;
    const components = parts.map(key => decimal(line?.[key]));
    const gstRate = decimal(line?.gstRate);
    if (taxable && total && gstRate && components.every(component => component !== undefined)) {
      const tax = components.reduce((sum, component, index) => {
        const value = roundAt(component!, 2);
        taxes[parts[index]] += value;
        return sum + value;
      }, 0n);
      const rateTax = roundAt(multiply(taxable, gstRate), 0);
      if (abs(tax - rateTax) > tolerance || abs(roundAt(total, 2) - roundAt(taxable, 2) - tax) > tolerance) {
        findings.push({ kind: 'tax', message: invoice.id + ' has inconsistent recorded tax, rate or line total.' });
      }
    } else {
      taxesComplete = false;
    }
  }
  if (!taxesComplete) findings.push({ kind: 'evidence', message: invoice.id + ' lacks complete line tax or total evidence.' });
  if (taxesComplete) {
    for (const key of ['cgst', 'sgst', 'igst'] as const) {
      if (invoice[key] === undefined) continue;
      const header = decimal(invoice[key]);
      if (!header || abs(roundAt(header, 2) - taxes[key]) > tolerance) {
        findings.push({ kind: 'tax', message: invoice.id + ' header ' + key.toUpperCase() + ' differs from its line tax.' });
      }
    }
  }
  const total = decimal(invoice.totalAmount);
  const extraDifference = total && lineTotal !== undefined ? roundAt(total, 2) - lineTotal : undefined;
  if (extraDifference !== undefined && abs(extraDifference) > tolerance) {
    findings.push({ kind: 'evidence', message: invoice.id + ' bill total differs from its recorded lines. The source does not identify the difference as freight or another charge.' });
  }
  return { invoice, lineTotal, extraDifference };
}

function matchingState(open: boolean, invoices: readonly Invoice[], findings: Finding[]): MatchState {
  if (findings.some(finding => finding.kind === 'quantity')) return 'Quantity mismatch';
  if (findings.some(finding => finding.kind === 'price')) return 'Price mismatch';
  if (findings.some(finding => finding.kind === 'tax')) return 'Tax mismatch';
  if (findings.some(finding => finding.kind === 'evidence')) return 'Requires review';
  if (open) return 'Pending receipt';
  if (!invoices.length) return 'Pending supplier bill';
  return 'Matched';
}

export function comparePurchases({ orders, invoices, suppliers, inventory, auditLogs, tolerance }: Source): ThreeWayMatch[] {
  const knownSuppliers = new Map(suppliers.map(supplier => [supplier.id, supplier.name]));
  const knownItems = new Map(inventory.map(item => [item.id, item]));
  const ordersById = grouped(orders, order => order?.id);
  const activeInvoices = invoices.filter(invoice => invoice?.orderType === 'purchase' && invoice.status !== 'void' && invoice.status !== 'draft');
  const billIds = grouped(activeInvoices, invoice => invoice.id);
  const billsByOrder = grouped(activeInvoices, invoice => invoice.orderId || undefined);
  const receiptsByOrder = grouped(auditLogs,
    log => log?.action === 'Goods Receipt' && log.entityType === 'PurchaseOrder' ? log.entityId : undefined);
  const comparisons: ThreeWayMatch[] = [];
  for (const [key, orderRecords] of ordersById) {
    const order = orderRecords[0];
    const candidates = billsByOrder.get(key) ?? [];
    const receipts = receiptsByOrder.get(key) ?? [];
    const findings: Finding[] = [];
    const supplierName = knownSuppliers.get(order.supplierId);
    if (orderRecords.length !== 1) findings.push({ kind: 'evidence', message: 'The purchase order reference is ambiguous.' });
    if (!supplierName) findings.push({ kind: 'evidence', message: 'The PO supplier could not be found.' });
    if (order.status === 'cancelled') findings.push({ kind: 'evidence', message: 'This purchase order is cancelled.' });

    const verifiedBills = candidates.filter(invoice => {
      if (!invoice.id || billIds.get(invoice.id)?.length !== 1) {
        findings.push({ kind: 'evidence', message: 'A supplier bill reference is missing or duplicated. Its quantities were excluded.' });
        return false;
      }
      if (!['unpaid', 'partial', 'paid', 'overdue'].includes(invoice.status)) {
        findings.push({ kind: 'evidence', message: invoice.id + ' has an unsupported bill status. Its quantities were excluded.' });
        return false;
      }
      // An imported record may carry a supplier reference outside the shared Invoice type.
      // A contradictory reference can reject a link, but a missing one never proves identity.
      const supplierId = (invoice as Invoice & { supplierId?: unknown }).supplierId;
      if (supplierId != null && supplierId !== order.supplierId) {
        findings.push({ kind: 'evidence', message: invoice.id + ' references a different supplier than the purchase order.' });
        return false;
      }
      return true;
    });
    const hasUnverifiedSupplier = verifiedBills.some(invoice => (invoice as Invoice & { supplierId?: unknown }).supplierId == null);
    const documents = verifiedBills.map(invoice => inspectDocument(invoice, tolerance, findings));

    const orderItems = (Array.isArray(order.items) ? order.items : []).filter(line => line && typeof line.itemId === 'string' && !!line.itemId);
    if (!orderItems.length || orderItems.length !== order.items?.length) {
      findings.push({ kind: 'evidence', message: 'The purchase order has incomplete line references.' });
    }
    const orderLines = grouped(orderItems, line => line.itemId);
    const billedLines = grouped(verifiedBills.flatMap(invoice => (Array.isArray(invoice.lines) ? invoice.lines : [])
      .filter(line => line && typeof line.itemId === 'string' && !!line.itemId)
      .map(data => ({ invoiceId: invoice.id, data }))), line => line.data.itemId);
    const open = order.status === 'draft' || order.status === 'pending' || order.status === 'partially_received';
    // An invoice with absent lines cannot establish any item’s billed quantity.
    const billingComplete = verifiedBills.length > 0 && verifiedBills.every(invoice =>
      Array.isArray(invoice.lines) && invoice.lines.length > 0 &&
      invoice.lines.every(line => line && typeof line.itemId === 'string' && !!line.itemId));
    const lines = Array.from(new Set([...orderLines.keys(), ...billedLines.keys()]), itemId =>
      compareLine(itemId, orderLines.get(itemId) ?? [], billedLines.get(itemId) ?? [], knownItems.get(itemId), open, billingComplete, tolerance));
    for (const line of lines) findings.push(...line.findings);
    const unsupportedOrderState = !open && order.status !== 'received' && order.status !== 'cancelled';
    if (unsupportedOrderState) findings.push({ kind: 'evidence', message: 'The purchase order status is missing or unsupported.' });
    const wrongLink = orderRecords.length !== 1 || !supplierName || verifiedBills.length !== candidates.length ||
      order.status === 'cancelled' || unsupportedOrderState;
    const status = wrongLink ? 'Requires review' : matchingState(open, verifiedBills, findings);
    const evidence = fingerprint({
      tolerance: tolerance.toString(),
      order: orderRecords.map(record => [record.id, record.date, record.supplierId, record.status, record.items]),
      bills: candidates.map(bill => [bill.id, bill.date, bill.orderId, bill.totalAmount, bill.lines, bill.cgst, bill.sgst, bill.igst,
        (bill as Invoice & { supplierId?: unknown }).supplierId]).sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      receiptIds: receipts.map(receipt => receipt.id).sort(),
      units: lines.map(line => [line.itemId, knownItems.get(line.itemId)?.uqc]),
      supplierFound: Boolean(supplierName), status
    });
    comparisons.push({ key, order, supplierName: supplierName ?? 'Unknown supplier', invoices: candidates,
      documents, receipts, lines, findings, status, evidence, hasUnverifiedSupplier });
  }
  for (const [key, bills] of billsByOrder) {
    if (ordersById.has(key)) continue;
    comparisons.push(orphanMatch(key, bills, tolerance));
  }
  for (const [key, bills] of grouped(activeInvoices.filter(invoice => !invoice.orderId), invoice => invoice.id)) {
    comparisons.push(orphanMatch('Unlinked bill ' + key, bills, tolerance));
  }
  return comparisons;
}

function orphanMatch(key: string, invoices: Invoice[], tolerance: bigint): ThreeWayMatch {
  return { key, order: undefined, supplierName: 'Unknown supplier', invoices, documents: [], receipts: [], lines: [],
    findings: [{ kind: 'evidence', message: 'The supplier bill does not link to an available purchase order.' }],
    status: 'Requires review', evidence: fingerprint([tolerance.toString(), invoices]), hasUnverifiedSupplier: true };
}

// FNV-1a 64 keeps review markers compact without copying invoices or POs into the audit trail.
function fingerprint(value: unknown): string {
  let hash = 0xcbf29ce484222325n;
  const bytes = new TextEncoder().encode(JSON.stringify(value));
  for (const byte of bytes) hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  return 'v1-' + hash.toString(16).padStart(16, '0');
}

export type ReviewOutcome = 'Reviewed' | 'Resolved';
export type MatchAudit = (action: string, entityType: string, entityId: string, details: string) => void;
export interface MatchingReview {
  outcome: ReviewOutcome;
  reason: string;
  evidence: string;
  log: AuditLog;
}

const reviewPrefix = 'Three-way matching evidence: ';
const reviewEntity = 'Three-Way Matching';

export function matchingReviews(logs: readonly AuditLog[], key: string): MatchingReview[] {
  return logs.flatMap(log => {
    if (log?.entityType !== reviewEntity || log.entityId !== key || typeof log.timestamp !== 'string' || typeof log.details !== 'string' ||
      !log.details.startsWith(reviewPrefix)) return [];
    try {
      const details: unknown = JSON.parse(log.details.slice(reviewPrefix.length));
      if (!details || typeof details !== 'object') return [];
      const { outcome, reason, evidence } = details as Partial<MatchingReview>;
      if ((outcome !== 'Reviewed' && outcome !== 'Resolved') || log.action !== 'Three-way matching: ' + outcome ||
        typeof reason !== 'string' || typeof evidence !== 'string') return [];
      return [{ log, outcome, reason, evidence }];
    } catch {
      return [];
    }
  }).sort((a, b) => b.log.timestamp.localeCompare(a.log.timestamp));
}

export function recordMatchingReview(
  match: ThreeWayMatch,
  outcome: ReviewOutcome,
  reason: string,
  user: UserLike | null | undefined,
  audit: MatchAudit
): boolean {
  const trimmed = reason.trim();
  if (!user?.id || !canReviewThreeWayMatch(user) || match.status === 'Matched' || !trimmed || trimmed.length > 300 ||
    (outcome !== 'Reviewed' && outcome !== 'Resolved')) return false;
  audit('Three-way matching: ' + outcome, reviewEntity, match.key,
    reviewPrefix + JSON.stringify({ outcome, reason: trimmed, evidence: match.evidence }));
  return true;
}
