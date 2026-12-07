import type { Invoice, Payment } from '../types';
import { Clock } from './clock';
import { invoiceView } from './derived';

export type ForecastHorizon = 30 | 60 | 90;
export type ForecastGrouping = 'weekly' | 'monthly';
export type ForecastScenario = 'baseline' | 'conservative' | 'optimistic';
type ReceivableTiming = 'scheduled' | 'overdue' | 'undated';

export const cashFlowScenarios = {
  baseline: { scheduledPercent: 80, scheduledDelayDays: 0, overduePercent: 25, overdueDelayDays: 14 },
  conservative: { scheduledPercent: 60, scheduledDelayDays: 7, overduePercent: 0, overdueDelayDays: 0 },
  optimistic: { scheduledPercent: 100, scheduledDelayDays: 0, overduePercent: 50, overdueDelayDays: 7 }
} as const satisfies Record<ForecastScenario, {
  scheduledPercent: number;
  scheduledDelayDays: number;
  overduePercent: number;
  overdueDelayDays: number;
}>;

export interface CashFlowForecastInput {
  invoices?: readonly Invoice[] | null;
  payments?: readonly Payment[] | null;
  now: Date;
  horizon: ForecastHorizon;
  grouping: ForecastGrouping;
  scenario: ForecastScenario;
}

export interface ReceivableForecastLine {
  invoiceId: string;
  orderId: string;
  outstanding: number;
  dueDate: string | null;
  timing: ReceivableTiming;
  balanceSource: 'payments' | 'invoice';
  scenarioDate: string | null;
  estimateWithinHorizon: number;
}

export interface PayableForecastLine {
  invoiceId: string;
  orderId: string;
  outstanding: number;
  dueDate: string | null;
  timing: ReceivableTiming;
  balanceSource: 'payments' | 'invoice';
  scheduledDate: string | null;
  scheduledWithinHorizon: number;
}

export interface CashFlowBucket {
  start: string;
  end: string;
  scheduled: number;
  estimatedScheduled: number;
  estimatedOverdue: number;
  scheduledOutflows: number | null;
}

export interface CashFlowCoverage {
  invoicesAvailable: boolean;
  paymentsAvailable: boolean;
  invoiceRecords: number;
  openReceivables: number;
  fallbackBalances: number;
  undatedReceivables: number;
  overdueReceivables: number;
  openPayables: number;
  undatedPayables: number;
  overduePayables: number;
  invalidInvoices: number;
  invalidPayments: number;
  duplicateInvoices: number;
  duplicatePayments: number;
  conflictingInvoiceIds: number;
  conflictingPaymentIds: number;
  invoicesWithUncertainPayments: number;
  balanceDisagreements: number;
  paidStatusConflicts: number;
}

export interface CashFlowForecast {
  asOf: string | null;
  horizonEnd: string | null;
  buckets: CashFlowBucket[];
  lines: ReceivableForecastLine[];
  payables: PayableForecastLine[];
  scheduledReceipts: number | null;
  projectedReceipts: number | null;
  scenarioReceipts: Record<ForecastScenario, number | null>;
  overdueOutstanding: number;
  undatedOutstanding: number;
  undatedPayableOutstanding: number;
  overduePayableOutstanding: number;
  outflows: number | null;
  openingCash: null;
  closingCash: null;
  netMovement: number | null;
  coverage: CashFlowCoverage;
}

function calendarDate(value: unknown): string | null {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  return Clock.offsetDaysString(0, value) === value ? value : null;
}

function cents(value: unknown): bigint | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null;
  const rounded = Math.round(value * 100);
  return Number.isSafeInteger(rounded) ? BigInt(rounded) : null;
}

function money(value: bigint): number {
  return Number(value) / 100;
}

function portion(amount: bigint, percent: number): bigint {
  return (amount * BigInt(percent) + 50n) / 100n;
}

interface IdentifiableRecord {
  id: string;
}

interface UniqueRecords<T> {
  records: T[];
  invalid: T[];
  conflicting: T[];
  duplicateCount: number;
  conflictCount: number;
}

function uniqueRecords<T extends IdentifiableRecord>(
  records: readonly T[],
  sameRecord: (first: T, second: T) => boolean
): UniqueRecords<T> {
  const groups = new Map<string, T[]>();
  const invalid: T[] = [];
  for (const record of records) {
    if (typeof record?.id !== 'string' || !record.id.trim()) {
      invalid.push(record);
      continue;
    }
    const previous = groups.get(record.id);
    if (previous) previous.push(record);
    else groups.set(record.id, [record]);
  }

  const unique: T[] = [];
  const conflicting: T[] = [];
  let duplicateCount = 0;
  let conflictCount = 0;
  for (const [first, ...additional] of groups.values()) {
    if (additional.some(record => !sameRecord(first, record))) {
      conflicting.push(first, ...additional);
      conflictCount += 1;
    } else {
      unique.push(first);
      duplicateCount += additional.length;
    }
  }
  return { records: unique, invalid, conflicting, duplicateCount, conflictCount };
}

function sameInvoice(first: Invoice, second: Invoice): boolean {
  return first.orderId === second.orderId && first.orderType === second.orderType &&
    first.date === second.date && first.dueDate === second.dueDate &&
    first.totalAmount === second.totalAmount && first.paidAmount === second.paidAmount &&
    first.status === second.status;
}

function samePayment(first: Payment, second: Payment): boolean {
  return first.invoiceId === second.invoiceId && first.date === second.date && first.amount === second.amount;
}

interface BucketAmounts {
  start: string;
  end: string;
  scheduled: bigint;
  estimatedScheduled: bigint;
  estimatedOverdue: bigint;
  scheduledOutflows: bigint;
}

function buildBuckets(start: string, end: string, grouping: ForecastGrouping): BucketAmounts[] {
  const buckets: BucketAmounts[] = [];
  for (let cursor = start; cursor <= end;) {
    const boundary = grouping === 'weekly'
      ? Clock.offsetDaysString(7, cursor)
      : Clock.offsetMonthsString(1, cursor) + '-01';
    const lastDay = Clock.offsetDaysString(-1, boundary);
    buckets.push({
      start: cursor, end: lastDay < end ? lastDay : end,
      scheduled: 0n, estimatedScheduled: 0n, estimatedOverdue: 0n, scheduledOutflows: 0n
    });
    cursor = boundary;
  }
  return buckets;
}

function paymentEvidence(payments: UniqueRecords<Payment>, asOf: string) {
  const uncertain = new Set<string>();
  const linked = new Map<string, Payment[]>();
  let invalid = payments.invalid.length;
  for (const payment of [...payments.invalid, ...payments.conflicting]) {
    if (typeof payment?.invoiceId === 'string' && payment.invoiceId.trim()) uncertain.add(payment.invoiceId);
  }

  for (const payment of payments.records) {
    const date = calendarDate(payment.date);
    if (typeof payment.invoiceId !== 'string' || !payment.invoiceId.trim() || !date || cents(payment.amount) === null) {
      invalid += 1;
      if (typeof payment.invoiceId === 'string' && payment.invoiceId.trim()) uncertain.add(payment.invoiceId);
      continue;
    }
    if (!linked.has(payment.invoiceId)) linked.set(payment.invoiceId, []);
    if (date <= asOf) linked.get(payment.invoiceId)?.push(payment);
  }
  return { uncertain, linked, invalid };
}

const openStatuses = new Set<Invoice['status']>(['unpaid', 'partial', 'overdue', 'paid']);
const scenarios: ForecastScenario[] = ['baseline', 'conservative', 'optimistic'];

function estimateCollection(
  outstanding: bigint, timing: ReceivableTiming, dueDate: string | null,
  asOf: string, horizonEnd: string, scenario: ForecastScenario
): { date: string | null; amount: bigint } {
  const assumption = cashFlowScenarios[scenario];
  let date: string | null = null;
  if (timing === 'overdue' && assumption.overduePercent > 0) {
    date = Clock.offsetDaysString(assumption.overdueDelayDays, asOf);
  } else if (timing === 'scheduled' && dueDate) {
    date = Clock.offsetDaysString(assumption.scheduledDelayDays, dueDate);
  }
  const percent = timing === 'overdue' ? assumption.overduePercent : assumption.scheduledPercent;
  return { date, amount: date && date <= horizonEnd ? portion(outstanding, percent) : 0n };
}

export function buildCashFlowForecast(input: CashFlowForecastInput): CashFlowForecast {
  const { now, horizon, grouping, scenario } = input;
  const asOf = Clock.formatDate(now) || null;
  const horizonEnd = asOf && Clock.offsetDaysString(horizon - 1, asOf);
  const invoicesAvailable = Array.isArray(input.invoices);
  const paymentsAvailable = Array.isArray(input.payments);
  const invoices = uniqueRecords(invoicesAvailable ? input.invoices ?? [] : [], sameInvoice);
  const payments = uniqueRecords(paymentsAvailable ? input.payments ?? [] : [], samePayment);
  const evidence = paymentEvidence(payments, asOf ?? '');
  const coverage: CashFlowCoverage = {
    invoicesAvailable,
    paymentsAvailable,
    invoiceRecords: invoicesAvailable ? input.invoices?.length ?? 0 : 0,
    openReceivables: 0,
    fallbackBalances: 0,
    undatedReceivables: 0,
    overdueReceivables: 0,
    openPayables: 0,
    undatedPayables: 0,
    overduePayables: 0,
    invalidInvoices: invoices.invalid.length,
    invalidPayments: evidence.invalid,
    duplicateInvoices: invoices.duplicateCount,
    duplicatePayments: payments.duplicateCount,
    conflictingInvoiceIds: invoices.conflictCount,
    conflictingPaymentIds: payments.conflictCount,
    invoicesWithUncertainPayments: 0,
    balanceDisagreements: 0,
    paidStatusConflicts: 0
  };
  const lines: ReceivableForecastLine[] = [];
  const payables: PayableForecastLine[] = [];
  const buckets = asOf && horizonEnd ? buildBuckets(asOf, horizonEnd, grouping) : [];
  const scenarioTotals: Record<ForecastScenario, bigint> = { baseline: 0n, conservative: 0n, optimistic: 0n };
  let overdueOutstanding = 0n;
  let undatedOutstanding = 0n;
  let overduePayableOutstanding = 0n;
  let undatedPayableOutstanding = 0n;
  let reliableSalesInvoices = 0;
  let usablePayables = 0;

  if (asOf && horizonEnd) {
    for (const invoice of invoices.records) {
      const isSale = invoice.orderType === 'sales';
      const isPurchase = invoice.orderType === 'purchase';
      if ((isSale || isPurchase) && (invoice.status === 'draft' || invoice.status === 'void')) {
        if (isSale) reliableSalesInvoices += 1;
        continue;
      }
      const issued = calendarDate(invoice.date);
      if ((!isSale && !isPurchase) || !openStatuses.has(invoice.status) ||
          typeof invoice.orderId !== 'string' || !invoice.orderId.trim() || !issued ||
          cents(invoice.totalAmount) === null) {
        coverage.invalidInvoices += 1;
        continue;
      }
      if (issued > asOf) continue;
      if (evidence.uncertain.has(invoice.id)) {
        coverage.invoicesWithUncertainPayments += 1;
        continue;
      }

      const linked = evidence.linked.get(invoice.id);
      if (!linked && cents(invoice.paidAmount) === null) {
        coverage.invalidInvoices += 1;
        continue;
      }
      // When all linked payments are future-dated, today's linked receipts total zero.
      const asOfInvoice = linked?.length === 0 ? { ...invoice, paidAmount: 0 } : invoice;
      const view = invoiceView(asOfInvoice, linked, now);
      const outstanding = cents(view.balance);
      if (linked && cents(view.paidAmount) !== cents(invoice.paidAmount)) {
        coverage.balanceDisagreements += 1;
      }
      if (outstanding === null) {
        coverage.invalidInvoices += 1;
        continue;
      }
      if (invoice.status === 'paid' && outstanding > 0n) {
        coverage.paidStatusConflicts += 1;
        continue;
      }
      if (isSale) reliableSalesInvoices += 1;
      if (outstanding === 0n) {
        if (isPurchase) usablePayables += 1;
        continue;
      }

      const due = calendarDate(invoice.dueDate);
      const dueDate = due && due >= issued ? due : null;
      const timing = !dueDate ? 'undated' : dueDate < asOf ? 'overdue' : 'scheduled';
      const balanceSource = linked ? 'payments' : 'invoice';
      if (!linked) coverage.fallbackBalances += 1;
      if (isPurchase) {
        coverage.openPayables += 1;
        if (timing === 'undated') {
          coverage.undatedPayables += 1;
          undatedPayableOutstanding += outstanding;
        } else {
          usablePayables += 1;
        }
        if (timing === 'overdue') {
          coverage.overduePayables += 1;
          overduePayableOutstanding += outstanding;
        }
        const scheduledDate = timing === 'overdue' ? asOf : dueDate;
        const bucket = scheduledDate && buckets.find(b => scheduledDate >= b.start && scheduledDate <= b.end);
        if (bucket) bucket.scheduledOutflows += outstanding;
        payables.push({
          invoiceId: invoice.id, orderId: invoice.orderId, outstanding: money(outstanding), dueDate, timing,
          balanceSource, scheduledDate, scheduledWithinHorizon: bucket ? money(outstanding) : 0
        });
        continue;
      }

      coverage.openReceivables += 1;
      if (timing === 'overdue') {
        coverage.overdueReceivables += 1;
        overdueOutstanding += outstanding;
      }
      if (timing === 'undated') {
        coverage.undatedReceivables += 1;
        undatedOutstanding += outstanding;
      }

      const scheduledBucket = timing === 'scheduled' && dueDate && buckets.find(b => dueDate >= b.start && dueDate <= b.end);
      if (scheduledBucket) scheduledBucket.scheduled += outstanding;
      const estimates = scenarios.map(key => {
        const estimate = estimateCollection(outstanding, timing, dueDate, asOf, horizonEnd, key);
        scenarioTotals[key] += estimate.amount;
        return { scenario: key, ...estimate };
      });
      const estimate = estimates.find(entry => entry.scenario === scenario);
      const scenarioDate = estimate?.date ?? null;
      const estimateBucket = scenarioDate && buckets.find(b => scenarioDate >= b.start && scenarioDate <= b.end);
      if (estimateBucket && estimate) {
        if (timing === 'overdue') estimateBucket.estimatedOverdue += estimate.amount;
        else estimateBucket.estimatedScheduled += estimate.amount;
      }
      lines.push({
        invoiceId: invoice.id, orderId: invoice.orderId, outstanding: money(outstanding), dueDate, timing,
        balanceSource, scenarioDate, estimateWithinHorizon: money(estimate?.amount ?? 0n)
      });
    }
  }

  const hasReliableBasis = Boolean(asOf && invoicesAvailable && (
    reliableSalesInvoices > 0 ||
    coverage.invalidInvoices + coverage.conflictingInvoiceIds + coverage.invoicesWithUncertainPayments +
      coverage.paidStatusConflicts === 0
  ));
  const scheduled = buckets.reduce((total, b) => total + b.scheduled, 0n);
  const projected = scenarioTotals[scenario];
  const outflows = buckets.reduce((total, b) => total + b.scheduledOutflows, 0n);
  return {
    asOf, horizonEnd, coverage, lines, payables,
    buckets: buckets.map(b => ({
      start: b.start, end: b.end, scheduled: money(b.scheduled),
      estimatedScheduled: money(b.estimatedScheduled), estimatedOverdue: money(b.estimatedOverdue),
      scheduledOutflows: usablePayables > 0 ? money(b.scheduledOutflows) : null
    })),
    scheduledReceipts: hasReliableBasis ? money(scheduled) : null,
    projectedReceipts: hasReliableBasis ? money(projected) : null,
    scenarioReceipts: {
      baseline: hasReliableBasis ? money(scenarioTotals.baseline) : null,
      conservative: hasReliableBasis ? money(scenarioTotals.conservative) : null,
      optimistic: hasReliableBasis ? money(scenarioTotals.optimistic) : null
    },
    overdueOutstanding: money(overdueOutstanding),
    undatedOutstanding: money(undatedOutstanding),
    undatedPayableOutstanding: money(undatedPayableOutstanding),
    overduePayableOutstanding: money(overduePayableOutstanding),
    outflows: usablePayables > 0 ? money(outflows) : null,
    openingCash: null,
    closingCash: null,
    netMovement: hasReliableBasis && usablePayables > 0 ? money(projected - outflows) : null
  };
}
