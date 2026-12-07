import { describe, expect, it } from 'vitest';
import type { AuditLog, InventoryItem, Invoice, PurchaseOrder, Supplier } from '../src/types';
import { buildSupplierPerformance, canViewSupplierPerformance, supplierPerformanceRules } from '../src/rules/supplierPerformance';

const now = new Date('2026-10-20T09:00:00+05:30');
const period = { start: '2026-10-01', end: '2026-10-20' };
const supplier: Supplier = { id: 's1', name: 'Supply One', contact: '', email: '', category: 'Parts' };
const other: Supplier = { ...supplier, id: 's2', name: 'Supply Two' };
const item: InventoryItem = {
  id: 'item', name: 'Fastener', sku: 'FAST', categoryId: 'parts', unit: 'pcs', uqc: 'PCS',
  currentStock: 40, minStock: 10, dailyConsumption: 0, leadTime: 0, safetyStock: 0
};

function po(id: string, options: Partial<PurchaseOrder> = {}): PurchaseOrder {
  return {
    id, supplierId: supplier.id, date: '2026-10-02', expectedDate: '2026-10-07', receivedDate: '2026-10-06',
    status: 'received', totalAmount: 40, items: [{ itemId: item.id, quantity: 4, receivedQuantity: 4, rate: 10 }], ...options
  };
}

function bill(order: PurchaseOrder, price = 10, quantity = order.items[0].receivedQuantity ?? 4): Invoice {
  const total = quantity * price;
  return {
    id: 'bill-' + order.id, orderId: order.id, orderType: 'purchase', date: '2026-10-09',
    dueDate: '2026-11-01', status: 'unpaid', totalAmount: total, paidAmount: 0,
    lines: [{ itemId: item.id, uqc: 'PCS', quantity, unitPrice: price, taxableAmount: total,
      gstRate: 0, cgst: 0, sgst: 0, igst: 0, lineTotal: total }]
  };
}

function receipt(order: PurchaseOrder, id: string, day: string, quantity: number, state = 'partially_received'): AuditLog {
  return {
    id, action: 'Goods Receipt', entityType: 'PurchaseOrder', entityId: order.id,
    timestamp: day + 'T08:00:00Z',
    details: 'Goods received for PO ' + order.id + ': ' + quantity + ' pcs delivered to Central. Status updated to ' + state + '.'
  };
}

function source(orders: PurchaseOrder[], invoices: Invoice[] = [], auditLogs: AuditLog[] = []) {
  return { suppliers: [supplier, other], orders, invoices, inventory: [item], auditLogs, now, period };
}

function score(orders: PurchaseOrder[], invoices: Invoice[] = [], auditLogs: AuditLog[] = []) {
  return buildSupplierPerformance(source(orders, invoices, auditLogs)).rows[0];
}

describe('supplier performance scorecard', () => {
  it('groups orders by supplier and keeps a zero-history supplier unscored', () => {
    const orders = [po('first'), po('second'), po('duplicate'), po('duplicate'),
      po('unknown', { supplierId: 'missing' }), po('draft', { status: 'draft' }), po('cancelled', { status: 'cancelled' })];
    const rows = buildSupplierPerformance(source(orders)).rows;
    expect(rows.map(row => [row.supplier.id, row.completedOrders, row.score])).toEqual([
      ['s1', 2, null], ['s2', 0, null]
    ]);
    expect(rows[1].needsAttention).toBe(false);
  });

  it('includes boundary PO dates and rejects invalid, reversed or future ranges', () => {
    const orders = [po('start', { date: '2026-10-01' }), po('end', { date: '2026-10-20' }),
      po('before', { date: '2026-09-30' }), po('future', { date: '2026-10-21' })];
    expect(score(orders).orders.map(order => order.order.id)).toEqual(['end', 'start']);
    for (const bad of [{ start: '2026-10-21', end: '2026-10-20' },
      { start: '2026-10-01', end: '2026-10-21' }, { start: '2026-09-31', end: '2026-10-01' }]) {
      expect(buildSupplierPerformance({ ...source(orders), period: bad }).validRange).toBe(false);
    }
  });

  it('does not penalize an open partial, but reports open excess and closed short receipt evidence', () => {
    const orderWith = (id: string, quantity: number, status: PurchaseOrder['status']) =>
      po(id, { status, items: [{ itemId: item.id, quantity: 4, receivedQuantity: quantity, rate: 10 }] });
    const partial = orderWith('partial', 2, 'partially_received');
    const excess = orderWith('excess', 5, 'partially_received');
    const short = orderWith('short', 3, 'received');
    const row = score([partial, excess, short, po('normal')]);
    expect(row.metrics.quantity).toMatchObject({ samples: 2, eligible: 2, value: null });
    const evidence = new Map(row.orders.map(order => [order.order.id, order]));
    expect(evidence.get('partial')).toMatchObject({ quantity: null, quantities: [{ status: 'Short' }] });
    expect(evidence.get('excess')?.quantities[0].status).toBe('Over');
    expect(evidence.get('short')?.quantity).toBe(0);
    expect(row.needsAttention).toBe(true);
  });

  it('counts distinct receipt events once and uses only the final audit date for delivery', () => {
    const order = po('receipts', { receivedDate: undefined });
    const first = receipt(order, 'part-one', '2026-10-05', 1);
    const second = receipt(order, 'part-two', '2026-10-05', 1);
    const final = receipt(order, 'closed', '2026-10-08', 2, 'received');
    const conflict = receipt(order, 'conflict', '2026-10-06', 1);
    const nonReceipt = { ...second, id: 'unrelated', action: 'Create Purchase Order' };
    const row = score([order], [], [first, { ...first }, second, final, conflict,
      { ...conflict, timestamp: '2026-10-09T08:00:00Z' }, nonReceipt]);
    expect(row.receiptCount).toBe(3);
    expect(row.orders[0]).toMatchObject({ actual: '2026-10-08', delivery: 0, quantity: 1,
      quantities: [{ ordered: 4, received: 4 }] });
  });

  it('does not infer deadlines from PO dates or completion from partial and contradictory evidence', () => {
    const missingDue = po('no-due', { expectedDate: undefined });
    const partialOnly = po('partial-audit', { receivedDate: undefined });
    const conflicting = po('date-conflict', { receivedDate: '2026-10-06' });
    const row = score([missingDue, partialOnly, conflicting], [], [
      receipt(partialOnly, 'partial', '2026-10-07', 1),
      receipt(conflicting, 'conflict', '2026-10-09', 4, 'received')
    ]);
    expect(row.metrics.delivery).toMatchObject({ value: null, samples: 0, eligible: 3 });
    expect(row.orders.find(order => order.order.id === 'no-due')).toMatchObject({
      actual: '2026-10-06', expected: null, delivery: null
    });
  });

  it('leaves audit-only multi-line completion and missing line quantities unavailable', () => {
    const multi = po('multi', { receivedDate: undefined, items: [
      { itemId: item.id, quantity: 4, receivedQuantity: 4, rate: 10 },
      { itemId: 'other', quantity: 1, rate: 10 }
    ] });
    expect(score([multi], [], [receipt(multi, 'receipt', '2026-10-06', 4, 'received')]).orders[0])
      .toMatchObject({ actual: null, quantity: null, closed: true });
  });

  it('excludes open orders with a missing, future or same-day deadline from completion eligibility', () => {
    const row = score([po('received'), po('due', { status: 'pending', expectedDate: '2026-10-20' }),
      po('past', { status: 'partially_received' }), po('next', { status: 'pending', expectedDate: '2026-10-30' }),
      po('unknown', { status: 'pending', expectedDate: undefined })]);
    expect(row.completedOrders).toBe(1);
    expect(row.metrics.completion).toMatchObject({ samples: 2, eligible: 2 });
  });

  it('scores fixed-weight reliable evidence with explicit on-time and late outcomes', () => {
    const short = po('late-short', { receivedDate: '2026-10-09',
      items: [{ itemId: item.id, quantity: 4, receivedQuantity: 3, rate: 10 }] });
    const exact = [po('exact'), po('second', { receivedDate: '2026-10-07' })];
    const orders = [...exact, short, po('open-late', { status: 'pending' })];
    const result = score(orders, [...exact.map(order => bill(order)), bill(short, 11, 3)]);
    expect(supplierPerformanceRules.weights).toEqual({ delivery: 35, quantity: 30, price: 25, completion: 10 });
    for (const key of ['delivery', 'quantity', 'price'] as const) {
      expect(result.metrics[key]).toMatchObject({ samples: 3, eligible: 3 });
      expect(result.metrics[key].value).toBeCloseTo(200 / 3);
    }
    expect(result.metrics.completion.value).toBe(75);
    expect(result.score).toBeCloseTo(67.5);
    expect(result.needsAttention).toBe(true);
  });

  it('leaves rates unavailable for missing and contradictory bills or noncomparable quantities', () => {
    const orders = [po('missing'), po('wrong-supplier'), po('unexpected-qty'), po('wrong-unit')];
    const wrong = { ...bill(orders[1]), supplierId: other.id };
    const wrongUnit = bill(orders[3]);
    wrongUnit.lines![0].uqc = 'KGS';
    const unrelated = { ...bill(orders[0]), orderId: 'unlinked' };
    const row = score(orders, [wrong, bill(orders[2], 10, 2), unrelated, wrongUnit]);
    expect(row.metrics.price).toMatchObject({ value: null, samples: 0, eligible: 4 });
    expect(row.score).toBeNull();
  });

  it('uses decimal-safe half-up rounding for unit-price differences, independent of taxes', () => {
    const order = po('rounding', { items: [{ itemId: item.id, quantity: 4, receivedQuantity: 4, rate: 1.004 }] });
    const cheap = bill(order, 1.005);
    const dear = bill(order, 1.009);
    dear.cgst = 500;
    expect(score([order], [cheap]).orders[0].price).toBe(1);
    expect(score([order], [dear]).orders[0].price).toBe(0);
    expect(score([order], [dear]).orders[0].comparison?.lines[0].billPrices[0].difference).toBe(1n);
  });

  it('keeps components separate and withholds overall score with sparse coverage', () => {
    const orders = Array.from({ length: 7 }, (_, index) => po('o-' + index));
    const row = score(orders, orders.slice(0, 3).map(order => bill(order)));
    expect(row.metrics.price).toMatchObject({ value: 100, samples: 3, eligible: 7 });
    expect(row.score).toBeNull();
    expect(row.needsAttention).toBe(false);
    expect(score(orders, orders.slice(0, 4).map(order => bill(order))).score).toBe(100);
  });

  it('builds monthly cohorts only with qualifying scores and leaves a missing month unscored', () => {
    const october = [po('oct-a'), po('oct-b'), po('oct-c')];
    const september = po('sep', { date: '2026-09-02', expectedDate: '2026-09-07', receivedDate: '2026-09-06' });
    const src = source([...october, september], [...october, september].map(order => bill(order)));
    const result = buildSupplierPerformance({ ...src, period: { start: '2026-09-01', end: period.end } });
    expect(result.rows[0].trend).toEqual([{ month: '2026-09', score: null }, { month: '2026-10', score: 100 }]);
  });

  it.each([
    { label: 'matching explicit units', purchaseUnit: 'PCS', invoiceUnit: 'PCS', issue: undefined },
    { label: 'normalized whitespace and case', purchaseUnit: ' pCs ', invoiceUnit: 'pcs', issue: undefined },
    { label: 'missing purchase unit', purchaseUnit: undefined, invoiceUnit: 'PCS', issue: 'missing' },
    { label: 'missing invoice unit', purchaseUnit: 'PCS', invoiceUnit: undefined, issue: 'missing' },
    { label: 'both units missing', purchaseUnit: undefined, invoiceUnit: undefined, issue: 'missing' },
    { label: 'incompatible explicit units', purchaseUnit: 'PCS', invoiceUnit: 'BOX', issue: 'incompatible' },
    { label: 'generic codes on both sides', purchaseUnit: 'OTH', invoiceUnit: 'OTH', issue: 'missing' },
    { label: 'unknown codes on both sides', purchaseUnit: 'XYZ', invoiceUnit: 'XYZ', issue: 'missing' },
    { label: 'invalid invoice unit type', purchaseUnit: 'PCS', invoiceUnit: 17, issue: 'missing' },
    { label: 'blank invoice unit', purchaseUnit: 'PCS', invoiceUnit: '  ', issue: 'missing' }
  ])('applies explicit unit evidence for $label', ({ purchaseUnit, invoiceUnit, issue }) => {
    const orders = [po('a'), po('b'), po('c')];
    const invoices = orders.map(order => bill(order));
    for (const invoice of invoices) invoice.lines![0].uqc = invoiceUnit as string | undefined;
    const row = buildSupplierPerformance({
      ...source(orders, invoices), inventory: [{ ...item, uqc: purchaseUnit }]
    }).rows[0];
    expect(row.metrics.price).toEqual({ value: issue ? null : 100, samples: issue ? 0 : 3, eligible: 3 });
    expect(row.orders.every(record => record.priceUnitIssue === issue)).toBe(true);
    expect(row.metrics.delivery.value).toBe(100);
    expect(row.metrics.quantity.value).toBe(100);
    expect(row.metrics.completion.value).toBe(100);
    expect(row.score).toBe(issue ? null : 100);
    expect(row.needsAttention).toBe(false);
  });

  it('excludes an order when any invoice in a split bill lacks unit evidence', () => {
    const order = po('split');
    const first = { ...bill(order, 10, 2), id: 'a' };
    const second = { ...bill(order, 10, 2), id: 'b' };
    const valid = score([order], [first, second]);
    expect(valid.orders[0].price).toBe(1);
    second.lines![0].uqc = undefined;
    const invalid = score([order], [first, second]);
    expect(invalid.metrics.price).toEqual({ value: null, samples: 0, eligible: 1 });
    expect(invalid.orders[0].priceUnitIssue).toBe('missing');
  });

  it('keeps invalid comparisons in the denominator for minimum evidence and coverage', () => {
    const orders = Array.from({ length: 7 }, (_, index) => po('coverage-' + index));
    const invoices = orders.map(order => bill(order));
    for (const invoice of invoices) invoice.lines![0].uqc = undefined;
    const check = (valid: number, value: number | null, overall: number | null) => {
      for (const invoice of invoices.slice(0, valid)) invoice.lines![0].uqc = 'PCS';
      const row = score(orders, invoices);
      expect(row.metrics.price).toEqual({ samples: valid, eligible: 7, value });
      expect(row.score).toBe(overall);
    };
    check(2, null, null);
    check(3, 100, null);
    check(4, 100, 100);
  });

  it.each([
    { label: 'missing month', months: ['2026-08', '2026-10'], expected: [
      { month: '2026-08', score: 100 }, { month: '2026-09', score: null }, { month: '2026-10', score: 100 }
    ] },
    { label: 'consecutive scored months', months: ['2026-09', '2026-10'], expected: [
      { month: '2026-09', score: 100 }, { month: '2026-10', score: 100 }
    ] },
    { label: 'year boundary', months: ['2025-11', '2026-02'], expected: [
      { month: '2025-11', score: 100 }, { month: '2025-12', score: null }, { month: '2026-01', score: null },
      { month: '2026-02', score: 100 }
    ] }
  ])('preserves calendar continuity for $label', ({ months, expected }) => {
    const orders = months.flatMap(month => [1, 2, 3].map(i => po(month + '-' + i, {
      date: month + '-02', expectedDate: month + '-07', receivedDate: month + '-06'
    })));
    const invoices = orders.map(order => ({ ...bill(order), date: order.receivedDate! }));
    const result = buildSupplierPerformance({
      ...source(orders, invoices), period: { start: '2025-01-01', end: period.end }
    });
    expect(result.rows[0].trend).toEqual(expected);
  });

  it('does not connect scored cohorts through a month with purchases but too little evidence', () => {
    const months = ['2026-08', '2026-09', '2026-10'];
    const orders = months.flatMap(month => (month === months[1] ? [1] : [1, 2, 3]).map(i => po(month + '-' + i, {
      date: month + '-02', expectedDate: month + '-07', receivedDate: month + '-06'
    })));
    const invoices = orders.map(order => ({ ...bill(order), date: order.receivedDate! }));
    const result = buildSupplierPerformance({
      ...source(orders, invoices), period: { start: '2026-08-01', end: period.end }
    });
    expect(result.rows[0].trend).toEqual([
      { month: '2026-08', score: 100 }, { month: '2026-09', score: null }, { month: '2026-10', score: 100 }
    ]);
  });

  it('uses existing permissions and does not mutate the source records', () => {
    expect(canViewSupplierPerformance({ role: 'admin' })).toBe(true);
    expect(canViewSupplierPerformance({ role: 'viewer', permissions: { viewReports: false } })).toBe(false);
    expect(canViewSupplierPerformance(null)).toBe(false);
    const order = po('unchanged');
    const input = source([order], [bill(order)], [receipt(order, 'event', '2026-10-06', 4, 'received')]);
    const before = JSON.stringify(input);
    buildSupplierPerformance(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});
