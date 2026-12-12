import { approvalBinding, ApprovalError, isApprovalId } from '../../rules/approvalWorkflow';
import { Clock } from '../../rules/clock';
import type { ApprovalPolicy, ApprovalPostingContext } from '../../services/approvalEngine';
import type { Batch, Invoice, StockLevel } from '../../types';
import {
  collectCreditComponents, integerPaise, invalidSalesReturn, invoiceComponentBudgets, paiseSum,
  proportionalCredit, quantityUnits, quantityValue, rupeeToPaise
} from './salesReturnMoney';
import {
  quarantineConditions, type CustomerRefundDraft, type CustomerRefundEvidence,
  type SalesCreditLine, type SalesCreditNote, type SalesPostingIdentity, type SalesReturnData, type SalesReturnDraft,
  type SalesReturnEvidence, type SalesReturnLine, type SalesReturnPostingResult, type ReturnDisposition
} from './salesReturnTypes';

type Source = ApprovalPostingContext['snapshot']['data'] & Partial<SalesReturnData>;

export function salesReturnData(data: Source): SalesReturnData {
  return {
    ...data,
    salesReturns: data.salesReturns ?? [],
    creditNotes: data.creditNotes ?? [],
    customerRefunds: data.customerRefunds ?? [],
    returnDispositions: data.returnDispositions ?? []
  };
}

function unique<T>(matches: readonly T[], label: string) {
  if (matches.length !== 1) return invalidSalesReturn(label + ' is missing or ambiguous.');
  return matches[0];
}

function textField(value: unknown, label: string, max = 180) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    return invalidSalesReturn(label + ' must be present and use at most ' + max + ' characters.');
  }
  return value.trim();
}

function sourceInvoice(data: SalesReturnData, invoiceId: string) {
  const invoice = unique(data.invoices.filter(row => row.id === invoiceId), 'Sales invoice');
  if (invoice.orderType !== 'sales' || invoice.status === 'draft' || invoice.status === 'void') {
    return invalidSalesReturn('Returns require an issued, non-void sales invoice.');
  }
  const order = unique(data.salesOrders.filter(row => row.id === invoice.orderId), 'Original sales order');
  if (order.status !== 'shipped' && order.status !== 'delivered') {
    return invalidSalesReturn('Returns require a shipped or delivered order.');
  }
  const customer = unique(data.customers.filter(row => row.id === order.customerId), 'Original customer');
  return { invoice, order, customer };
}

const jsonEvidence = (value: unknown) => approvalBinding(JSON.parse(JSON.stringify(value)));

function quoteLine(invoice: Invoice, line: SalesReturnLine, budget: ReturnType<typeof invoiceComponentBudgets>[number], prior: bigint): SalesCreditLine {
  const original = invoice.lines?.[line.lineIndex];
  if (!original || original.itemId !== line.itemId || !budget) {
    return invalidSalesReturn('A return cannot be reconciled with the original invoice lines.');
  }
  const ordered = quantityUnits(original.quantity, 'Invoiced quantity');
  const through = prior + quantityUnits(line.quantity, 'Returned quantity');
  return { lineIndex: line.lineIndex, itemId: line.itemId, quantity: line.quantity, gstRate: original.gstRate,
    ...proportionalCredit(budget, prior, through, ordered) };
}

function priorLineQuantities(invoice: Invoice, customerId: string, budgets: ReturnType<typeof invoiceComponentBudgets>,
  returns: SalesReturnData['salesReturns'], notes: SalesReturnData['creditNotes']) {
  const quantities = new Map<number, bigint>();
  if (returns.length !== notes.length || new Set(returns.map(row => row.id)).size !== returns.length ||
      new Set(notes.map(row => row.returnId)).size !== returns.length) {
    return invalidSalesReturn('Prior returns do not have a unique matching credit note history.');
  }
  for (const entry of returns) {
    const note = unique(notes.filter(row => row.returnId === entry.id), 'Historical credit note');
    if (entry.customerId !== customerId || note.customerId !== customerId) {
      return invalidSalesReturn('A historical return or credit note belongs to a different customer.');
    }
    const projected = entry.lines.map(line => {
      const units = quantityUnits(line.quantity, 'Previously returned quantity');
      if (units <= 0n) return invalidSalesReturn('Historical return quantities must be positive.');
      const prior = quantities.get(line.lineIndex) ?? 0n;
      const quote = quoteLine(invoice, line, budgets[line.lineIndex], prior);
      quantities.set(line.lineIndex, prior + units);
      return quote;
    });
    const components = collectCreditComponents(projected);
    if (jsonEvidence(projected) !== jsonEvidence(note.lines) ||
        Object.entries(components).some(([key, value]) => note[key as keyof typeof components] !== value)) {
      return invalidSalesReturn('Previously posted GST credit notes no longer reconcile with the invoice evidence.');
    }
  }
  return quantities;
}

function normalizeLine(line: SalesReturnLine): SalesReturnLine {
  if (!line || !Number.isSafeInteger(line.lineIndex) || line.lineIndex < 0 ||
      !Array.isArray(line.quarantine) || line.quarantine.length > quarantineConditions.length) {
    return invalidSalesReturn('A return line has an invalid invoice line or quarantine breakdown.');
  }
  const conditions = new Set<string>();
  const quarantine = line.quarantine.map(part => {
    if (!part || !quarantineConditions.includes(part.condition) || conditions.has(part.condition) ||
        quantityUnits(part.quantity, 'Quarantined quantity') <= 0n) {
      return invalidSalesReturn('Quarantined quantities require distinct valid conditions and positive quantities.');
    }
    conditions.add(part.condition);
    return { condition: part.condition, quantity: part.quantity };
  }).sort((a, b) => quarantineConditions.indexOf(a.condition) - quarantineConditions.indexOf(b.condition));
  const quantity = quantityUnits(line.quantity, 'Returned quantity');
  const resalable = quantityUnits(line.resalableQuantity, 'Resalable quantity');
  const split = quarantine.reduce((total, part) => total + quantityUnits(part.quantity, 'Quarantined quantity'), resalable);
  if (quantity <= 0n || quantity !== split || (line.batchId !== undefined && (!resalable || !isApprovalId(line.batchId)))) {
    return invalidSalesReturn('Returned quantity must match its resalable and quarantined quantities.');
  }
  return {
    lineIndex: line.lineIndex,
    itemId: textField(line.itemId, 'Item ID'),
    warehouseId: textField(line.warehouseId, 'Warehouse ID'),
    quantity: line.quantity,
    resalableQuantity: line.resalableQuantity,
    ...(line.batchId === undefined ? {} : { batchId: line.batchId }),
    quarantine
  };
}

function verifyStock(data: SalesReturnData, lines: SalesReturnLine[], now: Date) {
  const evidence: unknown[] = [];
  const today = Clock.formatDate(now);
  for (const itemId of new Set(lines.map(line => line.itemId))) {
    const relevant = lines.filter(line => line.itemId === itemId);
    const item = unique(data.inventory.filter(row => row.id === itemId), 'Inventory item');
    for (const id of new Set(relevant.map(line => line.warehouseId))) {
      unique(data.warehouses.filter(row => row.id === id), 'Return warehouse');
    }
    const resalable = relevant.filter(line => line.resalableQuantity > 0);
    if (!resalable.length) continue;

    const positions = data.stockLevels.filter(row => row.itemId === itemId);
    const batches = data.batches.filter(row => row.itemId === itemId);
    const warehouseUnits = new Map<string, bigint>();
    for (const position of positions) {
      unique(data.warehouses.filter(row => row.id === position.warehouseId), 'Stock warehouse');
      if (warehouseUnits.has(position.warehouseId)) return invalidSalesReturn('Warehouse balances are ambiguous.');
      warehouseUnits.set(position.warehouseId, quantityUnits(position.quantity, 'Warehouse stock'));
    }
    if ([...warehouseUnits.values()].reduce((sum, units) => sum + units, 0n) !== quantityUnits(item.currentStock, 'Item stock')) {
      return invalidSalesReturn('Reconcile item and warehouse balances before returning stock to availability.');
    }
    const batchUnits = new Map<string, bigint>();
    for (const batch of batches) {
      unique(data.batches.filter(row => row.id === batch.id), 'Inventory batch');
      unique(data.warehouses.filter(row => row.id === batch.warehouseId), 'Batch warehouse');
      const total = (batchUnits.get(batch.warehouseId) ?? 0n) + quantityUnits(batch.quantity, 'Batch quantity');
      if (total > (warehouseUnits.get(batch.warehouseId) ?? 0n)) {
        return invalidSalesReturn('Reconcile batch and warehouse quantities before returning stock to availability.');
      }
      batchUnits.set(batch.warehouseId, total);
    }
    for (const line of resalable) {
      if (batches.length && !line.batchId) return invalidSalesReturn('Select a verified batch for this batch-tracked item.');
      if (line.batchId) {
        const batch = unique(batches.filter(row => row.id === line.batchId && row.warehouseId === line.warehouseId), 'Return batch');
        if (batch.recalled || !batch.expiryDate || Clock.offsetDaysString(0, batch.expiryDate) !== batch.expiryDate || batch.expiryDate < today) {
          return invalidSalesReturn('Recalled, expired, or undated batches cannot receive resalable returns.');
        }
      }
    }
    evidence.push({
      itemId, currentStock: item.currentStock, unit: item.unit,
      positions: [...positions].sort((a, b) => a.warehouseId.localeCompare(b.warehouseId)),
      batches: [...batches].sort((a, b) => a.id.localeCompare(b.id))
    });
  }
  return jsonEvidence(evidence);
}

export function previewSalesReturn(source: Source, draft: SalesReturnDraft, now: Date = Clock.getCurrentDate()) {
  const data = salesReturnData(source);
  const invoiceId = textField(draft.invoiceId, 'Invoice ID');
  const reason = textField(draft.reason, 'Return reason', 500);
  const { invoice, order, customer } = sourceInvoice(data, invoiceId);
  if (!Array.isArray(draft.lines) || draft.lines.length < 1 || draft.lines.length > 32) {
    return invalidSalesReturn('Select between one and 32 distinct invoice lines.');
  }
  const lines = draft.lines.map(normalizeLine).sort((left, right) => left.lineIndex - right.lineIndex);
  if (new Set(lines.map(line => line.lineIndex)).size !== lines.length) {
    return invalidSalesReturn('Each invoice line can appear only once per return.');
  }
  if (lines.reduce((total, line) => total + line.quarantine.length, 0) > 126) {
    return invalidSalesReturn('Split this return into smaller requests to preserve all quarantine records.');
  }
  const budgets = invoiceComponentBudgets(invoice);
  const priorInvoiceReturns = data.salesReturns.filter(row => row.invoiceId === invoiceId);
  const priorNotes = data.creditNotes.filter(row => row.invoiceId === invoiceId);
  const prior = priorLineQuantities(invoice, customer.id, budgets, priorInvoiceReturns, priorNotes);
  const credits: SalesCreditLine[] = lines.map(line => {
    const original = invoice.lines?.[line.lineIndex];
    const orderLine = order.items[line.lineIndex];
    if (!original || original.itemId !== line.itemId || !orderLine || orderLine.itemId !== line.itemId ||
        orderLine.quantity !== original.quantity) {
      return invalidSalesReturn('The invoice and sales order do not identify the same source line.');
    }
    return quoteLine(invoice, line, budgets[line.lineIndex], prior.get(line.lineIndex) ?? 0n);
  });
  const total = collectCreditComponents(credits);
  if (!total.totalPaise) return invalidSalesReturn('This return has no monetary credit to issue. Use a reviewed non-credit workflow.');
  if (paiseSum([total.totalPaise, ...priorNotes.map(note => note.totalPaise)]) > rupeeToPaise(invoice.totalAmount, 'Invoice total')) {
    return invalidSalesReturn('Total credits would exceed the recorded invoice value.');
  }
  const evidence: SalesReturnEvidence = {
    invoiceId, customerId: customer.id, reason, lines,
    invoiceBinding: jsonEvidence({ invoiceId, orderId: order.id, customerId: customer.id, invoiceLines: invoice.lines,
      invoiceTotal: invoice.totalAmount, invoiceDate: invoice.date, orderStatus: order.status, orderItems: order.items }),
    stockBinding: verifyStock(data, lines, now),
    priorReturnsBinding: jsonEvidence({ returns: priorInvoiceReturns, credits: priorNotes })
  };
  return { evidence, creditLines: credits, total };
}

function assertEvidence(expected: unknown, actual: unknown) {
  if (approvalBinding(expected) !== approvalBinding(actual)) {
    throw new ApprovalError('stale', 'Sales return evidence changed. Review and resubmit the request.');
  }
}

function postingIdentity(context: ApprovalPostingContext, id: string, now: Date): SalesPostingIdentity {
  if (!isApprovalId(id)) return invalidSalesReturn('The approval request ID is too long to make a stable effect ID.');
  return { id, operationId: context.operationId, requestId: context.request.id, postedAt: now.toISOString(), postedBy: context.actorId };
}

type ResalableReceipt = Pick<SalesReturnLine, 'itemId' | 'warehouseId' | 'batchId' | 'resalableQuantity'>;

function restock(data: SalesReturnData, lines: ResalableReceipt[]) {
  const itemAdditions = new Map<string, bigint>();
  const batchAdditions = new Map<string, bigint>();
  const warehouseAdditions = new Map<string, Map<string, bigint>>();
  for (const line of lines) {
    const quantity = quantityUnits(line.resalableQuantity, 'Resalable quantity');
    itemAdditions.set(line.itemId, (itemAdditions.get(line.itemId) ?? 0n) + quantity);
    const updates = warehouseAdditions.get(line.itemId) ?? new Map<string, bigint>();
    updates.set(line.warehouseId, (updates.get(line.warehouseId) ?? 0n) + quantity);
    warehouseAdditions.set(line.itemId, updates);
    if (line.batchId) batchAdditions.set(line.batchId, (batchAdditions.get(line.batchId) ?? 0n) + quantity);
  }
  const increase = (value: number, amount: bigint) => quantityValue(quantityUnits(value, 'Stock quantity') + amount);
  const stockLevels: StockLevel[] = data.stockLevels.map(row => {
    const entries = warehouseAdditions.get(row.itemId);
    const newUnits = entries?.get(row.warehouseId);
    if (!entries || newUnits === undefined) return row;
    entries.delete(row.warehouseId);
    return { ...row, quantity: increase(row.quantity, newUnits) };
  });
  for (const [itemId, warehouses] of warehouseAdditions) {
    for (const [warehouseId, units] of warehouses) stockLevels.push({ itemId, warehouseId, quantity: quantityValue(units) });
  }
  const batches: Batch[] = data.batches.map(batch => {
    const units = batchAdditions.get(batch.id);
    return units === undefined ? batch : { ...batch, quantity: increase(batch.quantity, units) };
  });
  const inventory = data.inventory.map(item => {
    const units = itemAdditions.get(item.id);
    return units === undefined ? item : { ...item, currentStock: increase(item.currentStock, units) };
  });
  return { inventory, stockLevels, ...(batchAdditions.size ? { batches } : {}) };
}

export function planSalesReturn(context: ApprovalPostingContext, now: Date = Clock.getCurrentDate()): SalesReturnPostingResult {
  const data = salesReturnData(context.snapshot.data);
  if (context.request.kind !== 'sales-return' || context.request.status !== 'approved' ||
      data.salesReturns.some(row => row.requestId === context.request.id)) {
    return invalidSalesReturn('An approved, unposted sales return request is required.');
  }
  const expected = context.request.payload as unknown as SalesReturnEvidence;
  if (!expected || typeof expected !== 'object') return invalidSalesReturn('The approved sales return payload is invalid.');
  const { evidence, creditLines, total } = previewSalesReturn(data, expected, now);
  assertEvidence(expected, evidence);
  const { invoiceId, customerId, reason, lines } = evidence;
  const tail = context.request.id;
  const record = { ...postingIdentity(context, 'sr:' + tail, now), invoiceId, customerId, reason, lines };
  const credit = {
    ...postingIdentity(context, 'cn:' + tail, now), returnId: record.id, invoiceId, customerId, lines: creditLines, ...total
  };
  const quarantine: ReturnDisposition[] = lines.flatMap(line => line.quarantine.map(part => ({
    ...postingIdentity(context, 'quarantine:' + tail + ':' + line.lineIndex + ':' + part.condition, now),
    returnId: record.id, invoiceId, itemId: line.itemId, warehouseId: line.warehouseId,
    lineIndex: line.lineIndex, ...part, status: 'quarantined'
  })));
  const resalable = lines.filter(line => line.resalableQuantity > 0)
    .map(({ itemId, warehouseId, batchId, resalableQuantity }) => ({ itemId, warehouseId, batchId, resalableQuantity }));
  return {
    changes: {
      ...(resalable.length ? restock(data, resalable) : {}), salesReturns: [...data.salesReturns, record], creditNotes: [...data.creditNotes, credit],
      ...(quarantine.length ? { returnDispositions: [...data.returnDispositions, ...quarantine] } : {})
    },
    effectIds: [record.id, credit.id, ...quarantine.map(row => row.id)]
  };
}

const paymentMethods = ['cash', 'bank_transfer', 'check', 'other'] as const;
const normalizedReference = (reference: string) => reference.trim().replace(/\s+/g, ' ').toLowerCase();

function invoiceBalance(data: SalesReturnData, invoice: Invoice, customerId: string) {
  const totalPaise = rupeeToPaise(invoice.totalAmount, 'Invoice total');
  const payments = data.payments.filter(row => row.invoiceId === invoice.id);
  if (new Set(payments.map(row => row.id)).size !== payments.length) {
    return invalidSalesReturn('Payment evidence for the invoice contains duplicate IDs.');
  }
  const paidPaise = payments.length
    ? paiseSum(payments.map(row => rupeeToPaise(row.amount, 'Payment amount')))
    : rupeeToPaise(invoice.paidAmount, 'Recorded invoice payment');
  if (paidPaise > totalPaise) return invalidSalesReturn('Reconcile payment amounts before posting against this invoice.');
  const credits = data.creditNotes.filter(row => row.invoiceId === invoice.id);
  const refunds = data.customerRefunds.filter(row => row.invoiceId === invoice.id);
  if (credits.some(row => row.customerId !== customerId) ||
      refunds.some(row => row.customerId !== customerId || !credits.some(note => note.id === row.creditNoteId))) {
    return invalidSalesReturn('Credit or refund history does not match the invoice customer.');
  }
  const creditedPaise = paiseSum(credits.map(row => row.totalPaise));
  const refundedPaise = paiseSum(refunds.map(row => row.amountPaise));
  if (creditedPaise > totalPaise || refundedPaise > Math.max(0, paidPaise - (totalPaise - creditedPaise))) {
    return invalidSalesReturn('Reconcile the recorded credits and refunds for this invoice.');
  }
  const adjustedTotal = totalPaise - creditedPaise;
  return {
    totalPaise, paidPaise, creditedPaise, refundedPaise,
    outstandingPaise: Math.max(0, adjustedTotal - paidPaise),
    refundablePaise: Math.max(0, paidPaise - adjustedTotal) - refundedPaise,
    paymentCount: payments.length,
    balanceBinding: jsonEvidence({ totalPaise, paidPaise, payments, credits, refunds })
  };
}

/** Read-only balances. Refunds settle a surplus; they never reopen the original invoice receivable. */
export function projectSalesReturnBalance(source: Source, invoiceId: string) {
  const data = salesReturnData(source);
  const { invoice, customer } = sourceInvoice(data, invoiceId);
  const { totalPaise, paidPaise, creditedPaise, refundedPaise, outstandingPaise, refundablePaise } =
    invoiceBalance(data, invoice, customer.id);
  return { invoiceId, customerId: customer.id, totalPaise, paidPaise, creditedPaise, refundedPaise,
    outstandingPaise, refundablePaise };
}

export function projectCustomerReturnBalances(source: Source, customerId: string) {
  const data = salesReturnData(source);
  const billableOrders = data.salesOrders.filter(order => order.customerId === customerId && order.status !== 'cancelled');
  const orderIds = new Set(billableOrders.map(order => order.id));
  const views = data.invoices.filter(invoice => invoice.orderType === 'sales' && invoice.status !== 'draft' &&
    invoice.status !== 'void' && orderIds.has(invoice.orderId)).map(invoice => invoiceBalance(data, invoice, customerId));
  return {
    customerId,
    outstandingPaise: paiseSum(views.map(row => row.outstandingPaise)),
    refundablePaise: paiseSum(views.map(row => row.refundablePaise)),
    creditedPaise: paiseSum(views.map(row => row.creditedPaise)),
    refundedPaise: paiseSum(views.map(row => row.refundedPaise))
  };
}

export function previewCustomerRefund(source: Source, draft: CustomerRefundDraft): CustomerRefundEvidence {
  const data = salesReturnData(source);
  const creditNoteId = textField(draft.creditNoteId, 'Credit note ID');
  const note: SalesCreditNote = unique(data.creditNotes.filter(row => row.id === creditNoteId), 'Credit note');
  const { invoice, customer } = sourceInvoice(data, note.invoiceId);
  if (customer.id !== note.customerId) return invalidSalesReturn('The credit note is not linked to this customer.');
  const amountPaise = integerPaise(draft.amountPaise, 'Refund amount');
  const reference = textField(draft.reference, 'Refund settlement reference');
  if (!paymentMethods.includes(draft.method)) return invalidSalesReturn('Select a recorded settlement method.');
  if (data.customerRefunds.some(row => normalizedReference(row.reference) === normalizedReference(reference))) {
    return invalidSalesReturn('This refund settlement reference has already been recorded.');
  }
  priorLineQuantities(invoice, customer.id, invoiceComponentBudgets(invoice),
    data.salesReturns.filter(row => row.invoiceId === invoice.id), data.creditNotes.filter(row => row.invoiceId === invoice.id));
  const balance = invoiceBalance(data, invoice, customer.id);
  if (!balance.paymentCount) return invalidSalesReturn('A recorded payment is required to verify a customer refund.');
  const previouslySettled = paiseSum(data.customerRefunds.filter(row => row.creditNoteId === creditNoteId).map(row => row.amountPaise));
  if (!amountPaise || amountPaise > balance.refundablePaise || amountPaise > note.totalPaise - previouslySettled) {
    return invalidSalesReturn('The refund exceeds the unsettled credit or verified payment surplus.');
  }
  return { creditNoteId, invoiceId: invoice.id, customerId: customer.id, amountPaise,
    method: draft.method, reference, balanceBinding: balance.balanceBinding };
}

export function planCustomerRefund(context: ApprovalPostingContext, now: Date = Clock.getCurrentDate()): SalesReturnPostingResult {
  const data = salesReturnData(context.snapshot.data);
  if (context.request.kind !== 'customer-refund' || context.request.status !== 'approved' ||
      data.customerRefunds.some(row => row.requestId === context.request.id)) {
    return invalidSalesReturn('An approved, unposted customer refund request is required.');
  }
  const expected = context.request.payload as unknown as CustomerRefundEvidence;
  if (!expected || typeof expected !== 'object') return invalidSalesReturn('The approved refund payload is invalid.');
  const evidence = previewCustomerRefund(data, expected);
  assertEvidence(expected, evidence);
  const { creditNoteId, invoiceId, customerId, amountPaise, method, reference } = evidence;
  const refund = { ...postingIdentity(context, 'refund:' + context.request.id, now),
    creditNoteId, invoiceId, customerId, amountPaise, method, reference };
  return { changes: { customerRefunds: [...data.customerRefunds, refund] }, effectIds: [refund.id] };
}

type SalesReturnPolicy = Pick<ApprovalPolicy, 'makerPermissions' | 'postingPermissions'> & {
  writableCollections: ReadonlyArray<keyof SalesReturnPostingResult['changes']>;
  planPosting(context: ApprovalPostingContext): SalesReturnPostingResult;
};

/** The coordinator registers these with the shared engine after wiring the persisted collections. */
export const salesReturnPolicy = {
  makerPermissions: ['createSO'],
  postingPermissions: ['createSO', 'makeAdjustments', 'recordPayment'],
  writableCollections: ['inventory', 'stockLevels', 'batches', 'salesReturns', 'creditNotes', 'returnDispositions'],
  planPosting: planSalesReturn
} as const satisfies SalesReturnPolicy;

export const customerRefundPolicy = {
  makerPermissions: ['recordPayment'],
  postingPermissions: ['recordPayment'],
  writableCollections: ['customerRefunds'],
  planPosting: planCustomerRefund
} as const satisfies SalesReturnPolicy;
