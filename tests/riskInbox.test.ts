import { describe, expect, it } from 'vitest';
import { detectRiskAlerts, type RiskInput } from '../src/rules/riskInbox';
import { canReviewRiskInbox, canViewRiskInbox } from '../src/rules/riskInboxAccess';
import { saveRiskReview, type RiskReview, type RiskReviewStorage } from '../src/persistence/riskInboxReviews';
import type { InventoryAdjustment, InventoryItem, Invoice, PurchaseOrder, SalesOrder } from '../src/types';

const item: InventoryItem = {
  id: 'item', sku: 'SKU-1', name: 'Steel bolts', unit: 'pcs', categoryId: 'parts',
  currentStock: 100, minStock: 100, dailyConsumption: 5, leadTime: 2, safetyStock: 10
};

const now = new Date('2026-04-29T09:00:00+05:30');

const adjustment = (id: string, date: string, quantity: number, changes: Partial<InventoryAdjustment> = {}): InventoryAdjustment => ({
  id, itemId: item.id, warehouseId: 'warehouse', type: 'damage', quantity, date, reason: 'Fixture inventory count', ...changes
});

const sale = (id: string, date: string, rate: number, changes: Partial<SalesOrder> = {}): SalesOrder => ({
  id, customerId: 'customer', customerName: 'Customer', date, status: 'delivered',
  items: [{ itemId: item.id, quantity: 5, rate }], totalAmount: 5 * rate, ...changes
});

const purchase = (id: string, changes: Partial<PurchaseOrder> = {}): PurchaseOrder => ({
  id, supplierId: 'supplier', date: '2026-03-25', expectedDate: '2026-03-30',
  status: 'received', receivedDate: '2026-03-30',
  items: [{ itemId: item.id, quantity: 10, receivedQuantity: 10, rate: 100 }],
  totalAmount: 1000, ...changes
});

const invoice = (id: string, changes: Partial<Invoice> = {}): Invoice => ({
  id, orderId: 'order', orderType: 'sales', date: '2026-04-05', dueDate: '2026-04-19',
  totalAmount: 500, paidAmount: 0, status: 'unpaid', ...changes
});

function detect(changes: Partial<RiskInput> = {}) {
  return detectRiskAlerts({
    inventory: [item], adjustments: [], salesOrders: [], purchaseOrders: [], invoices: [], auditLogs: [], suppliers: [], now,
    ...changes
  });
}

const dayHistory = ['2026-04-01', '2026-04-01', '2026-04-03', '2026-04-03', '2026-04-06', '2026-04-06'];
const salesHistory = dayHistory.map((day, index) => sale(`history-${index}`, day, 100));

describe('Risk Inbox detection', () => {
  it('flags substantial damage, explains the deterministic threshold and identifies the recorded actor', () => {
    const [result] = detect({
      adjustments: [adjustment('large', '2026-04-28', -55), adjustment('small', '2026-04-29', -3)],
      auditLogs: [{
        id: 'audit-1', action: 'Inventory Adjustment', entityType: 'InventoryAdjustment', entityId: 'large',
        timestamp: '2026-04-28T07:00:00Z', details: '', operatorName: 'Count supervisor'
      }]
    });
    expect(result).toMatchObject({ category: 'stock_damage', severity: 'high', operator: 'Count supervisor',
      observed: '55 pcs removed', comparison: expect.stringContaining('25 pcs'), references: ['large'] });
  });

  it('classifies an explicit severe write-off even with no usable minimum stock', () => {
    const [alert] = detect({
      inventory: [{ ...item, minStock: 0 }],
      adjustments: [adjustment('severe', '2026-04-28', -2, { type: 'correction', disposition: 'Scrapped', severity: 'Total Loss' })]
    });
    expect(alert).toMatchObject({ category: 'stock_damage', severity: 'high' });
  });

  it('recognizes atypical corrections with sufficient comparable history, but omits normal adjustments', () => {
    const history = dayHistory.map((date, index) =>
      adjustment(`correct-${index}`, date, -4, { type: 'correction' }));
    const results = detect({ adjustments: [
      ...history, adjustment('big', '2026-04-25', -20, { type: 'correction' }),
      adjustment('normal', '2026-04-26', -6, { type: 'correction' }),
      adjustment('other-site', '2026-04-25', -20, { type: 'correction', warehouseId: 'other' })
    ] });
    expect(results.filter(result => result.category === 'stock_reduction')).toEqual([
      expect.objectContaining({ severity: 'medium', references: ['big'], comparison: expect.stringContaining('Median 4 pcs across 6') })
    ]);
  });

  it('groups repeated reductions once in a window and excludes returns and different warehouses', () => {
    const adjustments = [
      adjustment('a', '2026-04-15', -2), adjustment('b', '2026-04-17', -1),
      adjustment('c', '2026-04-20', -2), adjustment('d', '2026-04-21', -2),
      adjustment('other-site', '2026-04-18', -2, { warehouseId: 'other' }),
      adjustment('return', '2026-04-18', -3, { type: 'return' })
    ];
    const results = detect({ adjustments });
    expect(results).toEqual([
      expect.objectContaining({ category: 'repeated_reductions', references: ['a', 'b', 'c'], severity: 'medium' })
    ]);
    expect(detect({ adjustments: [...adjustments].reverse() }).map(alert => alert.id))
      .toEqual(results.map(alert => alert.id));
  });

  it('uses the same-item completed order median as an implied discount and suppresses inadequate history', () => {
    const target = sale('low', '2026-04-10', 65);
    const unchanged = sale('normal', '2026-04-10', 80);
    const output = detect({ salesOrders: [...salesHistory, target, unchanged] });
    expect(output).toEqual([expect.objectContaining({
      category: 'sales_price', severity: 'medium', references: ['low'],
      comparison: expect.stringContaining('across 6 comparable prior completed orders'),
      explanation: expect.stringContaining('implied price reduction')
    })]);
    expect(detect({ salesOrders: [...salesHistory.slice(1), target] })).toEqual([]);
    expect(detect({ salesOrders: [...salesHistory.map(order => ({ ...order, date: '2026-04-01' })), target] })).toEqual([]);
    expect(detect({ salesOrders: [...salesHistory.map(order => ({ ...order, status: 'pending' as const })), target] })).toEqual([]);
  });

  it('uses tax-exclusive prior receipt rates and combines overlapping below-cost and low-price evidence', () => {
    const output = detect({
      salesOrders: [...salesHistory, sale('below', '2026-04-10', 60)],
      purchaseOrders: [purchase('used', { receivedDate: '2026-04-08' }), purchase('future', { receivedDate: '2026-04-11' })]
    });
    expect(output).toEqual([expect.objectContaining({
      category: 'below_cost', severity: 'high', references: ['below', 'used'],
      explanation: expect.stringContaining('also 40% below')
    })]);
  });

  it('uses dated goods receipt events where the purchase model did not save receipt dates', () => {
    expect(detect({
      salesOrders: [sale('below', '2026-04-10', 80)],
      purchaseOrders: [purchase('audit-only', { receivedDate: undefined })],
      auditLogs: [{
        id: 'received', action: 'Goods Receipt', entityType: 'PurchaseOrder', entityId: 'audit-only',
        timestamp: '2026-04-09T07:00:00Z', details: ''
      }]
    })).toEqual([expect.objectContaining({ category: 'below_cost', references: ['below', 'audit-only'] })]);
  });

  it('retains earlier partial receipt evidence after another receipt and excludes sales before any receipt', () => {
    const po = purchase('multiple-receipts', { receivedDate: '2026-04-12' });
    const saleRows = [
      sale('before-any', '2026-04-07', 80),
      sale('between-receipts', '2026-04-10', 80),
      sale('after-final', '2026-04-13', 80)
    ];
    const receipt = (day: string, status: string, quantity = 5) => ({
      id: day, action: 'Goods Receipt', entityType: 'PurchaseOrder', entityId: po.id,
      timestamp: day + 'T07:00:00Z',
      details: 'Goods received for PO ' + po.id + ': ' + quantity +
        ' pcs of Steel bolts delivered to Central under Batch Lot #1. Status updated to ' + status + '.'
    });
    const earlier = receipt('2026-04-08', 'partially_received');
    const [prior] = detect({ salesOrders: saleRows.slice(0, 2),
      purchaseOrders: [{ ...po, receivedDate: undefined, status: 'partially_received' }], auditLogs: [earlier] });
    const later = detect({ salesOrders: saleRows, purchaseOrders: [po],
      auditLogs: [earlier, receipt('2026-04-09', 'partially_received', 0), receipt('2026-04-12', 'received')] });
    expect(later.map(alert => alert.references[0])).toEqual(['after-final', 'between-receipts']);
    expect(later[1].id).toBe(prior.id);
    expect(later[1].comparison).toContain('2026-04-08');
    expect(later[0].comparison).toContain('2026-04-12');
  });

  it('avoids cost assertions without prior receipt evidence or when the latest day has conflicting rates', () => {
    const salesOrders = [sale('below', '2026-04-10', 50)];
    expect(detect({ salesOrders, purchaseOrders: [
      purchase('undated', { receivedDate: undefined }),
      purchase('same-day', { receivedDate: '2026-04-10' })
    ] })).toEqual([]);
    expect(detect({ salesOrders, purchaseOrders: [
      purchase('first'), purchase('second', { items: [{ itemId: item.id, quantity: 10, rate: 150 }] })
    ] })).toEqual([]);
  });

  it('surfaces one duplicate invoice lead per typed order and omits draft, void and cross-type invoices', () => {
    const invoices = [
      invoice('one'), invoice('two'), invoice('third', { status: 'partial' }),
      invoice('void', { status: 'void' }), invoice('draft', { status: 'draft' }),
      invoice('purchase', { orderType: 'purchase' })
    ];
    expect(detect({ invoices })).toEqual([expect.objectContaining({
      category: 'duplicate_invoice', severity: 'high', references: ['one', 'third', 'two'],
      observed: expect.stringContaining('3 active invoices')
    })]);
  });

  it('marks very late open POs low at 14 days and medium at 30 days', () => {
    const purchaseOrders = [
      purchase('low', { status: 'pending', expectedDate: '2026-04-15' }),
      purchase('medium', { status: 'partially_received', expectedDate: '2026-03-30' }),
      purchase('recent', { status: 'pending', expectedDate: '2026-04-16' }),
      purchase('undated', { status: 'pending', expectedDate: undefined }),
      purchase('received'), purchase('cancelled', { status: 'cancelled' })
    ];
    expect(detect({ purchaseOrders })).toEqual([
      expect.objectContaining({ category: 'late_purchase', severity: 'medium', references: ['medium'] }),
      expect.objectContaining({ category: 'late_purchase', severity: 'low', references: ['low'] })
    ]);
  });

  it('filters malformed dates and leaves records immutable', () => {
    const source = Object.freeze(adjustment('invalid', '2026-02-30', -50));
    expect(detect({ adjustments: Object.freeze([source]) })).toEqual([]);
    expect(source.quantity).toBe(-50);
  });

  it('reopens the evidence as a new unreviewed alert if a reused ID contains changed data', () => {
    const [original] = detect({ adjustments: [adjustment('reused', '2026-04-28', -50)] });
    const [restored] = detect({ adjustments: [adjustment('reused', '2026-04-28', -60)] });
    expect(original.id).not.toBe(restored.id);
  });
});

describe('Risk Inbox review workflow', () => {
  const admin = { id: 'admin', role: 'admin', name: 'Reviewer' };
  const viewer = { id: 'reader', role: 'viewer' };
  const denied = { id: 'reader', role: 'viewer', permissions: { viewFinancials: false } };

  it('requires report and financial permissions for access and audit management for review', () => {
    expect(canViewRiskInbox(viewer)).toBe(true);
    expect(canReviewRiskInbox(viewer)).toBe(false);
    expect(canViewRiskInbox(denied)).toBe(false);
    expect(canReviewRiskInbox(admin)).toBe(true);
  });

  it('writes only review metadata, keeps the reviewer identity, and supports reviewed, dismissed and reopened states', async () => {
    const rows = new Map<string, RiskReview>();
    const storage: RiskReviewStorage = {
      read: async () => [...rows.values()],
      put: async review => { rows.set(review.alertId, review); }
    };
    const transactions = Object.freeze([Object.freeze(adjustment('target', '2026-04-28', -55))]);
    const [target] = detect({ adjustments: transactions });
    expect(await saveRiskReview(storage, viewer, target.id, 'dismissed', now)).toBeNull();
    expect(await storage.read()).toEqual([]);
    for (const status of ['reviewed', 'dismissed', 'open'] as const) {
      await saveRiskReview(storage, admin, target.id, status, now);
      expect(await storage.read()).toEqual([{
        alertId: target.id, status, reviewerId: 'admin', reviewerName: 'Reviewer',
        reviewedAt: '2026-04-29 09:00:00'
      }]);
    }
    expect(detect({ adjustments: transactions })).toEqual([target]);
  });
});
