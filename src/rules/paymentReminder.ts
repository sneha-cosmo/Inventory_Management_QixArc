/**
 * Pure rules for WhatsApp payment reminders on overdue sales invoices.
 *
 * Design guarantees:
 * - Zero React, zero Date/Clock calls, zero store or network dependencies.
 * - Produces wa.me deep-links opened by the user; the app never sends messages
 *   directly and never claims delivery.
 */

export type ReminderLanguage = 'en' | 'ta';

export const MAX_REMINDER_LINES = 5;

export interface ReminderLine {
  invoiceNumber: string;
  dueDateDisplay: string;
  balance: number;
  daysOverdue: number;
}

export interface BuildReminderMessageParams {
  language: ReminderLanguage;
  customerName: string;
  businessName?: string;
  lines: readonly ReminderLine[];
  formatMoney: (amount: number) => string;
}

export interface OverdueInvoiceCandidate {
  id: string;
  orderId: string;
  orderType: 'sales' | 'purchase';
  dueDate: string;
}

export interface DerivedInvoiceStatusView {
  status: string;
  balance: number;
  daysOverdue: number;
}

export interface PrepareCustomerPaymentReminderParams {
  customerId: string;
  customerName: string;
  customerContact: string | undefined | null;
  invoiceIds: readonly string[];
  invoices: readonly OverdueInvoiceCandidate[];
  salesOrders: readonly { id: string; customerId: string }[];
  getInvoiceView: (invoiceId: string) => DerivedInvoiceStatusView | undefined;
  formatDueDate: (dueDate: string) => string;
  language: ReminderLanguage;
  businessName?: string;
  formatMoney?: (amount: number) => string;
}

export interface PreparedPaymentReminder {
  normalizedPhone: string | null;
  overdueInvoiceIds: string[];
  lines: ReminderLine[];
  totalBalance: number;
  message: string | null;
  url: string | null;
}

/**
 * Default INR money formatter matching invoice displays (e.g. ₹14,425 or ₹14,425.50).
 */
export function formatReminderInr(amount: number): string {
  const safe = Number.isFinite(amount) ? Math.round(amount * 100) / 100 : 0;
  const hasPaise = Math.abs(safe - Math.round(safe)) > 0.001;
  return `₹${safe.toLocaleString('en-IN', {
    minimumFractionDigits: hasPaise ? 2 : 0,
    maximumFractionDigits: 2
  })}`;
}

/**
 * Normalizes Indian mobile phone numbers into wa.me international digits ("91XXXXXXXXXX").
 *
 * Accepts:
 * - 10-digit Indian mobile starting with 6-9 (with spaces/dashes/parens/dots)
 * - Leading 0 + 10-digit Indian mobile
 * - +91 / 91 / 0091 + 10-digit Indian mobile starting with 6-9
 *
 * Returns null for empty, malformed, too short/long, or non-[6-9] local mobile numbers.
 */
export function normalizeWhatsAppNumber(raw: string | undefined | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Strip common visual separators first, then a single optional leading '+'
  const withoutSeparators = trimmed.replace(/[\s\-().]/g, '');
  const compact = withoutSeparators.startsWith('+')
    ? withoutSeparators.slice(1)
    : withoutSeparators;

  if (!/^\d+$/.test(compact)) return null;

  const digits = compact.startsWith('00') ? compact.slice(2) : compact;

  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `91${digits}`;
  }

  if (digits.length === 11 && digits.startsWith('0') && /^[6-9]\d{9}$/.test(digits.slice(1))) {
    return `91${digits.slice(1)}`;
  }

  if (digits.length === 12 && digits.startsWith('91') && /^[6-9]\d{9}$/.test(digits.slice(2))) {
    return digits;
  }

  return null;
}

/**
 * Builds a polite, concise English or Tamil payment reminder message for one or more overdue invoices.
 *
 * - Never formats currency internally; always delegates to `formatMoney`.
 * - Caps itemized bullet lines at `MAX_REMINDER_LINES` (5), sorted by most overdue first,
 *   while TOTAL always sums every overdue line passed in.
 */
export function buildReminderMessage(params: BuildReminderMessageParams): string {
  const { language, customerName, businessName, lines, formatMoney } = params;
  if (lines.length === 0) return '';

  const safeCustomer =
    customerName.trim() || (language === 'ta' ? 'வாடிக்கையாளர்' : 'Customer');
  const safeBusiness = businessName?.trim() || '';

  if (lines.length === 1) {
    const line = lines[0];
    const days = Math.max(1, Math.round(line.daysOverdue));
    const formattedBalance = formatMoney(line.balance);

    if (language === 'ta') {
      const fromPrefix = safeBusiness ? `${safeBusiness} - ` : '';
      const dayWord = days === 1 ? 'நாள்' : 'நாட்கள்';
      return [
        `வணக்கம் ${safeCustomer},`,
        '',
        `${fromPrefix}அன்பான நினைவூட்டல்: விலைப்பட்டியல் ${line.invoiceNumber} (கெடு தேதி ${line.dueDateDisplay}) நிலுவைத் தொகை ${formattedBalance} (${days} ${dayWord} தாமதம்) செலுத்த வேண்டியுள்ளது.`,
        '',
        'விரைவில் செலுத்துமாறு கேட்டுக்கொள்கிறோம். நன்றி.'
      ].join('\n');
    }

    const fromPart = safeBusiness ? ` from ${safeBusiness}` : '';
    const dayWord = days === 1 ? 'day' : 'days';
    return [
      `Hello ${safeCustomer},`,
      '',
      `Gentle payment reminder${fromPart}: Invoice ${line.invoiceNumber} (due ${line.dueDateDisplay}) has a balance of ${formattedBalance} (${days} ${dayWord} overdue).`,
      '',
      'Please arrange payment at your convenience. Thank you.'
    ].join('\n');
  }

  // Sort stably by daysOverdue descending so the most overdue invoices are always listed first
  const sorted = lines
    .map((line, index) => ({ line, index }))
    .sort((a, b) => {
      if (b.line.daysOverdue !== a.line.daysOverdue) {
        return b.line.daysOverdue - a.line.daysOverdue;
      }
      return a.index - b.index;
    })
    .map(entry => entry.line);

  const visibleLines = sorted.slice(0, MAX_REMINDER_LINES);
  const overflowCount = sorted.length - visibleLines.length;
  const totalAmount = lines.reduce((sum, line) => sum + line.balance, 0);
  const formattedTotal = formatMoney(totalAmount);

  if (language === 'ta') {
    const header = safeBusiness
      ? `${safeBusiness} - நிலுவை விலைப்பட்டியல்கள்:`
      : 'நிலுவை விலைப்பட்டியல்கள்:';
    const bullets = visibleLines.map(line => {
      const days = Math.max(1, Math.round(line.daysOverdue));
      return `• ${line.invoiceNumber} - ${formatMoney(line.balance)} (${days} நாள் தாமதம்)`;
    });
    const bodyLines = [
      `வணக்கம் ${safeCustomer},`,
      '',
      header,
      ...bullets
    ];
    if (overflowCount > 0) {
      bodyLines.push(`மற்றும் ${overflowCount} மேலும்`);
    }
    bodyLines.push(`மொத்தம்: ${formattedTotal}`);
    bodyLines.push('');
    bodyLines.push('விரைவில் செலுத்தவும். நன்றி.');
    return bodyLines.join('\n');
  }

  const fromPart = safeBusiness ? ` from ${safeBusiness}` : '';
  const bullets = visibleLines.map(line => {
    const days = Math.max(1, Math.round(line.daysOverdue));
    const dayWord = days === 1 ? 'day' : 'days';
    return `• ${line.invoiceNumber} - ${formatMoney(line.balance)} (${days} ${dayWord} overdue)`;
  });
  const bodyLines = [
    `Hello ${safeCustomer},`,
    '',
    `Gentle payment reminder${fromPart} for overdue invoices:`,
    ...bullets
  ];
  if (overflowCount > 0) {
    bodyLines.push(`and ${overflowCount} more`);
  }
  bodyLines.push(`TOTAL: ${formattedTotal}`);
  bodyLines.push('');
  bodyLines.push('Please arrange payment at your convenience. Thank you.');
  return bodyLines.join('\n');
}

/**
 * Builds the https://wa.me/<number>?text=<encoded> deep-link URL.
 */
export function buildWhatsAppUrl(normalizedNumber: string, message: string): string {
  return `https://wa.me/${normalizedNumber}?text=${encodeURIComponent(message)}`;
}

/**
 * Pure selector/builder shared by UI previews and the store handler so both always
 * evaluate the exact same overdue sales invoice eligibility and URL payload.
 */
export function prepareCustomerPaymentReminder(
  params: PrepareCustomerPaymentReminderParams
): PreparedPaymentReminder {
  const {
    customerId,
    customerName,
    customerContact,
    invoiceIds,
    invoices,
    salesOrders,
    getInvoiceView,
    formatDueDate,
    language,
    businessName,
    formatMoney = formatReminderInr
  } = params;

  const normalizedPhone = normalizeWhatsAppNumber(customerContact);
  const invoiceMap = new Map(invoices.map(inv => [inv.id, inv] as const));
  const orderCustomerMap = new Map(salesOrders.map(so => [so.id, so.customerId] as const));

  const seen = new Set<string>();
  const overdueInvoiceIds: string[] = [];
  const lines: ReminderLine[] = [];

  for (const rawId of invoiceIds) {
    if (seen.has(rawId)) continue;
    seen.add(rawId);

    const invoice = invoiceMap.get(rawId);
    if (!invoice) continue;
    if (invoice.orderType !== 'sales') continue;
    if (orderCustomerMap.get(invoice.orderId) !== customerId) continue;

    const view = getInvoiceView(invoice.id);
    if (!view || view.status !== 'overdue' || view.balance <= 0) continue;

    overdueInvoiceIds.push(invoice.id);
    lines.push({
      invoiceNumber: invoice.id,
      dueDateDisplay: formatDueDate(invoice.dueDate),
      balance: view.balance,
      daysOverdue: view.daysOverdue
    });
  }

  const totalBalance = lines.reduce((sum, l) => sum + l.balance, 0);

  if (!normalizedPhone || lines.length === 0) {
    return {
      normalizedPhone,
      overdueInvoiceIds,
      lines,
      totalBalance,
      message: null,
      url: null
    };
  }

  const message = buildReminderMessage({
    language,
    customerName,
    businessName,
    lines,
    formatMoney
  });

  return {
    normalizedPhone,
    overdueInvoiceIds,
    lines,
    totalBalance,
    message,
    url: buildWhatsAppUrl(normalizedPhone, message)
  };
}
