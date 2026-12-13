import { describe, expect, it } from 'vitest';
import { approvalFixture } from './approvalEngineFixtures';
import type { ApprovalPostingContext } from '../src/services/approvalEngine';
import { planPurchaseReturn, purchaseReturnReceipts, planSupplierSettlement, purchaseReturnKind, supplierSettlementKind,
  type PurchaseReturnRecords, type PurchaseReturnPayload, type SupplierSettlementPayload } from '../src/rules/purchaseReturns';

const receiptDay = '2026-10-15';
const empty: PurchaseReturnRecords = { purchaseReturns: [], supplierCredits: [] };
const physical: PurchaseReturnPayload = { purchaseOrderId: 'PO-1', supplierId: 'supplier-1', receiptAuditId: 'receipt-1',
  warehouseId: 'wh-1', batchId: 'batch-1', itemId: 'item-1', quantity: 3, reason: 'Supplier recall notice' };

function fixture() {
  const { data, ...rest } = approvalFixture();
  const snapshot = { ...rest, data: { ...data, suppliers: [{ id: 'supplier-1', name: 'Supplier', contact: '', email: '', category: '' }],
    warehouses: [{ id: 'wh-1', name: 'Main', location: '' }],
    inventory: [{ id: 'item-1', name: 'Cables', sku: 'CA', categoryId: '', unit: 'pcs', currentStock: 10,
      minStock: 0, dailyConsumption: 0, leadTime: 1, safetyStock: 0 }],
    stockLevels: [{ itemId: 'item-1', warehouseId: 'wh-1', quantity: 10 }],
    batches: [{ id: 'batch-1', batchNumber: 'LOT-1', itemId: 'item-1', warehouseId: 'wh-1',
      quantity: 10, manufactureDate: receiptDay, expiryDate: '2027-10-15' }],
    auditLogs: [{ id: 'receipt-1', action: 'Goods Receipt', entityType: 'PurchaseOrder', entityId: 'PO-1', timestamp: receiptDay,
      details: 'Goods received for PO PO-1: 10 pcs of Cables delivered to Main under Batch Lot #LOT-1. Status updated to partially_received.' }],
    purchaseOrders: [{ id: 'PO-1', supplierId: 'supplier-1', date: receiptDay, status: 'partially_received' as const,
      totalAmount: 200, items: [{ itemId: 'item-1', quantity: 20, receivedQuantity: 10, rate: 10 }] }],
    invoices: [{ id: 'invoice-1', orderId: 'PO-1', orderType: 'purchase' as const, date: receiptDay, dueDate: '2026-11-15',
      status: 'partial' as const, totalAmount: 100, paidAmount: 40, lines: [{ itemId: 'item-1', quantity: 10,
        unitPrice: 10, taxableAmount: 100, gstRate: 0, cgst: 0, sgst: 0, igst: 0, lineTotal: 100 }] }],
    payments: [{ id: 'payment-1', invoiceId: 'invoice-1', date: receiptDay, amount: 40, method: 'bank_transfer' as const }]
  } };
  return snapshot;
}

function context<T extends PurchaseReturnPayload | SupplierSettlementPayload>(payload: T,
  snapshot = fixture(), id = 'return-1',
): ApprovalPostingContext {
  return { snapshot, actorId: 'operator-1', operationId: id, request: { id: 'request-' + id, ownerId: 'operator-1',
    revision: 3, status: 'approved', kind: 'kind' in payload ? supplierSettlementKind : purchaseReturnKind, payload: { ...payload } } };
}

describe('purchase return posting', () => {
  it('offers only a verified lot receipt and omits audit text and actor attributes', () => {
    const { data } = fixture();
    expect(purchaseReturnReceipts(data, 'PO-1', 'batch-1')).toEqual([{ id: 'receipt-1', timestamp: receiptDay }]);
    expect(purchaseReturnReceipts(data, 'PO-1', 'unknown')).toEqual([]);
    expect(purchaseReturnReceipts({ ...data, auditLogs: [] }, 'PO-1', 'batch-1')).toEqual([]);
    const conflicting = { ...data, auditLogs: [...data.auditLogs, { ...data.auditLogs[0], id: 'duplicate-claim' }] };
    expect(purchaseReturnReceipts(conflicting, 'PO-1', 'batch-1')).toEqual([]);
    const altered = { ...data, auditLogs: [{ ...data.auditLogs[0], details: data.auditLogs[0].details
      .replace('10 pcs', '10 unrelated narrative pcs') }] };
    expect(purchaseReturnReceipts(altered, 'PO-1', 'batch-1')).toEqual([]);
    expect(() => planPurchaseReturn(context(physical, { ...fixture(), data: altered }), empty)).toThrow(/unexpected evidence/);
    const wrongDay = { ...data, batches: [{ ...data.batches[0], manufactureDate: '2026-10-14' }] };
    expect(purchaseReturnReceipts(wrongDay, 'PO-1', 'batch-1')).toEqual([]);
  });

  it('supports partial then full receipt-level returns without changing the original documents', () => {
    const base = fixture();
    const before = structuredClone(base);
    const first = planPurchaseReturn(context(physical, base), empty);
    expect(base).toEqual(before);
    expect(first.effectIds).toEqual(['return-1']);
    expect(first.changes).not.toHaveProperty('purchaseOrders');
    expect(first.changes).not.toHaveProperty('invoices');
    expect(first.changes.inventory[0].currentStock).toBe(7);
    expect(first.changes.stockLevels[0].quantity).toBe(7);
    expect(first.changes.batches[0].quantity).toBe(7);
    expect(first.changes.purchaseReturns[0]).toMatchObject({ id: 'return-1', requestId: 'request-return-1', postedBy: 'operator-1', ...physical });
    const history = { ...empty, purchaseReturns: first.changes.purchaseReturns };
    const current = { ...base, data: { ...base.data, ...first.changes } };
    expect(() => planPurchaseReturn(context({ ...physical, quantity: 8 }, current), history)).toThrow(/remaining received/);
    expect(planPurchaseReturn(context({ ...physical, quantity: 7 }, current, 'return-2'), history).changes.batches[0].quantity).toBe(0);
  });

  it('blocks a mismatched supplier or lot, invalid quantity and missing receipt', () => {
    expect(() => planPurchaseReturn(context({ ...physical, supplierId: 'other' }), empty)).toThrow(/supplier/);
    expect(() => planPurchaseReturn(context({ ...physical, batchId: 'other' }), empty)).toThrow(/Batch/);
    expect(() => planPurchaseReturn(context({ ...physical, quantity: 0.0001 }), empty)).toThrow(/precision/);
    expect(() => planPurchaseReturn(context({ ...physical, receiptAuditId: 'other' }), empty)).toThrow(/Receipt/);
  });

  it('blocks ambiguous receipt claims and unreconciled stock', () => {
    const current = fixture();
    current.data.auditLogs.push({ ...current.data.auditLogs[0], id: 'receipt-2' });
    expect(() => planPurchaseReturn(context(physical, current), empty)).toThrow(/More than one receipt/);
    current.data.auditLogs.pop();
    current.data.inventory[0].currentStock = 11;
    expect(() => planPurchaseReturn(context(physical, current), empty)).toThrow(/Reconcile/);
  });

  it('blocks charged returns above the current lot or a shifted receipt date', () => {
    const current = fixture();
    current.data.batches[0].quantity = 2;
    expect(() => planPurchaseReturn(context(physical, current), empty)).toThrow(/insufficient/);
    current.data.batches[0].manufactureDate = '2026-10-14';
    expect(() => planPurchaseReturn(context(physical, current), empty)).toThrow(/prove/);
  });
});

const settlement: SupplierSettlementPayload = { purchaseReturnId: 'return-1', supplierId: 'supplier-1',
  invoiceId: 'invoice-1', kind: 'credit', amountPaise: 2000, evidenceReference: 'SC-1' };
const returnHistory = () => ({ ...empty, purchaseReturns: planPurchaseReturn(context(physical), empty).changes.purchaseReturns });

describe('supplier settlement', () => {
  it('posts a credit and separately received refund without stock or invoice replacements', () => {
    const history = returnHistory();
    const credit = planSupplierSettlement(context(settlement, fixture(), 'credit-1'), history);
    expect(Object.keys(credit.changes)).toEqual(['supplierCredits']);
    const prior = { ...history, supplierCredits: credit.changes.supplierCredits };
    const refund = { ...settlement, kind: 'refund' as const, amountPaise: 1000, evidenceReference: 'BANK-2' };
    const result = planSupplierSettlement(context(refund, fixture(), 'refund-1'), prior);
    expect(result.changes.supplierCredits[1]).toMatchObject(refund);
    expect(() => planSupplierSettlement(context({ ...refund, amountPaise: 1001 }), prior)).toThrow(/return value/);
    expect(() => planSupplierSettlement(context({ ...refund, evidenceReference: 'sc-1' }), prior)).toThrow(/already used/);
  });

  it('requires a posted return, one invoice, a linked payment for refunds and room against balance', () => {
    expect(() => planSupplierSettlement(context(settlement), empty)).toThrow(/posted physical/);
    const history = returnHistory();
    const snapshot = fixture();
    snapshot.data.invoices.push({ ...snapshot.data.invoices[0], id: 'other-invoice' });
    expect(() => planSupplierSettlement(context(settlement, snapshot), history)).toThrow(/linked purchase invoice/);
    snapshot.data.invoices.pop();
    snapshot.data.payments[0].amount = 90;
    expect(() => planSupplierSettlement(context(settlement, snapshot), history)).toThrow(/outstanding balance/);
    snapshot.data.payments.length = 0;
    expect(() => planSupplierSettlement(context({ ...settlement, kind: 'refund' }, snapshot), history)).toThrow(/linked supplier payment/);
  });
});
