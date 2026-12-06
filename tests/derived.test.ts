import { describe, it, expect, afterEach, vi } from 'vitest';
import { Clock } from '../src/rules/clock';
import {
  invoiceView,
  summarizeCustomerAging,
  deliveryFollowUp,
  applyAutoDeliveryRule,
  transferTransitStatus,
  ewayBillCountdown,
  deadStockAging,
  purchaseOrderLateness
} from '../src/rules/derived';
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  generateNotifications,
  isAllowedNotificationCategory
} from '../src/utils/notificationCenter';
import { subscribeLiveClock } from '../src/hooks/useNow';
import { Invoice, Payment, SalesOrder, StockTransfer, EwayBill, PurchaseOrder } from '../src/types';

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'INV-TEST-1',
    orderId: 'SO-1',
    orderType: 'sales',
    date: '2026-11-20',
    dueDate: '2026-11-27',
    totalAmount: 19425,
    paidAmount: 5000,
    status: 'partial',
    ...overrides
  };
}

afterEach(() => {
  Clock.resetClock();
  Clock.resetTimezone();
  vi.useRealTimers();
});

describe('Derived invoiceView (Single Source of Truth)', () => {
  it('marks a partly paid invoice due yesterday as overdue while preserving partiallyPaid', () => {
    const inv = makeInvoice({ dueDate: '2026-11-30', totalAmount: 19425, paidAmount: 5000, status: 'partial' });
    const now = new Date('2026-12-01T06:00:00Z'); // 2026-12-01 in Asia/Kolkata

    const view = invoiceView(inv, [], now);
    expect(view.status).toBe('overdue');
    expect(view.partiallyPaid).toBe(true);
    expect(view.paidAmount).toBe(5000);
    expect(view.balance).toBe(14425);
    expect(view.daysOverdue).toBe(1);
  });

  it('keeps the same partly paid invoice as partial when clock is 1 day earlier (due today)', () => {
    const inv = makeInvoice({ dueDate: '2026-11-30', totalAmount: 19425, paidAmount: 5000, status: 'partial' });
    const now = new Date('2026-11-30T06:00:00Z'); // 2026-11-30 in Asia/Kolkata

    const view = invoiceView(inv, [], now);
    expect(view.status).toBe('partial');
    expect(view.partiallyPaid).toBe(true);
    expect(view.balance).toBe(14425);
    expect(view.daysOverdue).toBe(0);
  });

  it('never marks a fully paid invoice overdue even when due date is in the past', () => {
    const inv = makeInvoice({ dueDate: '2026-11-10', totalAmount: 10000, paidAmount: 10000, status: 'unpaid' });
    const now = new Date('2026-12-01T06:00:00Z');

    const view = invoiceView(inv, [], now);
    expect(view.status).toBe('paid');
    expect(view.partiallyPaid).toBe(false);
    expect(view.balance).toBe(0);
    expect(view.daysOverdue).toBe(0);
  });

  it('keeps draft and void statuses unchanged regardless of due date', () => {
    const now = new Date('2026-12-01T06:00:00Z');
    const draftInv = makeInvoice({ id: 'INV-DRAFT', dueDate: '2026-10-01', totalAmount: 5000, paidAmount: 0, status: 'draft' });
    const voidInv = makeInvoice({ id: 'INV-VOID', dueDate: '2026-10-01', totalAmount: 5000, paidAmount: 0, status: 'void' });

    const draftView = invoiceView(draftInv, [], now);
    expect(draftView.status).toBe('draft');
    expect(draftView.daysOverdue).toBe(0);

    const voidView = invoiceView(voidInv, [], now);
    expect(voidView.status).toBe('void');
    expect(voidView.daysOverdue).toBe(0);
  });

  it('reconciles payments list with invoice paidAmount', () => {
    const inv = makeInvoice({ id: 'INV-PAY-1', dueDate: '2026-11-27', totalAmount: 19425, paidAmount: 0, status: 'unpaid' });
    const payments: Payment[] = [
      { id: 'PAY-1', invoiceId: 'INV-PAY-1', date: '2026-11-22', amount: 5000, method: 'bank_transfer' }
    ];
    const now = new Date('2026-12-01T06:00:00Z');

    const view = invoiceView(inv, payments, now);
    expect(view.status).toBe('overdue');
    expect(view.partiallyPaid).toBe(true);
    expect(view.paidAmount).toBe(5000);
    expect(view.balance).toBe(14425);
    expect(view.daysOverdue).toBe(4);
  });

  it('agrees across invoiceView badge, Billing tile totals, and generateNotifications for INV-002', () => {
    const inv002 = makeInvoice({
      id: 'INV-002',
      dueDate: '2026-11-27',
      totalAmount: 19425,
      paidAmount: 5000,
      status: 'partial' // stale stored status
    });
    const now = new Date('2026-12-01T06:00:00Z');
    const view = invoiceView(inv002, [], now);

    // Billing tile derivation
    const overdueList = [inv002]
      .map(inv => ({ inv, view: invoiceView(inv, [], now) }))
      .filter(({ view: v }) => v.status === 'overdue');
    const overdueCount = overdueList.length;
    const overdueAmount = overdueList.reduce((sum, { view: v }) => sum + v.balance, 0);

    // Notification center derivation
    const { notifications } = generateNotifications({
      inventory: [],
      batches: [],
      invoices: [inv002],
      payments: [],
      purchaseOrders: [],
      transfers: [],
      salesOrders: [],
      warehouses: [],
      role: 'admin',
      settings: DEFAULT_NOTIFICATION_SETTINGS,
      referenceDate: now
    });
    const overdueNotif = notifications.find(n => n.type === 'overdue_invoice' && n.entityId === 'INV-002');

    expect(view.status).toBe('overdue');
    expect(view.daysOverdue).toBe(4);
    expect(overdueCount).toBe(1);
    expect(overdueAmount).toBe(14425);
    expect(overdueNotif).toBeDefined();
    expect(overdueNotif?.description).toContain('4 days past due date');
    expect(overdueNotif?.description).toContain('14,425');
    expect(overdueNotif?.description).toContain('Partial: ₹5,000 paid');
  });
});

describe('Customer Receivables Aging', () => {
  it('places unpaid balances into Current, 1-30, 31-60, 61-90, and 90+ buckets', () => {
    const now = new Date('2026-12-01T06:00:00Z');
    const invoices: Invoice[] = [
      makeInvoice({ id: 'INV-CUR', dueDate: '2026-12-10', totalAmount: 1000, paidAmount: 0, status: 'unpaid' }),
      makeInvoice({ id: 'INV-15', dueDate: '2026-11-16', totalAmount: 2000, paidAmount: 500, status: 'partial' }),
      makeInvoice({ id: 'INV-45', dueDate: '2026-10-17', totalAmount: 3000, paidAmount: 0, status: 'unpaid' }),
      makeInvoice({ id: 'INV-75', dueDate: '2026-09-17', totalAmount: 4000, paidAmount: 0, status: 'unpaid' }),
      makeInvoice({ id: 'INV-120', dueDate: '2026-08-03', totalAmount: 5000, paidAmount: 0, status: 'unpaid' }),
      makeInvoice({ id: 'INV-PAID', dueDate: '2026-07-01', totalAmount: 9000, paidAmount: 9000, status: 'paid' }),
      makeInvoice({ id: 'INV-VOID', dueDate: '2026-07-01', totalAmount: 8000, paidAmount: 0, status: 'void' })
    ];

    const summary = summarizeCustomerAging(invoices, [], now);
    expect(summary.buckets.Current.amount).toBe(1000);
    expect(summary.buckets['1-30'].amount).toBe(1500);
    expect(summary.buckets['31-60'].amount).toBe(3000);
    expect(summary.buckets['61-90'].amount).toBe(4000);
    expect(summary.buckets['90+'].amount).toBe(5000);
    expect(summary.totalOutstanding).toBe(14500);
    expect(summary.overdueCount).toBe(4);
    expect(summary.overdueAmount).toBe(13500);
  });
});

describe('Sales Order Delivery Follow-Up & Auto-Delivery Rule', () => {
  const shippedOrder: SalesOrder = {
    id: 'SO-200',
    customerId: 'CUST-1',
    customerName: 'Meera Garments',
    date: '2026-11-20',
    shippedAt: '2026-11-20',
    status: 'shipped',
    items: [{ itemId: '1', quantity: 10, rate: 500 }],
    totalAmount: 5000
  };

  it('flags follow-up only after threshold days under two clocks and notifies Admin, Inventory Manager, Billing Clerk', () => {
    const withinThreshold = new Date('2026-11-27T06:00:00Z'); // 7 days -> not exceeded (> 7)
    const pastThreshold = new Date('2026-11-28T06:00:00Z');   // 8 days -> exceeded

    const early = deliveryFollowUp(shippedOrder, withinThreshold, 7);
    expect(early.daysSinceShipped).toBe(7);
    expect(early.needsFollowUp).toBe(false);

    const late = deliveryFollowUp(shippedOrder, pastThreshold, 7);
    expect(late.daysSinceShipped).toBe(8);
    expect(late.needsFollowUp).toBe(true);
    expect(late.chipLabel).toBe('Shipped 8 days ago - delivery not confirmed');

    const rolesToCheck = [
      { role: 'admin', expected: true },
      { role: 'inventory_manager', expected: true },
      { role: 'billing_clerk', expected: true },
      { role: 'viewer', expected: false },
      { role: 'production_supervisor', expected: false }
    ] as const;

    for (const { role, expected } of rolesToCheck) {
      expect(isAllowedNotificationCategory(role, 'fulfillment')).toBe(expected);
      const { notifications } = generateNotifications({
        inventory: [],
        batches: [],
        invoices: [],
        payments: [],
        purchaseOrders: [],
        transfers: [],
        salesOrders: [shippedOrder],
        warehouses: [],
        role,
        settings: DEFAULT_NOTIFICATION_SETTINGS,
        referenceDate: pastThreshold
      });
      const deliveryAlert = notifications.find(n => n.type === 'unconfirmed_delivery');
      expect(Boolean(deliveryAlert)).toBe(expected);
      if (expected) {
        expect(deliveryAlert?.description).toContain('shipped 8 days ago');
      }
    }
  });

  it('keeps auto-deliver OFF by default and never auto-changes shipped orders unless enabled', () => {
    expect(DEFAULT_NOTIFICATION_SETTINGS.autoDeliverEnabled).toBe(false);

    const now = new Date('2026-12-05T06:00:00Z'); // 15 days after ship
    const offResult = applyAutoDeliveryRule([shippedOrder], now, false, 7);
    expect(offResult.deliveredOrderIds).toHaveLength(0);
    expect(offResult.updatedOrders[0].status).toBe('shipped');
    expect(offResult.auditEvents).toHaveLength(0);

    const onResult = applyAutoDeliveryRule([shippedOrder], now, true, 7);
    expect(onResult.deliveredOrderIds).toEqual(['SO-200']);
    expect(onResult.updatedOrders[0].status).toBe('delivered');
    expect(onResult.updatedOrders[0].deliveredAt).toBe('2026-12-05');
    expect(onResult.auditEvents).toHaveLength(1);
    expect(onResult.auditEvents[0].operatorName).toBe('System');
    expect(onResult.auditEvents[0].details).toContain('Auto-delivered by rule');
  });
});

describe('Other Derived Time-Dependent Helpers', () => {
  it('computes transferTransitStatus, ewayBillCountdown, deadStockAging, and purchaseOrderLateness', () => {
    const now = new Date('2026-12-01T06:00:00Z');

    const trf: StockTransfer = {
      id: 'TRF-1',
      itemId: '1',
      quantity: 100,
      sourceWarehouseId: 'wh-1',
      destWarehouseId: 'wh-2',
      date: '2026-11-26',
      status: 'transit',
      trackingNumber: 'TRF-AWB-1',
      carrier: 'VRL'
    };
    const transit = transferTransitStatus(trf, now, 3);
    expect(transit.daysInTransit).toBe(5);
    expect(transit.isDelayed).toBe(true);

    const ewb: EwayBill = {
      id: 'EWB-REC-1',
      ewbNo: 'EWB-1',
      ewbDate: '2026-11-30T06:00:00Z',
      validUpto: '2026-12-01T12:00:00Z',
      status: 'ACT',
      genMode: 'sandbox',
      isSandbox: true,
      documentRefId: 'INV-1',
      documentRefType: 'invoice',
      docType: 'INV',
      docNo: 'INV-1',
      docDate: '2026-11-30',
      fromGstin: '27AAPFU0939F1ZV',
      fromTrdName: 'Demo',
      fromAddr1: 'Mumbai',
      fromPlace: 'Mumbai',
      fromPincode: '400001',
      fromStateCode: '27',
      actFromStateCode: '27',
      toGstin: '27AAPFU0939F1ZV',
      toTrdName: 'Buyer',
      toAddr1: 'Pune',
      toPlace: 'Pune',
      toPincode: '411001',
      toStateCode: '27',
      actToStateCode: '27',
      totalValue: 60000,
      taxableAmount: 50847.46,
      cgstValue: 4576.27,
      sgstValue: 4576.27,
      igstValue: 0,
      cessValue: 0,
      transMode: 'Road',
      vehicleType: 'R',
      approxDistanceKm: 150,
      items: []
    };
    const countdown = ewayBillCountdown(ewb, now);
    expect(countdown.isExpired).toBe(false);
    expect(countdown.hoursRemaining).toBe(6);

    const expiredCountdown = ewayBillCountdown(ewb, new Date('2026-12-01T13:00:00Z'));
    expect(expiredCountdown.isExpired).toBe(true);
    expect(expiredCountdown.label).toBe('Expired');

    const dead = deadStockAging('2026-09-01', now, 60);
    expect(dead.status).toBe('dead');
    expect(dead.daysSinceMovement).toBe(91);

    const po: PurchaseOrder = {
      id: 'PO-1',
      supplierId: 'SUP-1',
      date: '2026-11-15',
      expectedDate: '2026-11-28',
      status: 'pending',
      items: [],
      totalAmount: 10000
    };
    const latePo = purchaseOrderLateness(po, now);
    expect(latePo.isLate).toBe(true);
    expect(latePo.daysLate).toBe(3);
  });
});

describe('Live Clock Subscription (useNow / subscribeLiveClock)', () => {
  it('ticks every 60 seconds and immediately on tab focus / visibilitychange, then cleans up', () => {
    vi.useFakeTimers();
    const listeners = new Map<string, Set<() => void>>();
    const mockTarget = {
      addEventListener: (event: string, fn: () => void) => {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        listeners.get(event)?.delete(fn);
      }
    };
    const mockDoc = {
      visibilityState: 'visible',
      addEventListener: (event: string, fn: () => void) => {
        if (!listeners.has(`doc:${event}`)) listeners.set(`doc:${event}`, new Set());
        listeners.get(`doc:${event}`)!.add(fn);
      },
      removeEventListener: (event: string, fn: () => void) => {
        listeners.get(`doc:${event}`)?.delete(fn);
      }
    };

    const ticks: Date[] = [];
    const unsubscribe = subscribeLiveClock((d) => ticks.push(d), 60_000, mockTarget, mockDoc);

    vi.advanceTimersByTime(60_000);
    expect(ticks).toHaveLength(1);

    vi.advanceTimersByTime(60_000);
    expect(ticks).toHaveLength(2);

    // Focus event triggers immediate tick
    listeners.get('focus')?.forEach(fn => fn());
    expect(ticks).toHaveLength(3);

    // Visibility change to visible triggers tick
    listeners.get('doc:visibilitychange')?.forEach(fn => fn());
    expect(ticks).toHaveLength(4);

    // Hidden does NOT trigger tick
    mockDoc.visibilityState = 'hidden';
    listeners.get('doc:visibilitychange')?.forEach(fn => fn());
    expect(ticks).toHaveLength(4);

    // Unsubscribe cleans up interval and listeners
    unsubscribe();
    vi.advanceTimersByTime(120_000);
    listeners.get('focus')?.forEach(fn => fn());
    expect(ticks).toHaveLength(4);
  });
});

describe('Business Timezone Boundary Behavior (Asia/Kolkata vs UTC)', () => {
  it('resolves 23:30 UTC and 00:30 UTC to the same business date in Asia/Kolkata and flips overdue status at IST midnight', () => {
    const lateUtc = new Date('2026-11-30T23:30:00Z'); // 2026-12-01 05:00 IST
    const earlyUtc = new Date('2026-12-01T00:30:00Z'); // 2026-12-01 06:00 IST

    Clock.setBusinessTimezone('Asia/Kolkata');
    expect(Clock.formatDate(lateUtc)).toBe('2026-12-01');
    expect(Clock.formatDate(earlyUtc)).toBe('2026-12-01');
    expect(Clock.formatDateTime(lateUtc)).toBe('2026-12-01 05:00:00');

    const invDueNov30 = makeInvoice({ dueDate: '2026-11-30', totalAmount: 10000, paidAmount: 0, status: 'unpaid' });

    // Under Asia/Kolkata at 23:30 UTC (already 05:00 on Dec 1 IST), invoice due Nov 30 is OVERDUE
    const istView = invoiceView(invDueNov30, [], lateUtc);
    expect(istView.status).toBe('overdue');
    expect(istView.daysOverdue).toBe(1);

    // Under UTC at 23:30 UTC (still Nov 30 UTC), invoice due Nov 30 is NOT overdue yet
    Clock.setBusinessTimezone('UTC');
    expect(Clock.formatDate(lateUtc)).toBe('2026-11-30');
    const utcView = invoiceView(invDueNov30, [], lateUtc);
    expect(utcView.status).toBe('unpaid');
    expect(utcView.daysOverdue).toBe(0);
  });
});
