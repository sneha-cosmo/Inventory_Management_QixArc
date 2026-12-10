import { describe, it, expect } from 'vitest';
import {
  DEFAULT_COVER_DAYS,
  reorderLevel,
  onOrderQuantity,
  hasDraftPoFor,
  suggestOrderQuantity,
  suggestSupplier,
  draftPoBlockReason,
  isValidDraftPoInput
} from '../src/rules/reorderPo';
import {
  evaluateActionGate,
  guardAction,
  getRoleDefaultSwitches
} from '../src/rules/permissions';
import { generateNotifications } from '../src/utils/notificationCenter';
import { getDraftPoBlockTooltip } from '../src/components/DraftPoDialog';
import { LOCALES } from '../src/locales';
import { Clock } from '../src/rules/clock';
import type { InventoryItem, PurchaseOrder, Staff, Warehouse } from '../src/types';

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'item-1',
    name: 'Cotton Yarn 40s',
    sku: 'CY-040',
    categoryId: 'cat-1',
    unit: 'kg',
    currentStock: 40,
    minStock: 20,
    dailyConsumption: 10,
    leadTime: 5,
    safetyStock: 20,
    ...overrides
  };
}

function makePo(overrides: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    id: 'PO-1',
    supplierId: 'sup-1',
    date: '1',
    status: 'pending',
    items: [{ itemId: 'item-1', quantity: 100, rate: 50, receivedQuantity: 0 }],
    totalAmount: 5000,
    ...overrides
  };
}

function makeStaff(role: Staff['role']): Staff {
  return {
    id: `STF-${role.toUpperCase()}`,
    name: `Test ${role}`,
    email: `${role}@example.com`,
    role,
    permissions: getRoleDefaultSwitches(role) as Staff['permissions']
  };
}

describe('Reorder Draft PO Pure Rules (src/rules/reorderPo.ts)', () => {
  it('computes reorder level and worked example suggested quantity (170 without on-order, 70 with 100 on order)', () => {
    const item = makeItem({
      dailyConsumption: 10,
      leadTime: 5,
      safetyStock: 20,
      currentStock: 40
    });

    expect(DEFAULT_COVER_DAYS).toBe(14);
    expect(reorderLevel(item)).toBe(70);
    expect(suggestOrderQuantity(item, 0)).toBe(170);
    expect(suggestOrderQuantity(item, 100)).toBe(70);
  });

  it('never returns a negative suggested order quantity', () => {
    const item = makeItem({
      dailyConsumption: 10,
      leadTime: 5,
      safetyStock: 20,
      currentStock: 40
    });

    expect(suggestOrderQuantity(item, 500)).toBe(0);
    expect(suggestOrderQuantity(makeItem({ currentStock: 1000 }), 0)).toBe(0);
  });

  it('counts only the unreceived part of partially_received POs and ignores received, draft, and cancelled POs', () => {
    const orders: PurchaseOrder[] = [
      makePo({
        id: 'PO-PENDING',
        status: 'pending',
        items: [{ itemId: 'item-1', quantity: 60, rate: 50, receivedQuantity: 0 }]
      }),
      makePo({
        id: 'PO-PARTIAL',
        status: 'partially_received',
        items: [{ itemId: 'item-1', quantity: 100, rate: 50, receivedQuantity: 65 }]
      }),
      makePo({
        id: 'PO-OVER-RECEIVED',
        status: 'partially_received',
        items: [{ itemId: 'item-1', quantity: 20, rate: 50, receivedQuantity: 25 }]
      }),
      makePo({
        id: 'PO-RECEIVED',
        status: 'received',
        items: [{ itemId: 'item-1', quantity: 200, rate: 50, receivedQuantity: 200 }]
      }),
      makePo({
        id: 'PO-DRAFT',
        status: 'draft',
        items: [{ itemId: 'item-1', quantity: 300, rate: 50, receivedQuantity: 0 }]
      }),
      makePo({
        id: 'PO-CANCELLED',
        status: 'cancelled',
        items: [{ itemId: 'item-1', quantity: 400, rate: 50, receivedQuantity: 0 }]
      }),
      makePo({
        id: 'PO-OTHER-ITEM',
        status: 'pending',
        items: [{ itemId: 'item-2', quantity: 999, rate: 10, receivedQuantity: 0 }]
      })
    ];

    // 60 (pending) + 35 (100 - 65 partially_received) + 0 (clamped over-received) = 95
    expect(onOrderQuantity('item-1', orders)).toBe(95);
    expect(hasDraftPoFor('item-1', orders)).toBe(true);
    expect(hasDraftPoFor('item-2', orders)).toBe(false);
  });

  it('suggests the supplier and rate from the most recent non-cancelled PO, or null if never ordered', () => {
    const orders: PurchaseOrder[] = [
      makePo({
        id: 'PO-OLD',
        supplierId: 'sup-1',
        date: '1',
        status: 'received',
        items: [{ itemId: 'item-1', quantity: 50, rate: 42 }]
      }),
      makePo({
        id: 'PO-LATEST-VALID',
        supplierId: 'sup-2',
        date: '2',
        status: 'pending',
        items: [{ itemId: 'item-1', quantity: 80, rate: 48.5 }]
      }),
      makePo({
        id: 'PO-NEWEST-CANCELLED',
        supplierId: 'sup-3',
        date: '3',
        status: 'cancelled',
        items: [{ itemId: 'item-1', quantity: 100, rate: 99 }]
      })
    ];

    expect(suggestSupplier('item-1', orders)).toEqual({ supplierId: 'sup-2', rate: 48.5 });
    expect(suggestSupplier('item-never-ordered', orders)).toBeNull();
  });

  it('returns all three block reasons and null when creation is allowed', () => {
    const lowItem = makeItem({ currentStock: 40 }); // reorderLevel = 70, target = 210
    const healthyItem = makeItem({ currentStock: 71 });

    // Allowed when below reorder level and no draft / open coverage
    expect(draftPoBlockReason(lowItem, [])).toBeNull();

    // Allowed when exactly at reorder level (<=)
    expect(draftPoBlockReason(makeItem({ currentStock: 70 }), [])).toBeNull();

    // Blocked: not_below_reorder
    expect(draftPoBlockReason(healthyItem, [])).toBe('not_below_reorder');

    // Blocked: covered_by_open_po (stock 40 + onOrder 170 = 210 >= target 210)
    const coveringPo = makePo({
      status: 'pending',
      items: [{ itemId: 'item-1', quantity: 170, rate: 50, receivedQuantity: 0 }]
    });
    expect(draftPoBlockReason(lowItem, [coveringPo])).toBe('covered_by_open_po');

    // Blocked: draft_exists (takes precedence even if healthy or covered)
    const draftPo = makePo({
      id: 'PO-DRAFT',
      status: 'draft',
      items: [{ itemId: 'item-1', quantity: 50, rate: 50, receivedQuantity: 0 }]
    });
    expect(draftPoBlockReason(lowItem, [draftPo])).toBe('draft_exists');
    expect(draftPoBlockReason(healthyItem, [draftPo])).toBe('draft_exists');
  });

  it('validates draft PO form inputs strictly', () => {
    expect(isValidDraftPoInput('sup-1', 1, 0)).toBe(true);
    expect(isValidDraftPoInput('sup-1', 170, 55.5)).toBe(true);

    expect(isValidDraftPoInput('', 10, 50)).toBe(false);
    expect(isValidDraftPoInput('   ', 10, 50)).toBe(false);
    expect(isValidDraftPoInput('sup-1', 0, 50)).toBe(false);
    expect(isValidDraftPoInput('sup-1', -5, 50)).toBe(false);
    expect(isValidDraftPoInput('sup-1', 10.5, 50)).toBe(false);
    expect(isValidDraftPoInput('sup-1', NaN, 50)).toBe(false);
    expect(isValidDraftPoInput('sup-1', 10, -1)).toBe(false);
    expect(isValidDraftPoInput('sup-1', 10, Infinity)).toBe(false);
    expect(isValidDraftPoInput('sup-1', 10, NaN)).toBe(false);
  });
});

describe('Draft PO Permissions, Notifications Isolation & Localization', () => {
  it('allows admin and inventory_manager, denies billing_clerk, production_supervisor, and viewer with Permission denied audit log', () => {
    const allowedRoles: Staff['role'][] = ['admin', 'inventory_manager'];
    const deniedRoles: Staff['role'][] = ['billing_clerk', 'production_supervisor', 'viewer'];

    for (const role of allowedRoles) {
      const user = makeStaff(role);
      expect(evaluateActionGate(user, 'createDraftPoFromAlert', 'en').allowed).toBe(true);
      const audits: string[] = [];
      expect(
        guardAction({
          user,
          action: 'createDraftPoFromAlert',
          addAuditLog: (action) => audits.push(action)
        })
      ).toBe(true);
      expect(audits).toEqual([]);
    }

    for (const role of deniedRoles) {
      const user = makeStaff(role);
      const gate = evaluateActionGate(user, 'createDraftPoFromAlert', 'en');
      expect(gate.allowed).toBe(false);
      expect(gate.reason.length).toBeGreaterThan(0);

      const audits: Array<{ action: string; entityType: string; details: string }> = [];
      expect(
        guardAction({
          user,
          action: 'createDraftPoFromAlert',
          addAuditLog: (action, entityType, _entityId, details) => {
            audits.push({ action, entityType, details });
          }
        })
      ).toBe(false);
      expect(audits).toHaveLength(1);
      expect(audits[0].action).toBe('Permission denied');
      expect(audits[0].entityType).toBe('Security');
      expect(audits[0].details).toContain('createDraftPoFromAlert');
    }
  });

  it('does not change notification count when a draft PO is added', () => {
    const item = makeItem({ currentStock: 40 });
    const wh: Warehouse = { id: 'wh-1', name: 'Main Hub', location: 'Mumbai' };
    const refDate = Clock.getCurrentDate();

    const before = generateNotifications({
      inventory: [item],
      batches: [],
      purchaseOrders: [],
      invoices: [],
      transfers: [],
      warehouses: [wh],
      role: 'admin',
      referenceDate: refDate
    });

    const draftPo = makePo({
      id: 'PO-DRAFT-1',
      status: 'draft',
      date: Clock.getCurrentDateString(),
      items: [{ itemId: item.id, quantity: 170, rate: 50, receivedQuantity: 0 }],
      totalAmount: 8500
    });

    const after = generateNotifications({
      inventory: [item],
      batches: [],
      purchaseOrders: [draftPo],
      invoices: [],
      transfers: [],
      warehouses: [wh],
      role: 'admin',
      referenceDate: refDate
    });

    expect(after.notifications.length).toBe(before.notifications.length);
    expect(after.notifications.map(n => n.id)).toEqual(before.notifications.map(n => n.id));
  });

  it('provides non-empty localized English and Tamil strings and block tooltips', () => {
    expect(LOCALES.en.draftPoButton).toBe('Create draft PO');
    expect(LOCALES.ta.draftPoButton).toBe('வரைவு கொள்முதல் ஆணையை உருவாக்கு');

    const reasons = ['draft_exists', 'covered_by_open_po', 'not_below_reorder'] as const;
    for (const reason of reasons) {
      expect(getDraftPoBlockTooltip(reason, 'en').trim().length).toBeGreaterThan(0);
      expect(getDraftPoBlockTooltip(reason, 'ta').trim().length).toBeGreaterThan(0);
    }
  });
});
