import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, it, expect } from 'vitest';
import {
  MAX_REMINDER_LINES,
  ReminderLine,
  buildReminderMessage,
  buildWhatsAppUrl,
  formatReminderInr,
  normalizeWhatsAppNumber,
  prepareCustomerPaymentReminder
} from '../src/rules/paymentReminder';
import {
  evaluateActionGate,
  getRoleDefaultSwitches,
  guardAction
} from '../src/rules/permissions';
import { Clock } from '../src/rules/clock';
import { invoiceView } from '../src/rules/derived';
import { WhatsAppReminderButton } from '../src/components/shared/WhatsAppReminderButton';
import { useInventoryStore } from '../src/hooks/useInventoryStore';
import { LOCALES } from '../src/locales';
import type { Customer, Invoice, Payment, SalesOrder, Staff } from '../src/types';

function makeStaff(role: Staff['role']): Staff {
  return {
    id: `STF-${role.toUpperCase()}`,
    name: `Test ${role}`,
    email: `${role}@example.com`,
    role,
    permissions: getRoleDefaultSwitches(role) as Staff['permissions']
  };
}

function makeCustomer(overrides: Partial<Customer> = {}): Customer {
  return {
    id: 'cust-1',
    name: 'Elite Apparels',
    contact: '+91 98765 43210',
    email: 'billing@eliteapparels.in',
    address: 'Mumbai',
    ...overrides
  };
}

function makeSalesOrder(overrides: Partial<SalesOrder> = {}): SalesOrder {
  const todayStr = Clock.formatDate(Clock.getCurrentDate());
  return {
    id: 'SO-100',
    customerId: 'cust-1',
    customerName: 'Elite Apparels',
    date: todayStr,
    status: 'delivered',
    items: [{ itemId: 'item-1', quantity: 10, rate: 1000 }],
    totalAmount: 10000,
    ...overrides
  };
}

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  const now = Clock.getCurrentDate();
  const issuedStr = Clock.formatDate(Clock.offsetDays(-20, now));
  const dueStr = Clock.formatDate(Clock.offsetDays(-5, now));
  return {
    id: 'INV-100',
    orderId: 'SO-100',
    orderType: 'sales',
    date: issuedStr,
    dueDate: dueStr,
    totalAmount: 20000,
    paidAmount: 0,
    status: 'unpaid',
    ...overrides
  };
}

describe('WhatsApp Payment Reminder Pure Rules (src/rules/paymentReminder.ts)', () => {
  it('normalizes valid Indian mobile phone formats to 91XXXXXXXXXX', () => {
    expect(normalizeWhatsAppNumber('98765 43210')).toBe('919876543210');
    expect(normalizeWhatsAppNumber('+91 98765-43210')).toBe('919876543210');
    expect(normalizeWhatsAppNumber('09876543210')).toBe('919876543210');
    expect(normalizeWhatsAppNumber('0091 9876543210')).toBe('919876543210');
    expect(normalizeWhatsAppNumber('919876543210')).toBe('919876543210');
    expect(normalizeWhatsAppNumber('(+91) 60000.12345')).toBe('916000012345');
  });

  it('rejects invalid, short, non-6-to-9, empty, and undefined phone numbers', () => {
    expect(normalizeWhatsAppNumber('12345')).toBeNull();
    expect(normalizeWhatsAppNumber('5876543210')).toBeNull();
    expect(normalizeWhatsAppNumber('+91 5876543210')).toBeNull();
    expect(normalizeWhatsAppNumber('05876543210')).toBeNull();
    expect(normalizeWhatsAppNumber('9876543210123')).toBeNull();
    expect(normalizeWhatsAppNumber('abc9876543210')).toBeNull();
    expect(normalizeWhatsAppNumber('')).toBeNull();
    expect(normalizeWhatsAppNumber('   ')).toBeNull();
    expect(normalizeWhatsAppNumber(undefined)).toBeNull();
    expect(normalizeWhatsAppNumber(null)).toBeNull();
  });

  it('builds a polite single-invoice English message using only the provided formatMoney callback', () => {
    const formattedCalls: number[] = [];
    const customFormatMoney = (amount: number) => {
      formattedCalls.push(amount);
      return `AMT[${amount}]`;
    };

    const msg = buildReminderMessage({
      language: 'en',
      customerName: 'Elite Apparels',
      businessName: 'InvPredict Textiles',
      lines: [
        {
          invoiceNumber: 'INV-002',
          dueDateDisplay: 'due-date-text',
          balance: 14425,
          daysOverdue: 4
        }
      ],
      formatMoney: customFormatMoney
    });

    expect(formattedCalls).toEqual([14425]);
    expect(msg).toContain('Elite Apparels');
    expect(msg).toContain('InvPredict Textiles');
    expect(msg).toContain('INV-002');
    expect(msg).toContain('due-date-text');
    expect(msg).toContain('AMT[14425]');
    expect(msg).toContain('4 days overdue');
    expect(msg.toLowerCase()).not.toContain('sent');
    expect(msg.toLowerCase()).not.toContain('delivered');
    expect(msg.toLowerCase()).not.toContain('legal');
  });

  it('builds a 3-invoice message listing every invoice and exact TOTAL', () => {
    const lines: ReminderLine[] = [
      { invoiceNumber: 'INV-101', dueDateDisplay: 'due-date-text', balance: 5000, daysOverdue: 3 },
      { invoiceNumber: 'INV-102', dueDateDisplay: 'due-date-text', balance: 12500, daysOverdue: 12 },
      { invoiceNumber: 'INV-103', dueDateDisplay: 'due-date-text', balance: 7500, daysOverdue: 7 }
    ];

    const msg = buildReminderMessage({
      language: 'en',
      customerName: 'Global Textiles',
      businessName: 'InvPredict',
      lines,
      formatMoney: formatReminderInr
    });

    expect(msg).toContain('INV-101');
    expect(msg).toContain('INV-102');
    expect(msg).toContain('INV-103');
    expect(msg).toContain('TOTAL: ₹25,000');
    expect(msg).not.toContain('more');
  });

  it('caps 8 overdue invoices at top 5 most overdue, adds "and 3 more", sums all 8 in TOTAL, and keeps URL < 1800 chars', () => {
    expect(MAX_REMINDER_LINES).toBe(5);
    const lines: ReminderLine[] = [
      { invoiceNumber: 'INV-A', dueDateDisplay: 'due-date-text', balance: 1000, daysOverdue: 2 },
      { invoiceNumber: 'INV-B', dueDateDisplay: 'due-date-text', balance: 2000, daysOverdue: 45 },
      { invoiceNumber: 'INV-C', dueDateDisplay: 'due-date-text', balance: 3000, daysOverdue: 10 },
      { invoiceNumber: 'INV-D', dueDateDisplay: 'due-date-text', balance: 4000, daysOverdue: 30 },
      { invoiceNumber: 'INV-E', dueDateDisplay: 'due-date-text', balance: 5000, daysOverdue: 5 },
      { invoiceNumber: 'INV-F', dueDateDisplay: 'due-date-text', balance: 6000, daysOverdue: 60 },
      { invoiceNumber: 'INV-G', dueDateDisplay: 'due-date-text', balance: 7000, daysOverdue: 20 },
      { invoiceNumber: 'INV-H', dueDateDisplay: 'due-date-text', balance: 8000, daysOverdue: 15 }
    ];
    // Total = 1000+2000+3000+4000+5000+6000+7000+8000 = 36000
    // Top 5 most overdue: INV-F (60), INV-B (45), INV-D (30), INV-G (20), INV-H (15)
    // Excluded from bullets: INV-C (10), INV-E (5), INV-A (2)

    const enMsg = buildReminderMessage({
      language: 'en',
      customerName: 'Karnat Apparel Hub',
      businessName: 'InvPredict Supply',
      lines,
      formatMoney: formatReminderInr
    });

    expect(enMsg).toContain('INV-F');
    expect(enMsg).toContain('INV-B');
    expect(enMsg).toContain('INV-D');
    expect(enMsg).toContain('INV-G');
    expect(enMsg).toContain('INV-H');
    expect(enMsg).not.toContain('INV-C');
    expect(enMsg).not.toContain('INV-E');
    expect(enMsg).not.toContain('INV-A');
    expect(enMsg).toContain('and 3 more');
    expect(enMsg).toContain('TOTAL: ₹36,000');

    const enUrl = buildWhatsAppUrl('919876543210', enMsg);
    expect(enUrl.length).toBeLessThan(1800);

    const taMsg = buildReminderMessage({
      language: 'ta',
      customerName: 'Karnat Apparel Hub',
      businessName: 'InvPredict Supply',
      lines,
      formatMoney: formatReminderInr
    });

    expect(taMsg).toContain('INV-F');
    expect(taMsg).toContain('மற்றும் 3 மேலும்');
    expect(taMsg).toContain('மொத்தம்: ₹36,000');
    const taUrl = buildWhatsAppUrl('919876543210', taMsg);
    expect(taUrl.length).toBeLessThan(1800);
  });

  it('produces Tamil output with Tamil script, invoice number, and clean URL round-trip', () => {
    const msg = buildReminderMessage({
      language: 'ta',
      customerName: 'எலைட் ஆடைகள்',
      businessName: 'InvPredict',
      lines: [
        {
          invoiceNumber: 'INV-002',
          dueDateDisplay: 'due-date-text',
          balance: 14425,
          daysOverdue: 6
        }
      ],
      formatMoney: formatReminderInr
    });

    expect(msg).toContain('வணக்கம்');
    expect(msg).toContain('INV-002');
    expect(msg).toContain('₹14,425');
    expect(msg).toContain('due-date-text');

    const url = buildWhatsAppUrl('919876543210', msg);
    expect(url.startsWith('https://wa.me/919876543210?text=')).toBe(true);
    const decoded = decodeURIComponent(url.slice('https://wa.me/919876543210?text='.length));
    expect(decoded).toBe(msg);
  });

  it('uses remaining balance for partially paid overdue sales invoices and excludes purchase/non-overdue/other-customer invoices', () => {
    const now = Clock.getCurrentDate();
    const salesOrders: SalesOrder[] = [
      makeSalesOrder({ id: 'SO-1', customerId: 'cust-1' }),
      makeSalesOrder({ id: 'SO-2', customerId: 'cust-1' }),
      makeSalesOrder({ id: 'SO-OTHER', customerId: 'cust-2' })
    ];
    const invoices: Invoice[] = [
      // Partially paid & overdue sales invoice: total 20000, paid 5575 -> remaining 14425
      makeInvoice({
        id: 'INV-PARTIAL-OVERDUE',
        orderId: 'SO-1',
        orderType: 'sales',
        dueDate: Clock.formatDate(Clock.offsetDays(-4, now)),
        totalAmount: 20000,
        paidAmount: 5575,
        status: 'partial'
      }),
      // Future due date (not overdue)
      makeInvoice({
        id: 'INV-NOT-DUE',
        orderId: 'SO-2',
        orderType: 'sales',
        dueDate: Clock.formatDate(Clock.offsetDays(10, now)),
        totalAmount: 9000,
        paidAmount: 0,
        status: 'unpaid'
      }),
      // Purchase invoice (must never be included)
      makeInvoice({
        id: 'INV-PURCHASE',
        orderId: 'SO-1',
        orderType: 'purchase',
        dueDate: Clock.formatDate(Clock.offsetDays(-10, now)),
        totalAmount: 50000,
        paidAmount: 0,
        status: 'unpaid'
      }),
      // Another customer's overdue sales invoice
      makeInvoice({
        id: 'INV-OTHER-CUST',
        orderId: 'SO-OTHER',
        orderType: 'sales',
        dueDate: Clock.formatDate(Clock.offsetDays(-8, now)),
        totalAmount: 8000,
        paidAmount: 0,
        status: 'unpaid'
      })
    ];
    const payments: Payment[] = [
      {
        id: 'PAY-1',
        invoiceId: 'INV-PARTIAL-OVERDUE',
        amount: 5575,
        date: Clock.formatDate(Clock.offsetDays(-6, now)),
        method: 'bank_transfer'
      }
    ];

    const prepared = prepareCustomerPaymentReminder({
      customerId: 'cust-1',
      customerName: 'Elite Apparels',
      customerContact: '+91 98765 43210',
      invoiceIds: [
        'INV-PARTIAL-OVERDUE',
        'INV-PARTIAL-OVERDUE',
        'INV-NOT-DUE',
        'INV-PURCHASE',
        'INV-OTHER-CUST'
      ],
      invoices,
      salesOrders,
      getInvoiceView: id => {
        const inv = invoices.find(i => i.id === id);
        return inv ? invoiceView(inv, payments, now) : undefined;
      },
      formatDueDate: () => 'due-date-text',
      language: 'en',
      businessName: 'InvPredict'
    });

    expect(prepared.overdueInvoiceIds).toEqual(['INV-PARTIAL-OVERDUE']);
    expect(prepared.totalBalance).toBe(14425);
    expect(prepared.message).toContain('₹14,425');
    expect(prepared.message).not.toContain('₹20,000');
    expect(prepared.url?.startsWith('https://wa.me/919876543210?text=')).toBe(true);
  });
});

describe('WhatsApp Payment Reminder Permissions, UI Component & Store Handler', () => {
  it('allows admin and billing_clerk, and denies inventory_manager, production_supervisor, and viewer', () => {
    const allowedRoles: Staff['role'][] = ['admin', 'billing_clerk'];
    const deniedRoles: Staff['role'][] = ['inventory_manager', 'production_supervisor', 'viewer'];

    for (const role of allowedRoles) {
      const user = makeStaff(role);
      expect(evaluateActionGate(user, 'openPaymentReminder', 'en').allowed).toBe(true);
      const audits: string[] = [];
      expect(
        guardAction({
          user,
          action: 'openPaymentReminder',
          addAuditLog: action => audits.push(action)
        })
      ).toBe(true);
      expect(audits).toEqual([]);
    }

    for (const role of deniedRoles) {
      const user = makeStaff(role);
      const gate = evaluateActionGate(user, 'openPaymentReminder', 'en');
      expect(gate.allowed).toBe(false);
      expect(gate.reason.length).toBeGreaterThan(0);

      const audits: Array<{ action: string; entityType: string; details: string }> = [];
      expect(
        guardAction({
          user,
          action: 'openPaymentReminder',
          addAuditLog: (action, entityType, _entityId, details) => {
            audits.push({ action, entityType, details });
          }
        })
      ).toBe(false);
      expect(audits).toHaveLength(1);
      expect(audits[0].action).toBe('Permission denied');
      expect(audits[0].entityType).toBe('Security');
      expect(audits[0].details).toContain('openPaymentReminder');
    }
  });

  it('renders enabled <a target="_blank" rel="noopener noreferrer"> in data-no-print and disabled <button> with tooltips when blocked', () => {
    const now = Clock.getCurrentDate();
    const customer = makeCustomer();
    const salesOrders = [makeSalesOrder({ id: 'SO-1', customerId: customer.id })];
    const invoices = [
      makeInvoice({
        id: 'INV-OVERDUE-1',
        orderId: 'SO-1',
        orderType: 'sales',
        dueDate: Clock.formatDate(Clock.offsetDays(-7, now)),
        totalAmount: 15000,
        paidAmount: 0
      })
    ];

    // 1. Enabled anchor for billing_clerk (EN)
    const enabledHtml = renderToStaticMarkup(
      React.createElement(WhatsAppReminderButton, {
        customerId: customer.id,
        invoiceIds: ['INV-OVERDUE-1'],
        customer,
        invoices,
        salesOrders,
        payments: [],
        now,
        currentUser: makeStaff('billing_clerk'),
        language: 'en',
        businessName: 'InvPredict'
      })
    );
    expect(enabledHtml).toContain('data-no-print');
    expect(enabledHtml).toContain('<a ');
    expect(enabledHtml).toContain('href="https://wa.me/919876543210?text=');
    expect(enabledHtml).toContain('target="_blank"');
    expect(enabledHtml).toContain('rel="noopener noreferrer"');
    expect(enabledHtml).toContain(LOCALES.en.whatsappReminderLabel);
    expect(enabledHtml).toContain('h-10');

    // 2. Enabled anchor in Tamil
    const tamilHtml = renderToStaticMarkup(
      React.createElement(WhatsAppReminderButton, {
        customerId: customer.id,
        invoiceIds: ['INV-OVERDUE-1'],
        customer,
        invoices,
        salesOrders,
        payments: [],
        now,
        currentUser: makeStaff('admin'),
        language: 'ta',
        businessName: 'InvPredict'
      })
    );
    expect(tamilHtml).toContain('<a ');
    expect(tamilHtml).toContain(LOCALES.ta.whatsappReminderLabel);

    // 3. Disabled button when phone number is missing
    const noPhoneHtml = renderToStaticMarkup(
      React.createElement(WhatsAppReminderButton, {
        customerId: customer.id,
        invoiceIds: ['INV-OVERDUE-1'],
        customer: makeCustomer({ contact: '' }),
        invoices,
        salesOrders,
        payments: [],
        now,
        currentUser: makeStaff('admin'),
        language: 'en'
      })
    );
    expect(noPhoneHtml).toContain('<button');
    expect(noPhoneHtml).toContain('disabled=""');
    expect(noPhoneHtml).toContain('Add the customer&#x27;s phone number to send a reminder');
    expect(noPhoneHtml).not.toContain('href="https://wa.me/');

    // 4. Disabled button when role is viewer (no recordPayment permission)
    const viewerHtml = renderToStaticMarkup(
      React.createElement(WhatsAppReminderButton, {
        customerId: customer.id,
        invoiceIds: ['INV-OVERDUE-1'],
        customer,
        invoices,
        salesOrders,
        payments: [],
        now,
        currentUser: makeStaff('viewer'),
        language: 'en'
      })
    );
    expect(viewerHtml).toContain('<button');
    expect(viewerHtml).toContain('disabled=""');
    expect(viewerHtml).not.toContain('href="https://wa.me/');
  });

  it('store handleOpenPaymentReminder returns a valid wa.me URL for overdue sales invoices and null for non-overdue/unknown', () => {
    let capturedStore: ReturnType<typeof useInventoryStore> | null = null;
    function Harness() {
      capturedStore = useInventoryStore();
      return null;
    }
    renderToStaticMarkup(React.createElement(Harness));
    expect(capturedStore).not.toBeNull();
    const store = capturedStore!;

    // Find an overdue sales invoice from seed data
    const overdueSalesInv = store.invoices.find(inv => {
      if (inv.orderType !== 'sales') return false;
      const view = invoiceView(inv, store.payments, store.now);
      return view.status === 'overdue' && view.balance > 0;
    });
    expect(overdueSalesInv).toBeDefined();
    const linkedSo = store.salesOrders.find(so => so.id === overdueSalesInv!.orderId);
    expect(linkedSo).toBeDefined();

    const beforeInvoices = JSON.stringify(store.invoices);
    const beforePayments = JSON.stringify(store.payments);
    const beforeInventory = JSON.stringify(store.inventory);
    const beforeNotifications = JSON.stringify(store.notifications);

    const result = store.handleOpenPaymentReminder(linkedSo!.customerId, [overdueSalesInv!.id]);
    expect(result).not.toBeNull();
    expect(result!.url.startsWith('https://wa.me/91')).toBe(true);
    const decoded = decodeURIComponent(result!.url.split('?text=')[1]);
    expect(decoded).toContain(overdueSalesInv!.id);

    // Non-overdue / unknown invoice returns null
    expect(store.handleOpenPaymentReminder(linkedSo!.customerId, ['INV-DOES-NOT-EXIST'])).toBeNull();
    expect(store.handleOpenPaymentReminder('cust-unknown', [overdueSalesInv!.id])).toBeNull();

    // Existing business state snapshots remain untouched
    expect(JSON.stringify(store.invoices)).toBe(beforeInvoices);
    expect(JSON.stringify(store.payments)).toBe(beforePayments);
    expect(JSON.stringify(store.inventory)).toBe(beforeInventory);
    expect(JSON.stringify(store.notifications)).toBe(beforeNotifications);
  });
});
