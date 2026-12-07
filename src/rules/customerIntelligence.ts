import type { Customer, Invoice, Payment, SalesOrder } from '../types';
import { Clock } from './clock';
import { invoiceView } from './derived';

export interface CustomerPeriod {
  start: string;
  end: string;
}

export type CustomerSegment = 'Champions' | 'Loyal' | 'New' | 'Potential loyal' | 'At risk' | 'Inactive';

export interface CustomerRisk {
  level: 'Low' | 'Medium' | 'High' | 'Insufficient history';
  score: number | null;
  evidence: number;
  lateCount: number;
  meanDelay: number;
  overdueShare: number;
}

interface Purchase {
  order: SalesOrder;
  day: string;
  amount: number | null;
}

interface InvoiceEvidence {
  invoice: Invoice;
  order: SalesOrder;
  issueDay: string | null;
  dueDay: string | null;
  balance: number | null;
  overdueDays: number | null;
  settledDay: string | null;
  partial: boolean;
  timingReliable: boolean;
  paidFromSnapshot: boolean;
  collections: { day: string; amount: number }[];
}

export interface CustomerProfile {
  customer: Customer;
  purchases: Purchase[];
  invoices: InvoiceEvidence[];
  purchaseCount: number;
  valuedPurchases: number;
  sales: number;
  averageOrderValue: number | null;
  purchasesPerMonth: number;
  firstPurchase: string | null;
  lastPurchase: string | null;
  recencyDays: number | null;
  rfm: { recency: number; frequency: number; monetary: number | null };
  segment: CustomerSegment;
  outstanding: number;
  unverifiedBalances: number;
  overdueAmount: number;
  overdueCount: number;
  risk: CustomerRisk;
  credit: { limit: number; monthlySales: number; onTimeRate: number; settledCount: number } | null;
  datedCollections: number;
  collectionCount: number;
  lifetime: { projected: number; monthlyCollections: number; months: number } | null;
}

const MIN_RISK_INVOICES = 3;
const FORECAST_MONTHS = 12;

function day(value?: string): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  const formatted = Clock.formatDate(value);
  return formatted && Clock.offsetDaysString(0, formatted) === formatted ? formatted : null;
}

function inPeriod(value: string, period: CustomerPeriod): boolean {
  return value >= period.start && value <= period.end;
}

function money(value: number): number | null {
  return typeof value === 'number' && value >= 0 && Number.isSafeInteger(Math.round(value * 100))
    ? Math.round(value * 100) / 100 : null;
}

function countIds<T extends { id: string }>(records: readonly T[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const record of records) counts.set(record.id, (counts.get(record.id) ?? 0) + 1);
  return counts;
}

function addToGroup<T>(groups: Map<string, T[]>, key: string, value: T) {
  const group = groups.get(key);
  if (group) group.push(value);
  else groups.set(key, [value]);
}

function getInvoiceEvidence(
  invoice: Invoice, order: SalesOrder, payments: readonly Payment[],
  paymentIds: ReadonlyMap<string, number>, today: string, now: Date
): InvoiceEvidence {
  const issue = day(invoice.date);
  const due = day(invoice.dueDate);
  const dueDay = issue && due && due >= issue ? due : null;
  const total = money(invoice.totalAmount);
  const recorded = money(invoice.paidAmount);
  const valid: { payment: Payment; day: string; amount: number }[] = [];
  for (const payment of payments) {
    const paidDay = day(payment.date);
    const amount = money(payment.amount);
    if (payment.id && paymentIds.get(payment.id) === 1 && issue && paidDay && paidDay >= issue &&
        paidDay <= today && amount !== null && amount > 0) {
      valid.push({ payment: { ...payment, amount }, day: paidDay, amount });
    }
  }
  valid.sort((a, b) => a.day.localeCompare(b.day));
  const paid = valid.reduce((totalPaid, payment) => totalPaid + payment.amount, 0);
  const paidFromSnapshot = payments.length === 0 && recorded !== null && recorded > 0;
  // A larger recorded aggregate than the rows signals missing details. Without rows,
  // a valid aggregate can still describe a current balance, but cannot date settlement.
  const inconsistent = payments.length > 0 && recorded !== null && Math.round((recorded - paid) * 100) > 0;
  const effectivePaid = payments.length ? paid : recorded;
  const balanceReliable = Boolean(issue) && total !== null &&
    (recorded !== null || valid.length > 0) && valid.length === payments.length && !inconsistent &&
    !(invoice.status === 'paid' && (effectivePaid === null || Math.round((total - effectivePaid) * 100) > 0));
  const view = balanceReliable ? invoiceView(
    { ...invoice, totalAmount: total!, dueDate: dueDay ?? today, paidAmount: recorded ?? 0 },
    valid.map(record => record.payment),
    now
  ) : null;
  const timingReliable = Boolean(view && dueDay && !paidFromSnapshot && total && total > 0);
  let settledDay: string | null = null;
  const collections: { day: string; amount: number }[] = [];
  if (view && total !== null && total > 0) {
    const amountDue = Math.round(total * 100);
    let applied = 0;
    for (const record of valid) {
      const next = Math.min(amountDue, applied + Math.round(record.amount * 100));
      if (next > applied) collections.push({ day: record.day, amount: (next - applied) / 100 });
      applied = next;
      if (applied === amountDue) {
        settledDay = record.day;
        break;
      }
    }
  }
  return {
    invoice, order, issueDay: issue, dueDay, balance: view?.balance ?? null,
    overdueDays: view && dueDay && view.balance > 0 && dueDay < today
      ? Clock.diffInDays(today, dueDay) : null,
    settledDay, partial: view?.partiallyPaid ?? false, timingReliable, paidFromSnapshot, collections
  };
}

function assessRisk(invoices: readonly InvoiceEvidence[]): { risk: CustomerRisk; settled: number; onTime: number } {
  let evidence = 0, lateCount = 0, delay = 0, overdue = 0, total = 0, settled = 0, onTime = 0;
  const lateOrderIds = new Set<string>();
  for (const row of invoices) {
    if (!row.timingReliable || !row.dueDay || (!row.settledDay && row.overdueDays === null)) continue;
    evidence++;
    total += row.invoice.totalAmount;
    const days = row.settledDay
      ? Math.max(0, Clock.diffInDays(row.settledDay, row.dueDay)) : row.overdueDays!;
    if (row.settledDay) {
      settled++;
      if (!days) onTime++;
    } else {
      overdue += row.balance ?? 0;
    }
    if (days > 0) {
      lateCount++;
      lateOrderIds.add(row.order.id);
      delay += days;
    }
  }
  const meanDelay = lateCount ? delay / lateCount : 0;
  const overdueShare = total > 0 ? Math.min(1, overdue / total) : 0;
  const score = evidence >= MIN_RISK_INVOICES
    ? Math.round(50 * lateCount / evidence + 30 * Math.min(meanDelay / 30, 1) + 20 * overdueShare) : null;
  const level = score === null ? 'Insufficient history' :
    score >= 60 && lateOrderIds.size >= 2 ? 'High' : score >= 25 ? 'Medium' : 'Low';
  return { risk: { score, level, evidence, lateCount, meanDelay, overdueShare }, settled, onTime };
}

function segmentCustomer(
  recencyDays: number | null, frequency: number, monetary: number | null,
  period: CustomerPeriod, firstPurchase: string | null
): { segment: CustomerSegment; rfm: CustomerProfile['rfm'] } {
  const rfm = {
    recency: recencyDays === null ? 0 : recencyDays <= 30 ? 3 : recencyDays <= 90 ? 2 : 1,
    frequency: frequency >= 4 ? 3 : frequency >= 2 ? 2 : frequency > 0 ? 1 : 0,
    monetary: monetary === null ? null : monetary >= 50_000 ? 3 : monetary >= 10_000 ? 2 : monetary > 0 ? 1 : 0
  };
  const segment = recencyDays === null || recencyDays > 180 ? 'Inactive'
    : recencyDays > 90 ? 'At risk'
    : firstPurchase && inPeriod(firstPurchase, period) && frequency === 1 ? 'New'
    : rfm.recency === 3 && rfm.frequency === 3 && rfm.monetary === 3 ? 'Champions'
    : rfm.frequency >= 2 ? 'Loyal' : 'Potential loyal';
  return { segment, rfm };
}

interface IntelligenceSource {
  customers: readonly Customer[];
  salesOrders: readonly SalesOrder[];
  invoices: readonly Invoice[];
  payments: readonly Payment[];
  now: Date;
  period: CustomerPeriod;
}

function buildProfile(
  customer: Customer, history: Purchase[], invoices: InvoiceEvidence[],
  period: CustomerPeriod, periodDays: number
): CustomerProfile {
  const datedHistory = history.filter(purchase => purchase.day <= period.end);
  const firstPurchase = datedHistory[0]?.day ?? null;
  const lastPurchase = datedHistory.at(-1)?.day ?? null;
  const recencyDays = lastPurchase ? Clock.diffInDays(period.end, lastPurchase) : null;
  const purchases = datedHistory.filter(purchase => inPeriod(purchase.day, period));
  const valued = purchases.filter(purchase => purchase.amount !== null);
  const sales = valued.reduce((sum, purchase) => sum + Math.round(purchase.amount! * 100), 0) / 100;
  const outstanding = invoices.reduce((sum, row) => sum + Math.round((row.balance ?? 0) * 100), 0) / 100;
  const unverifiedBalances = invoices.filter(row => row.balance === null).length;
  const overdue = invoices.filter(row => row.overdueDays !== null);
  const overdueAmount = overdue.reduce((sum, row) => sum + Math.round((row.balance ?? 0) * 100), 0) / 100;
  const { risk, settled, onTime } = assessRisk(invoices);
  const monthlySales = sales * 30 / periodDays;
  const onTimeRate = settled ? onTime / settled : 0;
  const valuedSpan = valued.length > 1 ? Clock.diffInDays(valued.at(-1)!.day, valued[0].day) : 0;
  const credit = risk.score !== null && settled >= 2 && valued.length >= 3 && valuedSpan >= 45 && unverifiedBalances === 0
    ? { limit: Math.max(0, Math.floor(monthlySales * onTimeRate - outstanding)), monthlySales, onTimeRate, settledCount: settled }
    : null;
  const completedOrders = new Set(datedHistory.map(purchase => purchase.order.id));
  const collections = invoices.flatMap(row => completedOrders.has(row.order.id)
    ? row.collections.filter(record => inPeriod(record.day, period)) : []);
  const datedCollections = collections.reduce((sum, record) => sum + Math.round(record.amount * 100), 0) / 100;
  const collectionDays = new Set(collections.map(record => record.day)).size;
  const monthlyCollections = datedCollections * 30 / periodDays;
  const observedDays = firstPurchase && firstPurchase > period.start
    ? Clock.diffInDays(period.end, firstPurchase) + 1 : periodDays;
  const lifetime = observedDays >= 90 && collectionDays >= 3 && valued.length >= 2
    ? { projected: Math.round(monthlyCollections * FORECAST_MONTHS * 100) / 100, monthlyCollections, months: FORECAST_MONTHS }
    : null;
  return {
    customer, purchases: purchases.slice().reverse(), invoices,
    purchaseCount: purchases.length, valuedPurchases: valued.length, sales,
    averageOrderValue: valued.length ? sales / valued.length : null,
    purchasesPerMonth: purchases.length * 30 / periodDays,
    firstPurchase, lastPurchase, recencyDays,
    ...segmentCustomer(recencyDays, purchases.length, valued.length ? sales : null, period, firstPurchase),
    outstanding, unverifiedBalances, overdueAmount, overdueCount: overdue.length, risk, credit,
    datedCollections, collectionCount: collections.length, lifetime
  };
}

export function buildCustomerIntelligence({ customers, salesOrders, invoices, payments, now, period }: IntelligenceSource) {
  const today = Clock.formatDate(now);
  const periodValid = Boolean(today && day(period.start) === period.start && day(period.end) === period.end &&
    period.start <= period.end && period.end <= today);
  const base = {
    periodValid, profiles: [] as CustomerProfile[], totalCustomers: customers.length,
    activeCustomers: 0, newCustomers: 0, repeatCustomers: 0, customersWithOverdue: 0,
    recordedSales: 0, averageOrderValue: null as number | null, purchasesPerActiveCustomer: null as number | null,
    missingPurchaseAmounts: 0, excludedPurchases: 0, unlinkedInvoices: 0, today
  };
  if (!periodValid) return base;

  const customerIds = countIds(customers);
  const orderIds = countIds(salesOrders);
  const invoiceIds = countIds(invoices);
  const paymentIds = countIds(payments);
  const orderById = new Map(salesOrders.filter(order => order.id && orderIds.get(order.id) === 1)
    .map(order => [order.id, order]));
  const purchasesByCustomer = new Map<string, Purchase[]>();
  const knownCustomers = customers.filter(customer => customer.id && customerIds.get(customer.id) === 1);
  let excludedPurchases = 0;
  for (const order of salesOrders) {
    if (order.status !== 'delivered') continue;
    const completed = day(order.deliveredAt || order.date);
    const opened = day(order.date);
    if (!completed || completed > today || (opened && completed < opened) ||
        !orderById.has(order.id) || customerIds.get(order.customerId) !== 1) {
      excludedPurchases++;
      continue;
    }
    addToGroup(purchasesByCustomer, order.customerId, { order, day: completed, amount: money(order.totalAmount) });
  }
  for (const list of purchasesByCustomer.values()) list.sort((a, b) => a.day.localeCompare(b.day));
  const paymentsByInvoice = new Map<string, Payment[]>();
  for (const payment of payments) addToGroup(paymentsByInvoice, payment.invoiceId, payment);
  const invoicesByCustomer = new Map<string, InvoiceEvidence[]>();
  let unlinkedInvoices = 0;
  for (const invoice of invoices) {
    if (invoice.orderType !== 'sales' || invoice.status === 'void' || invoice.status === 'draft') continue;
    const order = orderById.get(invoice.orderId);
    if (!invoice.id || invoiceIds.get(invoice.id) !== 1 || !order || order.status === 'cancelled' ||
        customerIds.get(order.customerId) !== 1) {
      unlinkedInvoices++;
      continue;
    }
    const issued = day(invoice.date);
    if (issued && issued > today) continue;
    addToGroup(invoicesByCustomer, order.customerId,
      getInvoiceEvidence(invoice, order, paymentsByInvoice.get(invoice.id) ?? [], paymentIds, today, now));
  }
  for (const list of invoicesByCustomer.values()) {
    list.sort((a, b) => (b.issueDay ?? '').localeCompare(a.issueDay ?? '') || a.invoice.id.localeCompare(b.invoice.id));
  }

  const periodDays = Clock.diffInDays(period.end, period.start) + 1;
  const profiles = knownCustomers.map(customer => buildProfile(customer,
    purchasesByCustomer.get(customer.id) ?? [], invoicesByCustomer.get(customer.id) ?? [], period, periodDays));
  const active = profiles.filter(profile => profile.purchaseCount > 0);
  const totalPurchases = active.reduce((count, profile) => count + profile.purchaseCount, 0);
  const valuedPurchases = active.reduce((count, profile) => count + profile.valuedPurchases, 0);
  const recordedSales = active.reduce((amount, profile) => amount + Math.round(profile.sales * 100), 0) / 100;
  return {
    ...base, profiles, totalCustomers: knownCustomers.length, activeCustomers: active.length,
    newCustomers: active.filter(profile => profile.firstPurchase && inPeriod(profile.firstPurchase, period)).length,
    repeatCustomers: active.filter(profile => profile.purchaseCount >= 2).length,
    customersWithOverdue: profiles.filter(profile => profile.overdueCount > 0).length,
    recordedSales, averageOrderValue: valuedPurchases ? recordedSales / valuedPurchases : null,
    purchasesPerActiveCustomer: active.length ? totalPurchases / active.length : null,
    missingPurchaseAmounts: totalPurchases - valuedPurchases, excludedPurchases, unlinkedInvoices
  };
}
