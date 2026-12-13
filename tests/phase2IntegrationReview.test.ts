import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { approvalFixture, maker, reviewer, viewer } from './approvalEngineFixtures';
import { deepClone, parseSnapshot, serializeSnapshot, validateSnapshot, type PersistedStoreData } from '../src/persistence/snapshot';
import { normalizePostingRecords } from '../src/persistence/postingRecords';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { createApprovalEngine } from '../src/services/approvalEngine';
import { phase2Policies } from '../src/services/phase2Policies';
import type { Phase2WorkflowKind } from '../src/services/workspaceApprovalAdapter';
import { approvalBinding, readApprovalHistory, type ApprovalCommand, type ApprovalValue } from '../src/rules/approvalWorkflow';
import { appendStockCount, captureStockTakeScope, stockTakeApprovalValue } from '../src/rules/stockTake';
import { previewCustomerRefund, previewSalesReturn, projectSalesReturnBalance } from '../src/features/salesReturns/salesReturns';
import { SalesReturnQuarantinePanel } from '../src/features/salesReturns/SalesReturnsPanel';
import { projectSupplierReturnBalance } from '../src/rules/purchaseReturns';
import { createTraceSource, defaultTraceFilters, projectBatchTrace } from '../src/rules/batchTraceability';
import { commitBackupMerge, commitBackupUndo } from '../src/services/backupTransactions';

const itemId = 'combined-item', warehouseId = 'combined-warehouse', batchId = 'combined-batch';
const salesInvoiceId = 'combined-sales-invoice', purchaseInvoiceId = 'combined-purchase-invoice';
const receiveDay = '2026-08-15';

function workspace() {
  const base = approvalFixture();
  const customer = { ...base.data.customers[0], id: 'combined-customer' };
  const data = { ...base.data, customers: [customer], staff: base.data.staff.map(row =>
    row.id === maker ? { ...row, role: 'admin' as const } : row),
    inventory: [{ ...base.data.inventory[0], id: itemId, name: 'Cables', unit: 'pcs', uqc: 'PCS', currentStock: 10 }],
    warehouses: [{ id: warehouseId, name: 'Main', location: 'Fixture' }],
    suppliers: [{ id: 'combined-supplier', name: 'Supplier', contact: '', email: '', category: '' }],
    stockLevels: [{ itemId, warehouseId, quantity: 10 }],
    batches: [{ id: batchId, itemId, warehouseId, batchNumber: 'LOT-1', quantity: 10,
      manufactureDate: receiveDay, expiryDate: '2029-10-15' }],
    adjustments: [], transfers: [], orders: [],
    auditLogs: [{ id: 'combined-receipt', action: 'Goods Receipt', entityType: 'PurchaseOrder', entityId: 'PO-REVIEW',
      timestamp: receiveDay,
      details: 'Goods received for PO PO-REVIEW: 10 pcs of Cables delivered to Main under Batch Lot #LOT-1. Status updated to received.' }],
    purchaseOrders: [{ id: 'PO-REVIEW', supplierId: 'combined-supplier', date: receiveDay, status: 'received' as const,
      totalAmount: 100, items: [{ itemId, quantity: 10, receivedQuantity: 10, rate: 10 }] }],
    salesOrders: [{ id: 'SO-REVIEW', customerId: customer.id, customerName: customer.name, totalAmount: 35.4,
      date: receiveDay, status: 'delivered' as const, items: [{ itemId, quantity: 3, rate: 10 }] }],
    invoices: [
      { id: salesInvoiceId, orderId: 'SO-REVIEW', orderType: 'sales' as const, status: 'paid' as const,
        date: receiveDay, dueDate: receiveDay, totalAmount: 35.4, paidAmount: 35.4,
        lines: [{ itemId, quantity: 3, unitPrice: 10, taxableAmount: 30, gstRate: 18,
          cgst: 2.7, sgst: 2.7, igst: 0, lineTotal: 35.4 }] },
      { id: purchaseInvoiceId, orderId: 'PO-REVIEW', orderType: 'purchase' as const, status: 'partial' as const,
        date: receiveDay, dueDate: receiveDay, totalAmount: 100, paidAmount: 40,
        lines: [{ itemId, quantity: 10, unitPrice: 10, taxableAmount: 100, gstRate: 0,
          cgst: 0, sgst: 0, igst: 0, lineTotal: 100 }] }
    ],
    payments: [
      { id: 'sale-payment', invoiceId: salesInvoiceId, date: receiveDay, amount: 35.4, method: 'cash' as const },
      { id: 'purchase-payment', invoiceId: purchaseInvoiceId, date: receiveDay, amount: 40, method: 'bank_transfer' as const }
    ]
  };
  return { ...base, data };
}

async function session() {
  const storage = new MemorySnapshotStorage();
  const original = workspace();
  await storage.save(original);
  const engine = createApprovalEngine(storage, new Map(Object.entries(phase2Policies)));
  const load = async () => (await storage.load())!;
  const execute = async (actorId: string, command: ApprovalCommand) =>
    engine.execute({ actorId, command, expectedSnapshotRevision: (await load()).revision });
  async function prepare(kind: Phase2WorkflowKind, id: string, payload: unknown) {
    await execute(maker, { action: 'create', requestId: id, commandId: id + ':create', kind,
      payload: JSON.parse(approvalBinding(payload)) as ApprovalValue });
    await execute(maker, { action: 'submit', requestId: id, commandId: id + ':submit', expectedRevision: 1 });
    await execute(reviewer, { action: 'approve', requestId: id, commandId: id + ':approve', expectedRevision: 2, reason: 'Verified in review' });
    return { action: 'post', requestId: id, commandId: id + ':post', expectedRevision: 3 } as const;
  }
  return { storage, original, load, execute, prepare };
}

function salesPayload(data: PersistedStoreData, quantity: number, sellable: number) {
  return previewSalesReturn(data, { invoiceId: salesInvoiceId, reason: 'Damaged in transit', lines: [{
    itemId, warehouseId, lineIndex: 0, quantity, resalableQuantity: sellable,
    ...(sellable ? { batchId } : {}),
    quarantine: sellable < quantity ? [{ condition: 'damaged', quantity: quantity - sellable }] : []
  }] }).evidence;
}

describe('Phase 2 review candidate with real feature planners', () => {
  it('enforces makers, independent reviewers, and rejection with no business effect', async () => {
    const { original, execute, load } = await session();
    const init: ApprovalCommand = { action: 'create', requestId: 'denied', commandId: 'denied:create', kind: 'stock-take', payload: {} };
    await expect(execute(viewer, init)).rejects.toMatchObject({ code: 'denied' });
    await execute(maker, init);
    await execute(maker, { action: 'submit', requestId: 'denied', commandId: 'denied:submit', expectedRevision: 1 });
    await expect(execute(maker, { action: 'approve', requestId: 'denied', commandId: 'denied:approve', expectedRevision: 2, reason: 'Self' }))
      .rejects.toMatchObject({ code: 'denied' });
    await execute(reviewer, { action: 'reject', requestId: 'denied', commandId: 'denied:reject', expectedRevision: 2, reason: 'Recount required' });
    await expect(execute(maker, { action: 'post', requestId: 'denied', commandId: 'denied:post', expectedRevision: 3 }))
      .rejects.toMatchObject({ code: 'transition' });
    expect((await load()).data.inventory).toEqual(original.data.inventory);
    expect((await load()).data.stockTakes).toEqual([]);
  });

  it('posts recount, split sales return, refund, purchase return and settlements without duplicate stock or money effects', async () => {
    const { original, load, execute, prepare } = await session();
    const counted = appendStockCount({ version: 1, scopes: [captureStockTakeScope(original, itemId, warehouseId, false)] },
      0, 0, 9, original.data.inventory[0]);
    await execute(maker, await prepare('stock-take', 'count', stockTakeApprovalValue(counted)));

    const pending = await prepare('sales-return', 'partial', salesPayload((await load()).data, 2, 1));
    const first = await execute(maker, pending);
    expect(await execute(maker, pending)).toMatchObject({ replayed: true, auditId: first.auditId });
    const mixed = await load();
    expect(mixed.data.inventory[0].currentStock).toBe(10);
    expect(mixed.data.adjustments).toHaveLength(1);
    const markup = renderToStaticMarkup(React.createElement(SalesReturnQuarantinePanel, {
      records: normalizePostingRecords(mixed.data).returnDispositions, data: mixed.data
    }));
    expect(markup).toContain('Quarantined customer returns');
    expect(markup).not.toMatch(/<button|Repaired/);
    await execute(maker, await prepare('sales-return', 'remainder', salesPayload(mixed.data, 1, 0)));
    const returned = await load();
    expect(returned.data.inventory[0].currentStock).toBe(10);
    expect(projectSalesReturnBalance(returned.data, salesInvoiceId)).toMatchObject({ outstandingPaise: 0, creditedPaise: 3540, refundablePaise: 3540 });
    const refund = previewCustomerRefund(returned.data, { creditNoteId: 'cn:partial', amountPaise: 1000, method: 'cash', reference: 'REFUND-1' });
    const refundCommand = await prepare('customer-refund', 'refund', refund);
    await execute(maker, refundCommand);
    expect(await execute(maker, refundCommand)).toMatchObject({ replayed: true });

    const physical = { purchaseOrderId: 'PO-REVIEW', supplierId: 'combined-supplier', receiptAuditId: 'combined-receipt',
      warehouseId, batchId, itemId, quantity: 3, reason: 'Agreed return' };
    const physicalCommand = await prepare('purchase-return', 'purchase', physical);
    await execute(maker, physicalCommand);
    expect(await execute(maker, physicalCommand)).toMatchObject({ replayed: true });
    const settlement = { purchaseReturnId: physicalCommand.commandId, supplierId: physical.supplierId,
      invoiceId: purchaseInvoiceId, kind: 'credit', amountPaise: 2000, evidenceReference: 'SUPPLIER-CREDIT' };
    const credit = await prepare('supplier-return-settlement', 'supplier-credit', settlement);
    await execute(maker, credit);
    await execute(maker, await prepare('supplier-return-settlement', 'supplier-refund',
      { ...settlement, kind: 'refund', amountPaise: 1000, evidenceReference: 'BANK-REFUND' }));
    const final = await load();
    const history = normalizePostingRecords(final.data);
    expect(history).toMatchObject({ stockTakes: [expect.any(Object)], salesReturns: [expect.any(Object), expect.any(Object)],
      purchaseReturns: [expect.any(Object)], customerRefunds: [expect.any(Object)], supplierCredits: [expect.any(Object), expect.any(Object)] });
    expect(final.data.inventory[0].currentStock).toBe(7);
    expect(final.data.stockLevels[0].quantity).toBe(7);
    expect(final.data.batches[0].quantity).toBe(7);
    expect(projectSalesReturnBalance(final.data, salesInvoiceId)).toMatchObject({ outstandingPaise: 0, creditedPaise: 3540, refundedPaise: 1000, refundablePaise: 2540 });
    expect(projectSupplierReturnBalance(final.data, history, purchaseInvoiceId)).toMatchObject({
      outstandingPaise: 4000, creditedPaise: 2000, refundedPaise: 1000, netCashPaidPaise: 3000
    });
    for (const key of ['invoices', 'payments', 'salesOrders', 'purchaseOrders'] as const) expect(final.data[key]).toEqual(original.data[key]);
    const approvalHistory = readApprovalHistory(final.data.approvalWorkflow);
    for (const id of ['count', 'partial', 'remainder', 'refund', 'purchase', 'supplier-credit', 'supplier-refund']) {
      const post = approvalHistory.commands.get(id + ':post');
      expect(post?.receipt.status).toBe('posted');
      expect(post?.receipt.effectIds.length).toBeGreaterThan(0);
      expect(final.data.auditLogs.filter(audit => audit.id === post?.receipt.auditId)).toHaveLength(1);
    }
    const actor = final.data.staff.find(staff => staff.id === maker);
    const trace = projectBatchTrace(createTraceSource(final, 'Asia/Kolkata'), batchId, defaultTraceFilters, actor);
    expect(trace?.rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: 'Purchase return', evidence: 'direct', quantity: 3 }),
      expect.objectContaining({ group: 'Resalable return destination', evidence: 'direct', quantity: 1 })
    ]));
    expect(trace?.summary).toEqual(expect.arrayContaining([
      { label: 'Recorded current batch quantity', value: '7' },
      { label: 'Supported sold quantity', value: 'Unknown' }
    ]));
    expect(parseSnapshot(serializeSnapshot(final))).toMatchObject({ valid: true, snapshot: final });
    const missingCredit = deepClone(final);
    missingCredit.data.creditNotes!.pop();
    expect(validateSnapshot(missingCredit).valid).toBe(false);
  });

  it('isolates an interrupted posting and rejects approval-history loss through import or undo', async () => {
    const { original, storage, load, execute, prepare } = await session();
    await storage.save(original, 'previous');
    const command = await prepare('sales-return', 'interrupted', salesPayload(original.data, 1, 0));
    const before = await load();
    vi.spyOn(storage, 'transactCurrent').mockRejectedValueOnce(new Error('Interrupted transaction'));
    await expect(execute(maker, command)).rejects.toThrow('Interrupted transaction');
    expect(await load()).toEqual(before);
    expect(await execute(maker, command)).toMatchObject({ status: 'posted', replayed: false });
    const posted = await load();
    const operator = original.data.staff.find(row => row.id === reviewer)!;
    expect(await commitBackupMerge(storage, posted, original, operator)).toMatchObject({ ok: false, reason: 'blocking_errors' });
    expect(await commitBackupUndo(storage, posted, operator)).toEqual({ ok: false, reason: 'approval_history' });
    expect(await storage.load('previous')).toEqual(original);
    expect(await load()).toEqual(posted);
  });
});
