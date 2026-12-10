import { describe, expect, it } from 'vitest';
import {
  amountPaise, buildReplenishmentRows, MAX_PLANNER_PAISE, parseBudget, planReplenishment, validatePlannerDrafts
} from '../src/rules/replenishmentPlanner';
import type { AuditLog, InventoryItem, PurchaseOrder, SalesOrder, Supplier } from '../src/types';

const now = new Date('2026-12-07T09:00:00+05:30');
const item = {
  id: 'thread', sku: 'THREAD', name: 'Thread', categoryId: 'fiber', unit: 'kg',
  currentStock: 5, minStock: 10, dailyConsumption: 1, leadTime: 5, safetyStock: 2
} satisfies InventoryItem;
const supplier = { id: 'a', name: 'Alpha', category: 'fiber', contact: '', email: '' } satisfies Supplier;
const quickerSupplier = { ...supplier, id: 'b', name: 'Beta' };

function po(
  id: string, itemId = item.id, patch: Partial<PurchaseOrder> = {}
): PurchaseOrder {
  return {
    id, supplierId: supplier.id, date: '2026-11-01', status: 'received', totalAmount: 100,
    items: [{ itemId, quantity: 10, rate: 10 }], ...patch
  };
}

function sale(id: string, date: string, patch: Partial<SalesOrder> = {}): SalesOrder {
  return {
    id, customerId: 'customer', customerName: 'Company', date, status: 'delivered',
    items: [{ itemId: item.id, quantity: 20, rate: 50 }], totalAmount: 1000, ...patch
  };
}

function data(inventory = [item], purchaseOrders = [po('received')], salesOrders: SalesOrder[] = []) {
  return { inventory, purchaseOrders, salesOrders, suppliers: [supplier, quickerSupplier], now };
}

describe('replenishment recommendations', () => {
  it('lists stock at and below the configured threshold and excludes healthy stock', () => {
    const rows = buildReplenishmentRows(data([
      item, { ...item, id: 'at', currentStock: 10 }, { ...item, id: 'above', currentStock: 11 }
    ]));
    expect(rows.map(row => [row.item.id, row.threshold])).toEqual([['thread', 10], ['at', 10]]);
    expect(rows[0].suggestedQuantity).toBe(6);
    expect(rows[0].dailyDemand).toBeNull();
    expect(rows[0].offers[0]).toMatchObject({ rate: 10, priceOrderId: 'received', leadDays: null, onTimeRatio: null });
  });

  it('uses delivered sales over an observed window and requires distinct order days over a meaningful span', () => {
    const fourDays = [
      sale('1', '2026-11-01'), sale('2', '2026-11-08'),
      sale('3', '2026-11-15'), sale('4', '2026-11-24')
    ];
    const histories = [...fourDays, sale('future', '2026-12-08'),
      sale('cancelled', '2026-11-29', { status: 'cancelled' }), sale('way-old', '2026-07-01')];
    const [row] = buildReplenishmentRows(data([item], [po('received')], histories));
    expect(row.demandOrderDays).toBe(4);
    expect(row.dailyDemand).toBeCloseTo(80 / 37);
    expect(row.suggestedQuantity).toBeGreaterThan(30);
    expect(buildReplenishmentRows(data([item], [], fourDays.slice(0, 3)))[0].dailyDemand).toBeNull();
    expect(buildReplenishmentRows(data([item], [], [
      ...fourDays, { ...fourDays[0] }
    ]))[0].demandOrderDays).toBe(3);
  });

  it('uses incoming quantities and suppresses items that already have a draft or sufficient open stock', () => {
    const [covered] = buildReplenishmentRows(data([item], [po('open', item.id, { status: 'pending' })]));
    expect(covered).toMatchObject({ onOrder: 10, blocked: 'Covered by incoming stock', suggestedQuantity: 0 });
    const [receivedPart] = buildReplenishmentRows(data([item], [po('partial', item.id, {
      status: 'partially_received', items: [{ itemId: item.id, quantity: 10, rate: 10, receivedQuantity: 8 }]
    })]));
    expect(receivedPart).toMatchObject({ onOrder: 2, suggestedQuantity: 4 });
    const [drafted] = buildReplenishmentRows(data([item], [po('draft', item.id, { status: 'draft' })]));
    expect(drafted.blocked).toBe('Existing draft');
  });

  it('ranks eligible suppliers using actual lead time, reliability, and price evidence', () => {
    const sales = ['01', '08', '15', '24'].map(day => sale(day, '2026-11-' + day));
    const receipts = [1, 2, 3].flatMap(i => [
      po('slow-' + i, item.id, { expectedDate: '2026-11-02', receivedDate: '2026-11-22',
        items: [{ itemId: item.id, quantity: 10, rate: 2 }] }),
      po('fast-' + i, item.id, { supplierId: quickerSupplier.id, expectedDate: '2026-11-03',
        receivedDate: '2026-11-02', items: [{ itemId: item.id, quantity: 10, rate: 12 }] })
    ]);
    const [row] = buildReplenishmentRows(data([item], receipts, sales));
    expect(row.offers.map(offer => offer.supplierId)).toEqual(['b', 'a']);
    expect(row.offers[0]).toMatchObject({ rate: 12, leadDays: 1, onTimeRatio: 1 });
    expect(row.offers[1]).toMatchObject({ rate: 2, leadDays: 21, onTimeRatio: 0 });
  });

  it('includes unpriced category suppliers stored as names or identifiers, including Threads', () => {
    const categories = [{ id: 'cat-2', name: 'Threads' }, { id: 'cat-3', name: 'Accessories' }];
    const suppliers = [
      { ...supplier, id: 'threads-name', category: ' Threads ' },
      { ...supplier, id: 'threads-id', category: 'cat-2' },
      { ...supplier, id: 'accessories', category: 'accessories' }
    ];
    const rows = buildReplenishmentRows({
      ...data([{ ...item, categoryId: 'cat-2' }, { ...item, id: 'buttons', categoryId: 'cat-3' }], []),
      categories, suppliers
    });
    expect(rows.find(row => row.item.id === item.id)?.offers.map(offer => offer.supplierId))
      .toEqual(['threads-id', 'threads-name']);
    expect(rows.find(row => row.item.id === 'buttons')?.offers.map(offer => offer.supplierId))
      .toEqual(['accessories']);
    expect(rows.flatMap(row => row.offers).every(offer => offer.rate === null)).toBe(true);
    expect(planReplenishment(rows, {}, null).requests).toHaveLength(0);
  });

  it('uses legacy numeric IDs only as IDs and ignores missing or malformed category values', () => {
    const numericItem: InventoryItem = JSON.parse(JSON.stringify({ ...item, categoryId: 17 }));
    const labelItem = { ...item, id: 'label-item', categoryId: 'label-category' };
    const noCategoryItem: InventoryItem = JSON.parse(JSON.stringify({ ...item, id: 'no-category', categoryId: null }));
    const categories = [{ id: '17', name: 'Legacy threads' }, { id: 'label-category', name: '17' }];
    const suppliers: Supplier[] = JSON.parse(JSON.stringify([
      { ...supplier, id: 'numeric', category: 17 },
      { ...supplier, id: 'string-id', category: '17' },
      { ...supplier, id: 'label', category: ' Legacy Threads ' },
      { ...supplier, id: 'null', category: null },
      { ...supplier, id: 'missing', category: undefined },
      { ...supplier, id: 'boolean', category: true },
      { ...supplier, id: 'object', category: { id: 17 } },
      { ...supplier, id: 'array', category: [17] },
      { ...supplier, id: 'fractional', category: 17.1 }
    ]));
    const rows = buildReplenishmentRows({ ...data([numericItem, labelItem, noCategoryItem], []), categories, suppliers });
    expect(rows.find(row => row.item.id === item.id)?.offers.map(offer => offer.supplierId))
      .toEqual(['label', 'numeric', 'string-id']);
    expect(rows.find(row => row.item.id === labelItem.id)?.offers).toEqual([]);
    expect(rows.find(row => row.item.id === noCategoryItem.id)?.offers).toEqual([]);
    expect(rows.flatMap(row => row.offers).every(offer => offer.rate === null)).toBe(true);
  });

  it('counts one audited completion per PO and ignores partial, conflicting and mismatched evidence', () => {
    const orders = ['a', 'b', 'c', 'conflict', 'partial'].map(id =>
      po(id, item.id, { expectedDate: '2026-11-05' }));
    const event = (entityId: string, day: string, status: string, detailId = entityId): AuditLog => ({
      id: [entityId, day, status, detailId].join('-'), action: 'Goods Receipt', entityType: 'PurchaseOrder',
      entityId, timestamp: '2026-11-' + day + 'T08:00:00Z',
      details: 'Goods received for PO ' + detailId + ': 5 kg of Thread delivered to Central under Batch Lot #1. Status updated to ' + status + '.'
    });
    const auditLogs = [
      event('a', '02', 'partially_received'), event('a', '03', 'received'), event('a', '03', 'received'),
      event('b', '05', 'received'), event('c', '07', 'received'),
      event('conflict', '05', 'received'), event('conflict', '06', 'received'),
      event('partial', '03', 'partially_received'), event('partial', '04', 'received', 'other')
    ];
    const source = { ...data([item], orders), auditLogs };
    const [offer] = buildReplenishmentRows(source)[0].offers;
    expect(offer).toMatchObject({ leadDays: 4, leadSamples: 3, reliabilitySamples: 3 });
    expect(offer.onTimeRatio).toBeCloseTo(2 / 3);
    const [unknown] = buildReplenishmentRows({
      ...source, auditLogs: auditLogs.filter(log => log.entityId !== 'c')
    })[0].offers;
    expect(unknown).toMatchObject({ leadDays: null, onTimeRatio: null, leadSamples: 2 });
  });

  it('does not manufacture a price, lead time or reliability from drafts or incomplete receipts', () => {
    const [row] = buildReplenishmentRows(data([item], [po('draft', item.id, { status: 'cancelled' }),
      po('old', item.id, { date: '2023-01-01' }),
      po('missing', item.id, { items: [{ itemId: item.id, quantity: 10, rate: 0 }] })]));
    expect(row.offers.every(offer => offer.rate === null && offer.leadDays === null && offer.onTimeRatio === null)).toBe(true);
    const plan = planReplenishment([row], {}, null);
    expect(plan.requests).toHaveLength(0);
    expect(plan.lines[0].issue).toContain('No usable');
  });
});

describe('budget, grouped preview and draft validation', () => {
  const second = { ...item, id: 'buttons', currentStock: 0 };
  const source = data([item, second], [po('order1'), po('order2', second.id)]);
  const rows = buildReplenishmentRows(source);

  it('prioritizes stockouts and explains reductions and exclusions under a budget', () => {
    const plan = planReplenishment(rows, {}, 8_000);
    expect(plan.lines.map(line => [line.row.item.id, line.quantity])).toEqual([['buttons', 8], ['thread', 0]]);
    expect(plan.lines[0].budgetNote).toContain('reduced');
    expect(plan.lines[1].budgetNote).toContain('Excluded');
    expect(plan.overBudget).toBe(false);
    expect(plan.totalPaise).toBe(8_000);
    expect(parseBudget('0')).toBe(0);
    expect(parseBudget('12.345')).toBeUndefined();
    expect(parseBudget('12.34')).toBe(1_234);
    expect(amountPaise(3, 0.01)).toBe(3);
  });

  it('rounds decimal line totals half up and applies the same boundary to the budget', () => {
    expect(amountPaise(1, 1.005)).toBe(101);
    expect(amountPaise(1, 1.015)).toBe(102);
    expect(amountPaise(0.5, 2.01)).toBe(101);
    expect(amountPaise(10_000, 123_456.789)).toBe(123_456_789_000);
    expect(amountPaise(1, 1e-7)).toBe(0);
    expect(amountPaise(Number.MAX_SAFE_INTEGER, 100)).toBe(Infinity);
    expect(parseBudget('90071992547409.91')).toBeUndefined();
    expect(parseBudget('90071992547409.92')).toBeUndefined();

    const fractionalRate = data([item], [po('fractional-price', item.id, {
      items: [{ itemId: item.id, quantity: 10, rate: 1.005 }]
    })]);
    const draft = planReplenishment(buildReplenishmentRows(fractionalRate), { [item.id]: { quantity: '1' } }, 101);
    expect(draft.totalPaise).toBe(101);
    expect(validatePlannerDrafts(draft.requests, 100, fractionalRate)).toBe(false);
    expect(validatePlannerDrafts(draft.requests, 101, fractionalRate)).toBe(true);
  });

  it('enforces the exact rupee-number ceiling for budgets, line previews and combined drafts', () => {
    expect(parseBudget('70368744177663.99')).toBe(MAX_PLANNER_PAISE - 1);
    expect(parseBudget('70368744177664.00')).toBe(MAX_PLANNER_PAISE);
    expect(parseBudget('70368744177664.01')).toBeUndefined();
    expect(amountPaise(MAX_PLANNER_PAISE - 1, 0.01)).toBe(MAX_PLANNER_PAISE - 1);
    expect(amountPaise(MAX_PLANNER_PAISE, 0.01)).toBe(MAX_PLANNER_PAISE);
    expect(amountPaise(MAX_PLANNER_PAISE + 1, 0.01)).toBe(Infinity);
    expect(amountPaise(Number.MAX_SAFE_INTEGER, 0.01)).toBe(Infinity);

    const rated = (id: string, itemId: string) => po(id, itemId, { items: [{ itemId, quantity: 10, rate: 0.01 }] });
    const source = data([item, second], [rated('low-rate', item.id), rated('second-rate', second.id)]);
    const candidates = buildReplenishmentRows(source);
    const selection = { [item.id]: { quantity: String(MAX_PLANNER_PAISE - 1) }, [second.id]: { quantity: '1' } };
    const atLimit = planReplenishment(candidates, selection, MAX_PLANNER_PAISE);
    expect(atLimit).toMatchObject({ totalPaise: MAX_PLANNER_PAISE, hasErrors: false, overBudget: false });
    expect(validatePlannerDrafts(atLimit.requests, MAX_PLANNER_PAISE, source)).toBe(true);
    expect(validatePlannerDrafts(atLimit.requests, MAX_PLANNER_PAISE - 1, source)).toBe(false);

    const overTotal = planReplenishment(candidates, { ...selection, [second.id]: { quantity: '2' } }, null);
    expect(overTotal).toMatchObject({ overCurrencyLimit: true, hasErrors: true });
    expect(validatePlannerDrafts(overTotal.requests, null, source)).toBe(false);

    const unsafeLine = planReplenishment(candidates,
      { ...selection, [item.id]: { quantity: String(Number.MAX_SAFE_INTEGER) } }, null);
    expect(unsafeLine.hasErrors).toBe(true);
    expect(unsafeLine.lines.find(line => line.row.item.id === item.id)?.issue).toContain('currency limit');
    const request = atLimit.requests.find(draft => draft.itemId === item.id)!;
    expect(validatePlannerDrafts([{ ...request, quantity: Number.MAX_SAFE_INTEGER }], null, source)).toBe(false);
  });

  it('enforces user-entered MOQ and refuses to silently change manual over-budget quantities', () => {
    const constrained = planReplenishment(rows, { buttons: { minimums: { a: '9' } } }, 8_000);
    expect(constrained.lines[0].quantity).toBe(0);
    const manuallyEdited = planReplenishment(rows, { buttons: { quantity: '10' } }, 8_000);
    expect(manuallyEdited.lines[0].quantity).toBe(10);
    expect(manuallyEdited.overBudget).toBe(true);
    expect(planReplenishment(rows, { buttons: { quantity: '4', minimums: { a: '5' } } }, null).hasErrors).toBe(true);
    const expanded = planReplenishment(rows, { buttons: { minimums: { a: '13' } } }, null);
    expect(expanded.requests[0].quantity).toBe(13);
  });

  it('groups edited purchase quantities under the chosen supplier with accurate total', () => {
    const plan = planReplenishment(rows, { thread: { quantity: '2', supplierId: 'a' } }, null);
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].supplier.supplierId).toBe('a');
    expect(plan.groups[0].lines).toHaveLength(2);
    expect(plan.groups[0].totalPaise).toBe(13_000);
    expect(plan.requests.find(request => request.itemId === item.id)?.quantity).toBe(2);
    const manualSupplier = planReplenishment(rows, { thread: { supplierId: 'b' } }, null);
    expect(manualSupplier.lines.find(line => line.row.item.id === item.id)?.offer?.supplierId).toBe('b');
    expect(manualSupplier.requests.every(request => request.itemId !== item.id)).toBe(true);
  });

  it('revalidates a complete explicit submission against current stock, supplier rates and budget', () => {
    const plan = planReplenishment(rows, {}, null);
    const first = plan.requests[0];
    const before = JSON.stringify(source);
    expect(validatePlannerDrafts(plan.requests, plan.totalPaise, source)).toBe(true);
    expect(validatePlannerDrafts(plan.requests, plan.totalPaise - 1, source)).toBe(false);
    expect(validatePlannerDrafts([first, first], null, source)).toBe(false);
    expect(validatePlannerDrafts([{ ...first, rate: 5 }], null, source)).toBe(false);
    expect(validatePlannerDrafts([{ ...first, minimumQuantity: first.quantity + 1 }], null, source)).toBe(false);
    expect(validatePlannerDrafts([first], null, data([item, { ...second, currentStock: 20 }]))).toBe(false);
    expect(validatePlannerDrafts([first], null, {
      ...source,
      purchaseOrders: [...source.purchaseOrders, po('already-drafted', first.itemId, { status: 'draft' })]
    })).toBe(false);
    expect(JSON.stringify(source)).toBe(before);
  });
});
