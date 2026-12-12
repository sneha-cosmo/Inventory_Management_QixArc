import { projectSalesReturnBalance } from '../features/salesReturns/salesReturns';
import { rupeeToPaise } from '../features/salesReturns/salesReturnMoney';
import { normalizePostingRecords } from '../persistence/postingRecords';
import type { PersistedStoreData } from '../persistence/snapshot';
import { invoiceView, type DerivedInvoiceView } from '../rules/derived';
import { computeInvoiceStatus } from '../rules/invoice';
import { Clock } from '../rules/clock';
import { projectSupplierReturnBalance } from '../rules/purchaseReturns';
import type { Invoice, Payment } from '../types';

export interface WorkspaceInvoiceView extends DerivedInvoiceView {
  creditedAmount: number;
  refundedAmount: number;
  paymentBlocked: boolean;
}
export type InvoiceDisplayView = (invoice: Invoice) => WorkspaceInvoiceView;

/** Keep source invoices immutable. Move only the outstanding balance and its derived state. */
export function workspaceInvoiceView(data: PersistedStoreData, invoice: Invoice, now: Date): WorkspaceInvoiceView {
  const base = invoiceView(invoice, data.payments, now);
  const noCredits = { ...base, creditedAmount: 0, refundedAmount: 0, paymentBlocked: false };
  const history = normalizePostingRecords(data);
  const hasHistory = invoice.orderType === 'sales'
    ? history.creditNotes.some(note => note.invoiceId === invoice.id) || history.customerRefunds.some(row => row.invoiceId === invoice.id)
    : history.supplierCredits.some(row => row.invoiceId === invoice.id);
  if (!hasHistory) return noCredits;
  try {
    const projection = invoice.orderType === 'sales'
      ? projectSalesReturnBalance(data, invoice.id)
      : projectSupplierReturnBalance(data, history, invoice.id);
    const balance = projection.outstandingPaise / 100;
    const paid = projection.paidPaise / 100;
    const creditedAmount = projection.creditedPaise / 100;
    const status = !balance ? 'paid' : computeInvoiceStatus(invoice.totalAmount - creditedAmount, paid, invoice.dueDate, invoice.status, now);
    return { status, paidAmount: paid, balance, daysOverdue: status === 'overdue' ? Math.max(0, -Clock.diffInDays(invoice.dueDate, now)) : 0,
      partiallyPaid: paid > 0 && balance > 0, creditedAmount, refundedAmount: projection.refundedPaise / 100, paymentBlocked: false };
  } catch {
    return { ...noCredits, paymentBlocked: true };
  }
}

export function workspacePaymentAllowed(data: PersistedStoreData, payment: Payment, now: Date) {
  const invoices = data.invoices.filter(invoice => invoice.id === payment.invoiceId);
  if (invoices.length !== 1) return false;
  const view = workspaceInvoiceView(data, invoices[0], now);
  if (view.paymentBlocked || view.status === 'void' || view.status === 'draft' || !Number.isFinite(payment.amount) || payment.amount <= 0) return false;
  try {
    const amount = rupeeToPaise(payment.amount, 'Payment amount');
    return amount > 0 && amount / 100 === payment.amount && amount <= rupeeToPaise(view.balance, 'Available balance');
  } catch {
    return false;
  }
}
