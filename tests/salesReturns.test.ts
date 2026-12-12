import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { approvalFixture, maker, reviewer, viewer } from './approvalEngineFixtures';
import { Clock } from '../src/rules/clock';
import type { ApprovalCommand, ApprovalRequest, ApprovalValue } from '../src/rules/approvalWorkflow';
import { buildSnapshot, parseSnapshot, serializeSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { createApprovalEngine, type ApprovalPolicy, type ApprovalPostingContext } from '../src/services/approvalEngine';
import {
  customerRefundPolicy, planCustomerRefund, planSalesReturn, previewCustomerRefund, previewSalesReturn,
  projectCustomerReturnBalances, projectSalesReturnBalance, salesReturnData, salesReturnPolicy
} from '../src/features/salesReturns/salesReturns';
import {
  quarantineConditions, type QuarantineCondition, type SalesReturnData, type SalesReturnDraft
} from '../src/features/salesReturns/salesReturnTypes';
import { SalesReturnQuarantinePanel, SalesReturnsPanel } from '../src/features/salesReturns/SalesReturnsPanel';

const now = Clock.parseDate('2026-08-15');
const itemId = 'return-item';
const invoiceId = 'RET-TEST-INVOICE';
const warehouseId = 'return-warehouse';
const batchId = 'return-batch';

function fixture(quantity = 3) {
  const seed = approvalFixture();
  const customer = { ...seed.data.customers[0], id: 'return-customer' };
  const warehouse = { ...seed.data.warehouses[0], id: warehouseId };
  const data = salesReturnData({
    ...seed.data,
    inventory: [{ ...seed.data.inventory[0], id: itemId, currentStock: 10 }],
    customers: [customer], warehouses: [warehouse],
    staff: seed.data.staff.map(row => row.id === maker ? { ...row, role: 'admin' } : row),
    salesOrders: [{ id: 'ret-sale', customerName: customer.name, customerId: customer.id, status: 'delivered',
      date: '2026-08-01', totalAmount: 1.18, items: [{ itemId, quantity, rate: 1 / quantity }] }],
    invoices: [{ id: invoiceId, orderId: 'ret-sale', orderType: 'sales', status: 'unpaid',
      date: '2026-08-01', dueDate: '2026-09-01', totalAmount: 1.18, paidAmount: 0,
      lines: [{ itemId, quantity, unitPrice: 1 / quantity, taxableAmount: 1, gstRate: 18,
        cgst: 0.09, sgst: 0.09, igst: 0, lineTotal: 1.18 }] }],
    stockLevels: [{ itemId, warehouseId, quantity: 10 }],
    batches: [{ id: batchId, warehouseId, itemId, batchNumber: 'RET-A', quantity: 10,
      expiryDate: '2026-12-01', manufactureDate: '2026-07-01' }],
    payments: [], adjustments: [], auditLogs: []
  });
  return { ...seed, data };
}

function returnDraft(quantity: number, resalableQuantity = 0, condition: QuarantineCondition = 'damaged'): SalesReturnDraft {
  return { invoiceId, reason: 'Verified return in a test fixture', lines: [{
    itemId, warehouseId, lineIndex: 0, quantity, resalableQuantity,
    ...(resalableQuantity > 0 ? { batchId } : {}),
    quarantine: resalableQuantity < quantity ? [{ quantity: quantity - resalableQuantity, condition }] : []
  }] };
}

function context(seed: ReturnType<typeof fixture>, payload: unknown, requestId: string, kind = 'sales-return'): ApprovalPostingContext {
  const request: ApprovalRequest = { id: requestId, kind, ownerId: maker, status: 'approved', revision: 3,
    approverId: reviewer, submittedRevision: 2, approvedRevision: 3, payload: payload as ApprovalValue };
  return { snapshot: seed, request, operationId: 'post-' + requestId, actorId: maker };
}

function post(seed: ReturnType<typeof fixture>, draft: SalesReturnDraft, id: string) {
  const preview = previewSalesReturn(seed.data, draft, now);
  return planSalesReturn(context(seed, preview.evidence, id), now);
}

function withResult(seed: ReturnType<typeof fixture>, changes: Partial<SalesReturnData>) {
  return { ...seed, data: { ...seed.data, ...changes } };
}

describe('sales return and GST credit posting planner', () => {
  it('conserves all recorded components across split returns and caps the original invoice quantity', () => {
    let state = fixture();
    const initial = structuredClone(state);
    const values: number[] = [];
    for (let counter = 1; counter <= 3; counter++) {
      const effect = post(state, returnDraft(1), 'partial-' + counter);
      state = withResult(state, effect.changes);
      values.push(state.data.creditNotes.at(-1)!.totalPaise);
    }
    expect(values).toEqual([39, 40, 39]);
    const full = post(initial, returnDraft(3), 'full');
    expect(full.changes.creditNotes?.[0]).toMatchObject({ taxablePaise: 100, cgstPaise: 9, sgstPaise: 9, igstPaise: 0, totalPaise: 118 });
    expect(state.data.creditNotes.reduce((sum, row) => sum + row.totalPaise, 0)).toBe(118);
    expect(() => post(state, returnDraft(1), 'extra')).toThrow(/exceeds/);
    expect(state.data.invoices).toEqual(initial.data.invoices);
    expect(state.data.salesOrders).toEqual(initial.data.salesOrders);
  });

  it('distributes sub-paise original tax residuals without over-crediting', () => {
    const seed = fixture(1);
    seed.data.invoices[0].totalAmount = 0.059;
    Object.assign(seed.data.invoices[0].lines![0], {
      taxableAmount: 0.05, cgst: 0.0045, sgst: 0.0045, lineTotal: 0.059
    });
    const effect = post(seed, returnDraft(1), 'small');
    expect(effect.changes.creditNotes?.[0]).toMatchObject({ taxablePaise: 5, cgstPaise: 1, sgstPaise: 0, totalPaise: 6 });
  });

  it('preserves recorded tax components rather than recomputing tax from current master data', () => {
    const seed = fixture();
    seed.data.inventory[0].gstRate = 28;
    Object.assign(seed.data.invoices[0].lines![0], { cgst: 0, sgst: 0, igst: 0.18 });
    expect(post(seed, returnDraft(3), 'igst').changes.creditNotes?.[0]).toMatchObject({ cgstPaise: 0, sgstPaise: 0, igstPaise: 18 });
  });

  it('posts all approved effects and places only resalable quantities into stock', () => {
    const seed = fixture();
    const before = structuredClone(seed);
    const result = post(seed, returnDraft(3, 1), 'mixed');
    expect(result.effectIds).toEqual(['sr:mixed', 'cn:mixed', 'quarantine:mixed:0:damaged']);
    expect(result.changes.inventory?.[0].currentStock).toBe(11);
    expect(result.changes.stockLevels?.[0].quantity).toBe(11);
    expect(result.changes.batches?.[0].quantity).toBe(11);
    expect(result.changes).not.toHaveProperty('adjustments');
    expect(result.changes.returnDispositions).toMatchObject([{ status: 'quarantined', condition: 'damaged', quantity: 2,
      returnId: 'sr:mixed', operationId: 'post-mixed', requestId: 'mixed', postedAt: now.toISOString(), postedBy: maker }]);
    expect(seed).toEqual(before);
  });

  it.each(quarantineConditions)('keeps %s units out of stock, including when the legacy stock positions disagree', condition => {
    const seed = fixture();
    seed.data.stockLevels[0].quantity++;
    const result = post(seed, returnDraft(1, 0, condition), 'quarantined');
    expect(result.changes).not.toHaveProperty('inventory');
    expect(result.changes).not.toHaveProperty('stockLevels');
    expect(result.changes).not.toHaveProperty('batches');
    expect(result.changes).not.toHaveProperty('adjustments');
    expect(result.changes.returnDispositions?.[0]).toMatchObject({ condition, quantity: 1, status: 'quarantined' });
  });

  it('blocks stale stock evidence and inconsistent or invalid return destinations', () => {
    const seed = fixture();
    const candidate = previewSalesReturn(seed.data, returnDraft(1, 1), now).evidence;
    seed.data.inventory[0].currentStock = 11;
    seed.data.stockLevels[0].quantity = 11;
    expect(() => planSalesReturn(context(seed, candidate, 'stale'), now)).toThrow(/evidence changed/);
    seed.data.stockLevels[0].quantity = 12;
    expect(() => post(seed, returnDraft(1, 1), 'different-totals')).toThrow(/Reconcile item and warehouse/);
    seed.data.stockLevels[0].quantity = 11;
    seed.data.batches[0].recalled = true;
    expect(() => post(seed, returnDraft(1, 1), 'recalled')).toThrow(/Recalled/);
    seed.data.batches[0].recalled = false;
    seed.data.batches[0].expiryDate = '2026-02-30';
    expect(() => post(seed, returnDraft(1, 1), 'bad-date')).toThrow(/undated/);
  });

  it('blocks missing original line evidence and changes to previously credited tax facts', () => {
    let seed = fixture();
    const previousCredit = post(seed, returnDraft(1), 'existing');
    seed = withResult(seed, previousCredit.changes);
    const row = seed.data.invoices[0].lines![0];
    row.cgst = 0;
    row.sgst = 0;
    row.igst = 0.18;
    expect(() => post(seed, returnDraft(1), 'changed-taxes')).toThrow(/Previously posted GST/);
    seed.data.invoices[0].lines = undefined;
    expect(() => post(seed, returnDraft(1), 'missing-line')).toThrow(/line-level tax evidence/);
  });

  it('rejects quantities that do not reconcile with their disposition split', () => {
    const draft = returnDraft(1, 1);
    draft.lines[0].quarantine = [{ condition: 'faulty', quantity: 1 }];
    expect(() => post(fixture(), draft, 'double-count')).toThrow(/Returned quantity must match/);
  });

  it('applies customer credits as a balance projection without fabricating a payment', () => {
    const seed = fixture();
    const returned = withResult(seed, post(seed, returnDraft(1), 'credit').changes);
    expect(projectSalesReturnBalance(returned.data, invoiceId)).toMatchObject({
      totalPaise: 118, paidPaise: 0, creditedPaise: 39, outstandingPaise: 79, refundablePaise: 0
    });
    expect(projectCustomerReturnBalances(returned.data, returned.data.customers[0].id)).toMatchObject({
      outstandingPaise: 79, refundablePaise: 0, creditedPaise: 39, refundedPaise: 0
    });
    expect(returned.data.payments).toEqual(seed.data.payments);
    expect(returned.data.invoices).toEqual(seed.data.invoices);
  });
});

describe('customer refund settlement', () => {
  it('records a separate refund event and prohibits double settlements and over-refunds', () => {
    let seed = fixture();
    seed.data.payments.push({ id: 'ret-payment', invoiceId, amount: 1.18, method: 'cash', date: '2026-08-02' });
    seed = withResult(seed, post(seed, returnDraft(1), 'credit').changes);
    const draft = { creditNoteId: 'cn:credit', amountPaise: 25, method: 'cash' as const, reference: 'Receipt A' };
    const evidence = previewCustomerRefund(seed.data, draft);
    const result = planCustomerRefund(context(seed, evidence, 'settlement', 'customer-refund'), now);
    expect(result.effectIds).toEqual(['refund:settlement']);
    expect(Object.keys(result.changes)).toEqual(['customerRefunds']);
    expect(result.changes.customerRefunds?.[0]).toMatchObject({ creditNoteId: draft.creditNoteId,
      amountPaise: 25, reference: 'Receipt A', invoiceId });
    const current = withResult(seed, result.changes);
    expect(projectSalesReturnBalance(current.data, invoiceId)).toMatchObject({ outstandingPaise: 0, refundedPaise: 25, refundablePaise: 14 });
    expect(() => previewCustomerRefund(current.data, { ...draft, amountPaise: 1, reference: ' receipt  a ' })).toThrow(/already been recorded/);
    expect(() => previewCustomerRefund(current.data, { ...draft, reference: 'new', amountPaise: 15 })).toThrow(/exceeds/);
  });

  it('requires actual payment rows before publishing legacy paid amounts as refunded', () => {
    const seed = fixture();
    seed.data.invoices[0].paidAmount = 1.18;
    const returned = withResult(seed, post(seed, returnDraft(1), 'credit').changes);
    expect(() => previewCustomerRefund(returned.data, { creditNoteId: 'cn:credit', amountPaise: 1, method: 'cash',
      reference: 'legacy-ref' })).toThrow(/recorded payment/);
  });
});

describe('approval compatibility and component boundaries', () => {
  it('commits all sales return effects through the engine only after approval and replays one receipt', async () => {
    const seed = fixture();
    const storage = new MemorySnapshotStorage();
    const snapshot = buildSnapshot({ data: seed.data, createdAt: now.toISOString(), revision: 1 });
    await storage.save(snapshot);
    const policies = new Map<string, ApprovalPolicy>([
      ['sales-return', salesReturnPolicy as unknown as ApprovalPolicy],
      ['customer-refund', customerRefundPolicy as unknown as ApprovalPolicy]
    ]);
    const engine = createApprovalEngine(storage, policies);
    const requestId = 'engine-return';
    const execute = (actorId: string, expectedSnapshotRevision: number, command: ApprovalCommand) => engine.execute({ actorId, expectedSnapshotRevision, command });
    const draft: ApprovalCommand = { action: 'create', requestId, commandId: 'create-return', kind: 'sales-return',
      payload: previewSalesReturn(seed.data, returnDraft(1), now).evidence as unknown as ApprovalValue };
    await expect(execute(viewer, 1, draft)).rejects.toMatchObject({ code: 'denied' });
    await execute(maker, 1, draft);
    await execute(maker, 2, { action: 'submit', commandId: 'submit-return', requestId, expectedRevision: 1 });
    await execute(reviewer, 3, { action: 'approve', commandId: 'approve-return', requestId, expectedRevision: 2, reason: 'Inspected' });
    expect(salesReturnData((await storage.load())!.data).creditNotes).toHaveLength(0);
    const posting = { action: 'post', commandId: 'post-return', requestId, expectedRevision: 3 } as const;
    const result = await execute(maker, 4, posting);
    expect(result.effectIds).toEqual(['sr:engine-return', 'cn:engine-return', 'quarantine:engine-return:0:damaged']);
    expect(await execute(maker, 4, posting)).toMatchObject({ replayed: true, auditId: result.auditId });
    const reopened = parseSnapshot(serializeSnapshot((await storage.load())!));
    expect(reopened.valid && salesReturnData(reopened.snapshot.data).creditNotes).toHaveLength(1);
  });

  it('renders records and a read-only Dead Stock quarantine with no damage or repair actions', () => {
    const seed = fixture();
    const returned = withResult(seed, post(seed, returnDraft(1), 'credit').changes);
    const requestDraft = vi.fn(async () => undefined);
    const sales = renderToStaticMarkup(React.createElement(SalesReturnsPanel, {
      data: returned.data, requestDraft, canCreateReturn: false, canCreateRefund: false
    }));
    const quarantine = renderToStaticMarkup(React.createElement(SalesReturnQuarantinePanel, {
      records: returned.data.returnDispositions, data: returned.data
    }));
    expect(sales).toContain(invoiceId);
    expect(sales).not.toContain('Create return approval draft');
    expect(requestDraft).not.toHaveBeenCalled();
    expect(quarantine).toContain('Quarantined customer returns');
    expect(quarantine).toContain('damaged');
    expect(quarantine).toContain(invoiceId);
    expect(quarantine).not.toContain('<button');
  });
});
