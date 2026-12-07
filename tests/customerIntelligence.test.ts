import { describe, expect, it } from 'vitest';
import { buildCustomerIntelligence } from '../src/rules/customerIntelligence';
import { canViewCustomerIntelligence } from '../src/rules/customerIntelligenceAccess';
import type { Customer, Invoice, Payment, SalesOrder } from '../src/types';

const now = new Date('2026-06-30T10:00:00+05:30');
const window = { start: '2026-04-01', end: '2026-06-30' };

function customer(id: string): Customer {
  return { id, name: 'Customer ' + id, contact: '', email: '' };
}
function order(id: string, customerId: string, date: string, amount = 1_000, patch: Partial<SalesOrder> = {}): SalesOrder {
  return { id, customerId, customerName: customerId, date, deliveredAt: date, status: 'delivered',
    items: [{ itemId: 'item', quantity: 1, rate: amount }], totalAmount: amount, ...patch };
}
function invoice(id: string, orderId: string, date: string, dueDate: string, patch: Partial<Invoice> = {}): Invoice {
  return { id, orderId, orderType: 'sales', date, dueDate, totalAmount: 1_000, paidAmount: 0, status: 'unpaid', ...patch };
}
function payment(id: string, invoiceId: string, date: string, amount: number): Payment {
  return { id, invoiceId, date, amount, method: 'bank_transfer' };
}

const analyze = (patch: Partial<Parameters<typeof buildCustomerIntelligence>[0]> = {}) =>
  buildCustomerIntelligence({ customers: [customer('a')], salesOrders: [], invoices: [], payments: [], now, period: window, ...patch });

describe('completed purchases and RFM', () => {
  it('builds all six segments, overview metrics, and frequency from delivered orders only', () => {
    const customerIds = ['champ', 'loyal', 'new', 'potential', 'risk', 'inactive', 'empty'];
    const salesOrders = [
      ...['02', '09', '16', '29'].map(day => order('champ-' + day, 'champ', '2026-06-' + day, 17_000)),
      order('loyal-first', 'loyal', '2026-02-01', 1_000),
      order('loyal-1', 'loyal', '2026-05-01', 4_000), order('loyal-2', 'loyal', '2026-06-01', 6_000),
      order('new-order', 'new', '2026-06-27', 200),
      order('potential-first', 'potential', '2026-03-01'),
      order('potential-1', 'potential', '2026-06-15'),
      order('risk-1', 'risk', '2026-02-01'),
      order('inactive-1', 'inactive', '2025-11-01'),
      order('ignored', 'empty', '2026-06-05', 90_000, { status: 'shipped' })
    ];
    const result = analyze({ customers: customerIds.map(customer), salesOrders });
    expect(result).toMatchObject({
      totalCustomers: 7, activeCustomers: 4, newCustomers: 2, repeatCustomers: 2, recordedSales: 79_200,
      customersWithOverdue: 0, purchasesPerActiveCustomer: 2, averageOrderValue: 9_900
    });
    expect(result.profiles.map(row => row.segment)).toEqual([
      'Champions', 'Loyal', 'New', 'Potential loyal', 'At risk', 'Inactive', 'Inactive'
    ]);
    const champion = result.profiles[0];
    expect(champion.rfm).toEqual({ recency: 3, frequency: 3, monetary: 3 });
    expect(champion.recencyDays).toBe(1);
    expect(champion.purchasesPerMonth).toBeCloseTo(120 / 91);
    expect(result.profiles.at(-1)?.averageOrderValue).toBeNull();
  });

  it('uses completion dates, filters inclusive boundaries, and excludes invalid or ambiguous records', () => {
    const result = analyze({
      period: { start: '2026-05-01', end: '2026-05-31' },
      salesOrders: [
        order('outside', 'a', '2026-04-28', 500),
        order('arrived', 'a', '2026-04-29', 1200, { deliveredAt: '2026-05-01' }),
        order('legacy', 'a', '2026-05-31', 700, { deliveredAt: undefined }),
        order('missing-value', 'a', '2026-05-20', NaN),
        order('after-range', 'a', '2026-06-01', 10_000),
        order('future', 'a', '2026-07-01', 50_000),
        order('date-error', 'a', '2026-02-30', 50_000),
        order('duplicate', 'a', '2026-05-25'),
        order('duplicate', 'a', '2026-05-27')
      ]
    });
    expect(result).toMatchObject({ recordedSales: 1900, averageOrderValue: 950, excludedPurchases: 4, missingPurchaseAmounts: 1 });
    expect(result.profiles[0]).toMatchObject({
      purchaseCount: 3, firstPurchase: '2026-04-28', lastPurchase: '2026-05-31', recencyDays: 0
    });
    expect(analyze({ period: { start: '2026-04-31', end: '2026-05-01' } }).periodValid).toBe(false);
    expect(analyze({ period: { start: '2026-06-01', end: '2026-07-01' } }).periodValid).toBe(false);
  });
});

describe('receivable evidence and risk', () => {
  const salesOrders = [
    order('so-a', 'a', '2026-04-01'),
    order('so-b', 'a', '2026-04-03'),
    order('so-c', 'a', '2026-05-01')
  ];
  const invoices = [
    invoice('late', 'so-a', '2026-04-01', '2026-04-20'),
    invoice('partial', 'so-b', '2026-04-03', '2026-04-20'),
    invoice('ontime', 'so-c', '2026-05-01', '2026-05-30')
  ];
  const payments = [
    payment('p1', 'late', '2026-04-19', 250), payment('p2', 'late', '2026-05-20', 750),
    payment('p3', 'partial', '2026-04-22', 300), payment('p4', 'ontime', '2026-05-20', 1_000)
  ];

  it('uses final settlement day, current partial and overdue balances, and independent late orders', () => {
    const result = analyze({
      salesOrders, invoices, payments,
      period: { start: '2026-04-01', end: '2026-04-30' }
    });
    const profile = result.profiles[0];
    expect(profile.invoices.find(row => row.invoice.id === 'late')).toMatchObject({ settledDay: '2026-05-20', balance: 0 });
    expect(profile.invoices.find(row => row.invoice.id === 'partial')).toMatchObject({
      settledDay: null, partial: true, balance: 700, overdueDays: 71
    });
    expect(result.customersWithOverdue).toBe(1);
    expect(profile).toMatchObject({ overdueCount: 1, overdueAmount: 700, outstanding: 700 });
    expect(profile.risk).toMatchObject({ level: 'High', evidence: 3, lateCount: 2, meanDelay: 50.5, score: 68 });
  });

  it('does not assign High from multiple invoices tied to one underlying order', () => {
    const result = analyze({ salesOrders, invoices: invoices.map(rule => ({ ...rule, orderId: 'so-a' })), payments });
    expect(result.profiles[0].risk.level).toBe('Medium');
    expect(result.profiles[0].risk.lateCount).toBe(2);
  });

  it('shows unknown evidence for snapshot-only settlement, malformed dues and incomplete payment rows', () => {
    const result = analyze({
      salesOrders,
      invoices: [
        { ...invoices[0], paidAmount: 1000, status: 'paid' },
        { ...invoices[1], dueDate: '' },
        { ...invoices[2], paidAmount: 400 },
        { ...invoices[0], id: 'void', status: 'void' },
        { ...invoices[0], id: 'no-link', orderId: 'missing' }
      ],
      payments: [payment('duplicate', 'ontime', '2026-05-20', 100), payment('duplicate', 'ontime', '2026-05-21', 100)]
    });
    const profile = result.profiles[0];
    expect(profile.risk.level).toBe('Insufficient history');
    expect(profile.credit).toBeNull();
    expect(profile.lifetime).toBeNull();
    expect(profile.invoices.find(row => row.invoice.id === 'late')).toMatchObject({
      balance: 0, settledDay: null, paidFromSnapshot: true, timingReliable: false
    });
    expect(profile.invoices.find(row => row.invoice.id === 'partial')).toMatchObject({ balance: 1000, dueDay: null });
    expect(profile.invoices.find(row => row.invoice.id === 'ontime')?.balance).toBeNull();
    expect(result.customersWithOverdue).toBe(0);
    expect(result.unlinkedInvoices).toBe(1);
  });

  it('marks a customer with no payment rows as insufficient when there is only one overdue outcome', () => {
    const [profile] = analyze({ salesOrders, invoices: [invoices[0]] }).profiles;
    expect(profile).toMatchObject({ outstanding: 1000, overdueCount: 1, datedCollections: 0, lifetime: null, credit: null });
    expect(profile.risk).toMatchObject({ level: 'Insufficient history', evidence: 1, score: null });
  });
});

describe('advice, privacy and performance', () => {
  it('estimates monthly credit and 12-month collections only from dated recorded evidence, without mutating input', () => {
    const salesOrders = [
      order('one', 'a', '2026-04-01', 8_000), order('two', 'a', '2026-05-01', 10_000),
      order('three', 'a', '2026-06-01', 12_000), order('pending', 'a', '2026-06-11', 100, { status: 'pending' })
    ];
    const invoices = [
      invoice('i1', 'one', '2026-04-01', '2026-04-20', { totalAmount: 8_000 }),
      invoice('i2', 'two', '2026-05-01', '2026-05-20', { totalAmount: 10_000 }),
      invoice('i3', 'three', '2026-06-01', '2026-06-20', { totalAmount: 12_000 }),
      invoice('i4', 'pending', '2026-06-11', '2026-07-05', { totalAmount: 100 })
    ];
    const payments = [
      payment('pay1', 'i1', '2026-04-04', 8_000), payment('pay2', 'i2', '2026-05-04', 10_500),
      payment('pay3', 'i3', '2026-06-25', 11_900), payment('pay4', 'i4', '2026-06-12', 100)
    ];
    const input = { salesOrders, invoices, payments };
    const before = JSON.stringify(input);
    const [profile] = analyze(input).profiles;
    expect(profile.credit).toMatchObject({ limit: 9_790, onTimeRate: 1, settledCount: 3 });
    expect(profile.datedCollections).toBe(29_900);
    expect(profile.lifetime?.projected).toBeCloseTo(29_900 / 91 * 30 * 12, 2);
    expect(profile.outstanding).toBe(100);
    expect(profile.sales).toBe(30_000);
    expect(JSON.stringify(input)).toBe(before);
  });

  it('links and aggregates thousands of orders without losing customers', () => {
    const customers = Array.from({ length: 250 }, (_, index) => customer(String(index)));
    const salesOrders = Array.from({ length: 2_500 }, (_, index) =>
      order(String(index), String(index % 250), '2026-06-15', 20));
    const result = analyze({ customers, salesOrders });
    expect(result).toMatchObject({ totalCustomers: 250, repeatCustomers: 250, recordedSales: 50_000,
      purchasesPerActiveCustomer: 10, averageOrderValue: 20 });
  });

  it('requires both report and financial visibility capabilities', () => {
    expect(canViewCustomerIntelligence({ role: 'admin' })).toBe(true);
    expect(canViewCustomerIntelligence({ role: 'viewer', permissions: { viewReports: false } })).toBe(false);
    expect(canViewCustomerIntelligence({ role: 'viewer', permissions: { viewFinancials: false } })).toBe(false);
    expect(canViewCustomerIntelligence(undefined)).toBe(false);
  });
});
