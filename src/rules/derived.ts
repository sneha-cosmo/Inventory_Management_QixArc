/**
 * Pure Derived Time-Dependent Views
 * Single source of truth for all date- and clock-dependent statuses across the app.
 * Every function takes an explicit `now` from Clock (or useNow()) and never mutates input state.
 */
import {
  EwayBill,
  Invoice,
  Payment,
  PurchaseOrder,
  SalesOrder,
  StockTransfer
} from '../types';
import { Clock } from './clock';
import { computeInvoiceStatus, InvoiceLifecycleStatus } from './invoice';
import { createAuditEvent, StrictAuditEvent } from './audit';

export interface DerivedInvoiceView {
  status: InvoiceLifecycleStatus;
  paidAmount: number;
  balance: number;
  daysOverdue: number;
  partiallyPaid: boolean;
}

/**
 * Derives live invoice status, unpaid balance, overdue days, and partial-payment flag
 * from invoice amounts, payment records, due date, and `now`.
 * Stored 'draft' and 'void' states are preserved as stored.
 */
export function invoiceView(
  invoice: Invoice,
  payments: Payment[] = [],
  now: Date = Clock.getCurrentDate()
): DerivedInvoiceView {
  const storedStatus = invoice.status;
  const totalAmount = Math.max(0, Number(invoice.totalAmount) || 0);

  const linkedPayments = payments.filter(p => p.invoiceId === invoice.id);
  const paidAmount =
    linkedPayments.length > 0
      ? linkedPayments.reduce((sum, p) => sum + Math.max(0, Number(p.amount) || 0), 0)
      : Math.max(0, Number(invoice.paidAmount) || 0);

  if (storedStatus === 'void') {
    return {
      status: 'void',
      paidAmount,
      balance: 0,
      daysOverdue: 0,
      partiallyPaid: false
    };
  }

  if (storedStatus === 'draft') {
    const balance = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);
    return {
      status: 'draft',
      paidAmount,
      balance,
      daysOverdue: 0,
      partiallyPaid: false
    };
  }

  const status = computeInvoiceStatus(totalAmount, paidAmount, invoice.dueDate, storedStatus, now);
  const balance = Math.max(0, Math.round((totalAmount - paidAmount) * 100) / 100);
  const daysOverdue =
    status === 'overdue' ? Math.max(0, -Clock.diffInDays(invoice.dueDate, now)) : 0;
  const partiallyPaid = paidAmount > 0 && balance > 0;

  return {
    status,
    paidAmount,
    balance,
    daysOverdue,
    partiallyPaid
  };
}

export type InvoiceAgingBucket = 'Current' | '1-30' | '31-60' | '61-90' | '90+';

export interface CustomerAgingSummary {
  buckets: Record<InvoiceAgingBucket, { amount: number; count: number }>;
  totalOutstanding: number;
  overdueCount: number;
  overdueAmount: number;
}

export function getInvoiceAgingBucket(daysOverdue: number): InvoiceAgingBucket {
  if (daysOverdue <= 0) return 'Current';
  if (daysOverdue <= 30) return '1-30';
  if (daysOverdue <= 60) return '31-60';
  if (daysOverdue <= 90) return '61-90';
  return '90+';
}

/**
 * Summarizes receivable aging across Current, 1-30, 31-60, 61-90, and 90+ day buckets
 * using derived `invoiceView`.
 */
export function summarizeCustomerAging(
  invoices: Invoice[],
  payments: Payment[] = [],
  now: Date = Clock.getCurrentDate()
): CustomerAgingSummary {
  const buckets: Record<InvoiceAgingBucket, { amount: number; count: number }> = {
    Current: { amount: 0, count: 0 },
    '1-30': { amount: 0, count: 0 },
    '31-60': { amount: 0, count: 0 },
    '61-90': { amount: 0, count: 0 },
    '90+': { amount: 0, count: 0 }
  };

  let totalOutstanding = 0;
  let overdueCount = 0;
  let overdueAmount = 0;

  for (const inv of invoices) {
    const view = invoiceView(inv, payments, now);
    if (view.status === 'void' || view.status === 'draft' || view.balance <= 0) {
      continue;
    }

    const bucket = getInvoiceAgingBucket(view.daysOverdue);
    buckets[bucket].amount += view.balance;
    buckets[bucket].count += 1;
    totalOutstanding += view.balance;

    if (view.status === 'overdue') {
      overdueCount += 1;
      overdueAmount += view.balance;
    }
  }

  return {
    buckets,
    totalOutstanding: Math.round(totalOutstanding * 100) / 100,
    overdueCount,
    overdueAmount: Math.round(overdueAmount * 100) / 100
  };
}

export interface DeliveryFollowUpView {
  isShipped: boolean;
  shippedDate: string;
  daysSinceShipped: number;
  needsFollowUp: boolean;
  chipLabel: string | null;
}

/**
 * Derives days elapsed since a sales order was shipped and whether delivery
 * confirmation follow-up is needed (default threshold: > 7 days).
 */
export function deliveryFollowUp(
  order: SalesOrder,
  now: Date = Clock.getCurrentDate(),
  thresholdDays: number = 7
): DeliveryFollowUpView {
  const shippedDate = order.shippedAt || order.date;
  if (order.status !== 'shipped') {
    return {
      isShipped: false,
      shippedDate,
      daysSinceShipped: 0,
      needsFollowUp: false,
      chipLabel: null
    };
  }

  const daysSinceShipped = Math.max(0, -Clock.diffInDays(shippedDate, now));
  const needsFollowUp = daysSinceShipped > thresholdDays;

  return {
    isShipped: true,
    shippedDate,
    daysSinceShipped,
    needsFollowUp,
    chipLabel: needsFollowUp
      ? `Shipped ${daysSinceShipped} days ago - delivery not confirmed`
      : null
  };
}

/**
 * Evaluates the optional "Auto-mark delivered after N days" rule (OFF by default).
 * When ON, marks shipped orders past `afterDays` as delivered and produces
 * audited System events with reason "Auto-delivered by rule".
 */
export function applyAutoDeliveryRule(
  orders: SalesOrder[],
  now: Date,
  enabled: boolean,
  afterDays: number
): {
  updatedOrders: SalesOrder[];
  deliveredOrderIds: string[];
  auditEvents: StrictAuditEvent[];
} {
  if (!enabled || afterDays <= 0) {
    return { updatedOrders: orders, deliveredOrderIds: [], auditEvents: [] };
  }

  const deliveredOrderIds: string[] = [];
  const auditEvents: StrictAuditEvent[] = [];
  const deliveredAt = Clock.formatDate(now);

  const updatedOrders = orders.map(order => {
    if (order.status !== 'shipped') return order;
    const followUp = deliveryFollowUp(order, now, afterDays);
    if (followUp.daysSinceShipped >= afterDays) {
      deliveredOrderIds.push(order.id);
      auditEvents.push(
        createAuditEvent({
          action: 'Auto-Deliver Sales Order',
          entityType: 'SalesOrder',
          entityId: order.id,
          details: `Auto-delivered by rule (shipped ${followUp.daysSinceShipped} days ago; threshold: ${afterDays} days).`,
          operatorName: 'System',
          operatorRole: 'system',
          customTimestamp: now.toISOString()
        })
      );
      return {
        ...order,
        status: 'delivered' as const,
        deliveredAt
      };
    }
    return order;
  });

  return { updatedOrders, deliveredOrderIds, auditEvents };
}

export interface TransferTransitView {
  isInTransit: boolean;
  daysInTransit: number;
  isDelayed: boolean;
  chipLabel: string | null;
}

/**
 * Derives live in-transit duration and delayed status for stock transfers.
 */
export function transferTransitStatus(
  transfer: StockTransfer,
  now: Date = Clock.getCurrentDate(),
  thresholdDays: number = 3
): TransferTransitView {
  if (transfer.status !== 'transit') {
    return {
      isInTransit: false,
      daysInTransit: 0,
      isDelayed: false,
      chipLabel: null
    };
  }

  const daysInTransit = Math.max(0, -Clock.diffInDays(transfer.date, now));
  const isDelayed = daysInTransit >= thresholdDays;

  return {
    isInTransit: true,
    daysInTransit,
    isDelayed,
    chipLabel: isDelayed
      ? `Delayed in transit (${daysInTransit}d >= ${thresholdDays}d threshold)`
      : null
  };
}

export interface EwayBillCountdownView {
  isCancelled: boolean;
  isExpired: boolean;
  hoursRemaining: number;
  label: string;
}

/**
 * Derives live E-Way Bill validity countdown from `validUpto` and `now`.
 */
export function ewayBillCountdown(
  ewb: EwayBill,
  now: Date = Clock.getCurrentDate()
): EwayBillCountdownView {
  if (ewb.status === 'CNL') {
    return {
      isCancelled: true,
      isExpired: false,
      hoursRemaining: 0,
      label: 'Cancelled'
    };
  }

  const expiryMs = Clock.parse(ewb.validUpto);
  if (Number.isNaN(expiryMs)) {
    return {
      isCancelled: false,
      isExpired: true,
      hoursRemaining: 0,
      label: 'Expired'
    };
  }

  const diffMs = expiryMs - now.getTime();
  if (diffMs <= 0) {
    return {
      isCancelled: false,
      isExpired: true,
      hoursRemaining: 0,
      label: 'Expired'
    };
  }

  const hoursRemaining = Math.floor(diffMs / (1000 * 60 * 60));
  const days = Math.floor(hoursRemaining / 24);
  const remHours = hoursRemaining % 24;
  const label = days > 0 ? `${days}d ${remHours}h remaining` : `${Math.max(1, Math.ceil(diffMs / (1000 * 60 * 60)))}h remaining`;

  return {
    isCancelled: false,
    isExpired: false,
    hoursRemaining,
    label
  };
}

export interface DeadStockAgingView {
  daysSinceMovement: number;
  status: 'dead' | 'slow' | 'healthy';
}

/**
 * Derives days since last stock movement and dead/slow/healthy classification.
 */
export function deadStockAging(
  lastMovementDate: string,
  now: Date = Clock.getCurrentDate(),
  deadThresholdDays: number = 60,
  slowThresholdDays: number = 30
): DeadStockAgingView {
  const daysSinceMovement = Math.max(0, -Clock.diffInDays(lastMovementDate, now));
  let status: 'dead' | 'slow' | 'healthy' = 'healthy';
  if (daysSinceMovement >= deadThresholdDays) {
    status = 'dead';
  } else if (daysSinceMovement >= slowThresholdDays) {
    status = 'slow';
  }
  return { daysSinceMovement, status };
}

export interface PurchaseOrderLatenessView {
  hasExpectedDate: boolean;
  daysLate: number;
  isLate: boolean;
  label: string | null;
}

/**
 * Derives Purchase Order lateness when an optional `expectedDate` is set
 * and the PO is still open (not received or cancelled).
 */
export function purchaseOrderLateness(
  po: PurchaseOrder,
  now: Date = Clock.getCurrentDate()
): PurchaseOrderLatenessView {
  if (!po.expectedDate || po.status === 'received' || po.status === 'cancelled') {
    return {
      hasExpectedDate: Boolean(po.expectedDate),
      daysLate: 0,
      isLate: false,
      label: null
    };
  }

  const diffDays = Clock.diffInDays(po.expectedDate, now);
  const isLate = diffDays < 0;
  const daysLate = isLate ? Math.abs(diffDays) : 0;

  return {
    hasExpectedDate: true,
    daysLate,
    isLate,
    label: isLate ? `Late by ${daysLate}d` : null
  };
}
