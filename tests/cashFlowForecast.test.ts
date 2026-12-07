import { describe, expect, it } from 'vitest';
import type { Invoice, Payment } from '../src/types';
import { buildCashFlowForecast, type CashFlowForecastInput } from '../src/rules/cashFlowForecast';

const now = new Date('2026-12-07T10:00:00+05:30');

function invoice(id: string, fields: Partial<Invoice> = {}): Invoice {
  return {
    id, orderId: 'order-' + id, orderType: 'sales', date: '2026-11-01', dueDate: '2026-12-07',
    totalAmount: 1000, paidAmount: 0, status: 'unpaid', ...fields
  };
}

function payment(id: string, invoiceId: string, fields: Partial<Payment> = {}): Payment {
  return { id, invoiceId, date: '2026-12-07', method: 'cash', amount: 200, ...fields };
}

function forecast(input: Partial<CashFlowForecastInput> = {}) {
  return buildCashFlowForecast({
    invoices: [], payments: [], now, horizon: 30, grouping: 'weekly', scenario: 'baseline', ...input
  });
}

describe('cash flow forecast', () => {
  it('includes today and the last day, and excludes the day after each horizon', () => {
    const invoices = [
      invoice('today', { totalAmount: 10 }),
      invoice('day-30', { totalAmount: 30, dueDate: '2027-01-05' }),
      invoice('day-31', { totalAmount: 31, dueDate: '2027-01-06' }),
      invoice('day-60', { totalAmount: 60, dueDate: '2027-02-04' }),
      invoice('day-61', { totalAmount: 61, dueDate: '2027-02-05' }),
      invoice('day-90', { totalAmount: 90, dueDate: '2027-03-06' }),
      invoice('day-91', { totalAmount: 91, dueDate: '2027-03-07' })
    ];

    for (const [horizon, end, total] of [[30, '2027-01-05', 40], [60, '2027-02-04', 131], [90, '2027-03-06', 282]] as const) {
      const result = forecast({ invoices, horizon });
      expect(result.horizonEnd).toBe(end);
      expect(result.scheduledReceipts).toBe(total);
      expect(result.buckets[0].start).toBe('2026-12-07');
      expect(result.buckets.at(-1)?.end).toBe(end);
    }
  });

  it('clips periods, groups by calendar month, and uses the business calendar near midnight', () => {
    const midnight = new Date('2026-12-06T19:00:00Z');
    const invoices = [
      invoice('year-end', { totalAmount: 200, dueDate: '2026-12-31' }),
      invoice('new-year', { totalAmount: 500, dueDate: '2027-01-01' })
    ];
    const monthly = forecast({ invoices, now: midnight, grouping: 'monthly' });
    const weekly = forecast({ invoices, now: midnight });
    expect(monthly.asOf).toBe('2026-12-07');
    expect(monthly.buckets.map(b => [b.start, b.end, b.scheduled])).toEqual([
      ['2026-12-07', '2026-12-31', 200], ['2027-01-01', '2027-01-05', 500]
    ]);
    expect(weekly.buckets.map(b => [b.start, b.end])).toEqual([
      ['2026-12-07', '2026-12-13'], ['2026-12-14', '2026-12-20'], ['2026-12-21', '2026-12-27'],
      ['2026-12-28', '2027-01-03'], ['2027-01-04', '2027-01-05']
    ]);
    expect(monthly.projectedReceipts).toBe(weekly.projectedReceipts);
  });

  it('distinguishes due-date totals, scenario amounts and timing, and undated balances', () => {
    const invoices = [
      invoice('dated'),
      invoice('late', { dueDate: '2026-12-01', totalAmount: 400 }),
      invoice('undated', { dueDate: '', totalAmount: 125 }),
      invoice('invalid-date', { dueDate: '2026-02-30', totalAmount: 75 })
    ];
    const baseline = forecast({ invoices });
    const conservative = forecast({ invoices, scenario: 'conservative' });
    const optimistic = forecast({ invoices, scenario: 'optimistic' });
    expect(baseline.scheduledReceipts).toBe(1000);
    expect(baseline.projectedReceipts).toBe(900);
    expect(conservative.projectedReceipts).toBe(600);
    expect(optimistic.projectedReceipts).toBe(1200);
    expect(baseline.scenarioReceipts).toEqual({ baseline: 900, conservative: 600, optimistic: 1200 });
    expect(optimistic.scenarioReceipts).toEqual(baseline.scenarioReceipts);
    expect(baseline.overdueOutstanding).toBe(400);
    expect(baseline.undatedOutstanding).toBe(200);
    expect(baseline.buckets[2].estimatedOverdue).toBe(100);
    expect(conservative.buckets[0].estimatedScheduled).toBe(0);
    expect(conservative.buckets[1].estimatedScheduled).toBe(600);
    expect(optimistic.buckets[1].estimatedOverdue).toBe(200);
    expect(baseline.lines.find(line => line.invoiceId === 'invalid-date')?.scenarioDate).toBeNull();
  });

  it('leaves delayed scenarios outside the horizon and rounds estimated paise per invoice', () => {
    const result = forecast({ scenario: 'conservative', invoices: [
      invoice('boundary', { totalAmount: 1000, dueDate: '2027-01-05' }),
      invoice('small', { totalAmount: 0.03 })
    ] });
    expect(result.scheduledReceipts).toBe(1000.03);
    expect(result.projectedReceipts).toBe(0.02);
    expect(result.lines.find(line => line.invoiceId === 'boundary')?.scenarioDate).toBe('2027-01-12');
  });

  it('uses linked payments as of the calculation and reports disagreement with stored amounts', () => {
    const result = forecast({
      invoices: [invoice('paid-in-part', { paidAmount: 700 }), invoice('legacy', { paidAmount: 250 })],
      payments: [payment('p1', 'paid-in-part', { amount: 300 }),
        payment('future', 'paid-in-part', { amount: 500, date: '2026-12-08' })]
    });
    expect(result.scheduledReceipts).toBe(1450);
    expect(result.lines).toEqual([
      expect.objectContaining({ invoiceId: 'paid-in-part', outstanding: 700, balanceSource: 'payments' }),
      expect.objectContaining({ invoiceId: 'legacy', outstanding: 750, balanceSource: 'invoice' })
    ]);
    expect(result.coverage.balanceDisagreements).toBe(1);
    expect(result.coverage.fallbackBalances).toBe(1);
  });

  it('counts no future payment as cash already received and does not double-count invoice paid amounts', () => {
    const result = forecast({
      invoices: [invoice('future-only', { paidAmount: 900 })],
      payments: [payment('future-p', 'future-only', { amount: 900, date: '2026-12-08' })]
    });
    expect(result.scheduledReceipts).toBe(1000);
    expect(result.lines[0].balanceSource).toBe('payments');
  });

  it('omits paid, draft, void and future-issued invoices, even when a paid invoice has a contradictory balance', () => {
    const result = forecast({ invoices: [
      invoice('paid', { status: 'paid', paidAmount: 1000 }),
      invoice('contradictory', { status: 'paid', paidAmount: 1000 }),
      invoice('draft', { status: 'draft' }),
      invoice('void', { status: 'void' }),
      invoice('future', { date: '2026-12-08', dueDate: '2026-12-11' }),
      invoice('open', { totalAmount: 75 })
    ], payments: [payment('underpaid', 'contradictory')] });
    expect(result.scheduledReceipts).toBe(75);
    expect(result.lines.map(line => line.invoiceId)).toEqual(['open']);
    expect(result.coverage.paidStatusConflicts).toBe(1);
    expect(result.coverage.balanceDisagreements).toBe(1);
  });

  it('counts identical duplicate invoices and payments once and excludes financially conflicting IDs', () => {
    const first = invoice('included');
    const linked = payment('once', first.id);
    const ambiguous = payment('conflicting', 'left');
    const result = forecast({
      invoices: [first, { ...first }, invoice('collision'), invoice('collision', { totalAmount: 1100 }),
        invoice('left'), invoice('right')],
      payments: [linked, { ...linked }, ambiguous, { ...ambiguous, invoiceId: 'right' }]
    });
    expect(result.scheduledReceipts).toBe(800);
    expect(result.coverage).toMatchObject({
      duplicateInvoices: 1, duplicatePayments: 1, conflictingInvoiceIds: 1, conflictingPaymentIds: 1,
      invoicesWithUncertainPayments: 2
    });
  });

  it('keeps uncertain or malformed records outside the totals and distinguishes missing data from zero', () => {
    const missing = forecast({ invoices: undefined, payments: undefined });
    expect(missing).toMatchObject({ scheduledReceipts: null, projectedReceipts: null, outflows: null });
    expect(missing.coverage).toMatchObject({ invoicesAvailable: false, paymentsAvailable: false });
    expect(forecast()).toMatchObject({ scheduledReceipts: 0, projectedReceipts: 0, outflows: null });
    const result = forecast({
      invoices: [invoice('invalid', { totalAmount: Infinity }), invoice('unknown-payment')],
      payments: [payment('invalid-amount', 'unknown-payment', { amount: -50 })]
    });
    expect(result.scheduledReceipts).toBeNull();
    expect(result.coverage).toMatchObject({ invalidInvoices: 1, invalidPayments: 1, invoicesWithUncertainPayments: 1 });
  });

  it('uses recorded supplier invoices for outflows and preserves unavailable operating and bank balances', () => {
    const result = forecast({
      invoices: [
        invoice('sale'),
        invoice('purchase-partial', { orderType: 'purchase', totalAmount: 900, dueDate: '2026-12-08', status: 'partial' }),
        invoice('purchase-overdue', { orderType: 'purchase', totalAmount: 100, dueDate: '2026-12-03' }),
        invoice('purchase-paid', { orderType: 'purchase', totalAmount: 90, paidAmount: 90, status: 'paid' }),
        invoice('purchase-undated', { orderType: 'purchase', totalAmount: 120, dueDate: '' })
      ],
      payments: [payment('supplier-paid', 'purchase-partial', { amount: 300 })]
    });
    expect(result.outflows).toBe(700);
    expect(result.netMovement).toBe(100);
    expect(result.overduePayableOutstanding).toBe(100);
    expect(result.undatedPayableOutstanding).toBe(120);
    expect(result.openingCash).toBeNull();
    expect(result.closingCash).toBeNull();
    expect(result.buckets[0].scheduledOutflows).toBe(700);
    expect(result.payables).toEqual([
      expect.objectContaining({ invoiceId: 'purchase-partial', balanceSource: 'payments', scheduledWithinHorizon: 600 }),
      expect.objectContaining({ invoiceId: 'purchase-overdue', scheduledDate: '2026-12-07', scheduledWithinHorizon: 100 }),
      expect.objectContaining({ invoiceId: 'purchase-undated', scheduledDate: null, scheduledWithinHorizon: 0 })
    ]);
  });

  it('shows unavailable outflows for undated-only data and zero future outflow for settled records', () => {
    expect(forecast({ invoices: [invoice('undated', { orderType: 'purchase', dueDate: '' })] }).outflows).toBeNull();
    expect(forecast({ invoices: [invoice('settled', { orderType: 'purchase', status: 'paid', paidAmount: 1000 })] }).outflows).toBe(0);
  });

  it('leaves the source arrays and records unchanged', () => {
    const invoices = Object.freeze([Object.freeze(invoice('a'))]);
    const payments = Object.freeze([Object.freeze(payment('b', 'a'))]);
    const initial = JSON.stringify({ invoices, payments });
    expect(forecast({ invoices, payments }).projectedReceipts).toBe(640);
    expect(JSON.stringify({ invoices, payments })).toBe(initial);
  });
});
