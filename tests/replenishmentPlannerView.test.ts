import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import PurchasePage from '../src/pages/Purchase';
import ReplenishmentPlanner from '../src/components/ReplenishmentPlanner';
import type { InventoryItem, PurchaseOrder, Staff, Supplier } from '../src/types';

const now = new Date('2026-12-07T09:00:00+05:30');
const inventory: InventoryItem[] = [{
  id: 'thread', sku: 'THREAD', name: 'Thread', categoryId: 'fiber', unit: 'kg',
  currentStock: 1, minStock: 5, dailyConsumption: 0, leadTime: 0, safetyStock: 0
}];
const suppliers: Supplier[] = [{ id: 'supplier', name: 'Recorded Supplier', category: 'fiber', contact: '', email: '' }];
const purchaseOrders: PurchaseOrder[] = [{
  id: 'receipt', date: '2026-11-01', status: 'received', totalAmount: 100, supplierId: 'supplier',
  items: [{ itemId: 'thread', quantity: 10, rate: 10 }]
}];

describe('Replenishment Planner integration', () => {
  it('adds a purchasing entry without replacing the purchase order register', () => {
    const html = renderToStaticMarkup(createElement(PurchasePage, {
      inventory, suppliers, purchaseOrders, warehouses: [], now,
      currentUser: { id: 'admin', role: 'admin' } as Staff,
      onCreatePlannerDrafts: vi.fn(), onAddPO: vi.fn(), onAddSupplier: vi.fn()
    }));
    expect(html).toContain('Replenishment Planner');
    expect(html).toContain('Purchase Orders');
    expect(html).toContain('receipt');
  });

  it('renders real recommendation and missing evidence labels without creating draft orders on display', () => {
    const createDrafts = vi.fn();
    const props = { inventory, suppliers, purchaseOrders, salesOrders: [], now, onCreateDrafts: createDrafts, onBack: vi.fn() };
    const html = renderToStaticMarkup(createElement(ReplenishmentPlanner, { ...props, canCreate: true }));
    expect(html).toContain('Purchase budget');
    expect(html).toContain('Recorded Supplier');
    expect(html).toContain('Thread');
    expect(html).toContain('Threshold-based suggestion');
    expect(html).toContain('Supplier lead time unknown');
    expect(html).toContain('Preview draft POs');
    expect(html).toContain('Supplier comparison');
    expect(createDrafts).not.toHaveBeenCalled();

    const denied = renderToStaticMarkup(createElement(ReplenishmentPlanner, { ...props, canCreate: false }));
    expect(denied).toContain('Purchase order creation permission is required');
    expect(denied).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Preview draft POs/s);
    expect(createDrafts).not.toHaveBeenCalled();
  });
});
