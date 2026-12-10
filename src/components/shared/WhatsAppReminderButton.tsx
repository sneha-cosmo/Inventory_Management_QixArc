import React, { useMemo } from 'react';
import { MessageCircle } from 'lucide-react';
import { Customer, Invoice, Payment, SalesOrder, Staff } from '../../types';
import { LOCALES, Language } from '../../locales';
import { Clock as AppClock } from '../../rules/clock';
import { invoiceView } from '../../rules/derived';
import {
  formatReminderInr,
  prepareCustomerPaymentReminder
} from '../../rules/paymentReminder';
import { useActionGate } from '../../hooks/useInventoryStore';

export interface WhatsAppReminderButtonProps {
  customerId: string;
  invoiceIds: string[];
  label?: string;
  customer?: Customer;
  invoices: Invoice[];
  salesOrders: SalesOrder[];
  payments: Payment[];
  now?: Date;
  currentUser?: Staff;
  language?: Language;
  businessName?: string;
  onOpenPaymentReminder?: (
    customerId: string,
    invoiceIds: string[]
  ) => { url: string } | null;
  className?: string;
}

/**
 * Shared WhatsApp payment reminder action for overdue sales invoices.
 *
 * - Renders an accessible <a href="https://wa.me/..." target="_blank" rel="noopener noreferrer">
 *   when enabled (never calls window.open).
 * - Renders a disabled <button> with an explanatory tooltip when the user lacks permission,
 *   the customer has no valid phone number, or no overdue sales invoices qualify.
 * - Always marked data-no-print and print:hidden so it never appears on printed or PDF documents.
 */
export function WhatsAppReminderButton({
  customerId,
  invoiceIds,
  label,
  customer,
  invoices,
  salesOrders,
  payments,
  now,
  currentUser,
  language = 'en',
  businessName,
  onOpenPaymentReminder,
  className = ''
}: WhatsAppReminderButtonProps) {
  const gate = useActionGate(currentUser, 'openPaymentReminder', language);
  const t = LOCALES[language];
  const buttonLabel = label || t.whatsappReminderLabel;

  const prepared = useMemo(() => {
    const effectiveNow = now ?? AppClock.getCurrentDate();
    const viewById = new Map(
      invoices.map(inv => [inv.id, invoiceView(inv, payments, effectiveNow)] as const)
    );
    return prepareCustomerPaymentReminder({
      customerId,
      customerName: customer?.name ?? '',
      customerContact: customer?.contact,
      invoiceIds,
      invoices,
      salesOrders,
      getInvoiceView: id => viewById.get(id),
      formatDueDate: dueDate => AppClock.formatDisplayDate(dueDate),
      language,
      businessName,
      formatMoney: formatReminderInr
    });
  }, [
    customerId,
    customer?.name,
    customer?.contact,
    invoiceIds,
    invoices,
    salesOrders,
    payments,
    now,
    language,
    businessName
  ]);

  let disabledReason: string | null = null;
  if (!gate.allowed) {
    disabledReason = gate.reason;
  } else if (prepared.overdueInvoiceIds.length === 0) {
    disabledReason = t.whatsappReminderNothingOverdue;
  } else if (!prepared.normalizedPhone || !prepared.url) {
    disabledReason = t.whatsappReminderNoPhone;
  }

  const baseClasses =
    'inline-flex items-center justify-center gap-2 h-10 px-3 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors';

  if (disabledReason || !prepared.url) {
    return (
      <span data-no-print className={`inline-flex print:hidden ${className}`}>
        <button
          type="button"
          disabled
          title={disabledReason || t.whatsappReminderNoPhone}
          aria-label={buttonLabel}
          className={`${baseClasses} w-full bg-slate-100 text-slate-400 border border-slate-200 cursor-not-allowed opacity-70`}
        >
          <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{buttonLabel}</span>
        </button>
      </span>
    );
  }

  const handleClick = (event: React.MouseEvent<HTMLAnchorElement>) => {
    if (onOpenPaymentReminder) {
      const result = onOpenPaymentReminder(customerId, prepared.overdueInvoiceIds);
      if (!result) {
        event.preventDefault();
      }
    }
  };

  return (
    <span data-no-print className={`inline-flex print:hidden ${className}`}>
      <a
        href={prepared.url}
        target="_blank"
        rel="noopener noreferrer"
        title={t.whatsappReminderHint}
        aria-label={buttonLabel}
        onClick={handleClick}
        className={`${baseClasses} w-full bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/40`}
      >
        <MessageCircle className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span>{buttonLabel}</span>
      </a>
    </span>
  );
}
