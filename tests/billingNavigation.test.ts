import { createElement, type ComponentProps } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  INITIAL_CUSTOMERS, INITIAL_INVENTORY, INITIAL_INVOICES, INITIAL_PAYMENTS,
  INITIAL_PURCHASE_ORDERS, INITIAL_SALES_ORDERS, INITIAL_SUPPLIERS, INITIAL_WAREHOUSES
} from '../src/constants';
import { LOCALES } from '../src/locales';
import { itemForLegacyTab, resolveNavigation, visibleNavigation } from '../src/navigation/navigation';
import BillingPage from '../src/pages/Billing';
import type { Staff } from '../src/types';

const admin: Staff = { id: 'billing-admin', name: 'Admin', email: 'admin@example.test', role: 'admin' };
const viewer: Staff = { id: 'billing-viewer', name: 'Viewer', email: 'viewer@example.test', role: 'viewer' };
const destinations = [
  ['customers', 'Contact Details'],
  ['invoices', 'Sales Invoices'],
  ['payments', 'Cash Book / Payment Register'],
  ['split-merge', 'Seating / Station Map (POS)'],
  ['gst', 'GST Portal &amp; Easy Tax Filing'],
  ['tally-sync', 'Tally XML Voucher Exchange Monitor']
] as const;

function renderBilling(overrides: Partial<ComponentProps<typeof BillingPage>>) {
  const actions = {
    onAddPayment: vi.fn(), onAddCustomer: vi.fn(), onGenerateIRN: vi.fn(),
    addAuditLog: vi.fn(), setInvoices: vi.fn(), setSalesOrders: vi.fn()
  };
  const markup = renderToStaticMarkup(createElement(BillingPage, {
    ...actions,
    invoices: INITIAL_INVOICES,
    payments: INITIAL_PAYMENTS,
    customers: INITIAL_CUSTOMERS,
    salesOrders: INITIAL_SALES_ORDERS,
    inventory: INITIAL_INVENTORY,
    purchaseOrders: INITIAL_PURCHASE_ORDERS,
    suppliers: INITIAL_SUPPLIERS,
    warehouses: INITIAL_WAREHOUSES,
    checkPermission: () => false,
    currentUser: admin,
    ...overrides
  }));
  for (const action of Object.values(actions)) expect(action).not.toHaveBeenCalled();
  return markup;
}

function actionButton(markup: string, label: string): string | undefined {
  return markup.match(/<button\b[^>]*>.*?<\/button>/g)?.find(button => button.endsWith(label + '</button>'));
}

afterEach(() => vi.unstubAllGlobals());

describe('Stage B billing destinations', () => {
  it.each(destinations)('renders only the %s destination without the duplicate Billing tabs', (id, marker) => {
    const storage = { getItem: vi.fn(() => null), setItem: vi.fn() };
    vi.stubGlobal('localStorage', storage);
    const { activeNavItem, activeTab } = resolveNavigation(visibleNavigation(admin), id);
    expect(activeTab).toBe('billing');
    expect(activeNavItem?.view).toBeDefined();
    const markup = renderBilling({ view: activeNavItem?.view });
    expect(markup).toContain(marker);
    for (const [, otherMarker] of destinations) {
      if (otherMarker !== marker) expect(markup).not.toContain(otherMarker);
    }
    expect(markup).not.toContain('class="inv-segments"');
    expect(storage.setItem).not.toHaveBeenCalled();
  });

  it('keeps GST and Tally workflow selectors in their respective views', () => {
    const gst = renderBilling({ view: 'gst' });
    expect(gst).toContain('B2B');
    expect(gst).toContain('HSN');
    const tally = renderBilling({ view: 'tally_sync' });
    expect(tally).toContain('Vouchers');
    expect(tally).toContain('Mapping');
    expect(tally).toContain('Settings');
  });

  it('preserves customer and payment action permissions on their direct destinations', () => {
    for (const [view, label] of [['customers', 'Add Customer'], ['payments', 'Record Payment']] as const) {
      const restricted = actionButton(renderBilling({ view, currentUser: viewer }), label);
      const allowed = actionButton(renderBilling({ view, currentUser: admin }), label);
      expect(restricted).toMatch(/\sdisabled(?:=""|(?=[ >]))/);
      expect(allowed).toBeDefined();
      expect(allowed).not.toMatch(/\sdisabled(?:=""|(?=[ >]))/);
    }
  });

  it('preserves the combined Billing controls for standalone callers without a selected view', () => {
    const markup = renderBilling({});
    expect(markup).toContain('class="inv-segments"');
    expect(markup).toContain('Sales Invoices');
    expect(markup).toContain('Payment History');
  });

  it('shows only the referenced invoice through the existing default Billing destination', () => {
    const selection = itemForLegacyTab(visibleNavigation(admin), 'billing');
    expect(selection?.id).toBe('invoices');
    const [target, other] = INITIAL_INVOICES;
    const markup = renderBilling({
      view: selection?.view, invoices: [target, other], invoiceReference: target.id,
      onClearInvoiceReference: vi.fn(), language: 'ta'
    });
    expect(markup).toContain('· ' + target.id);
    expect(markup).not.toContain(other.id);
    expect(markup).toContain(LOCALES.ta['billing.clearInvoiceReference']);
    expect(markup).toMatch(/<select[^>]*aria-label="Filter invoices by status"[^>]*disabled/);
  });

  it('offers a clear action for an unavailable invoice reference', () => {
    const markup = renderBilling({
      view: 'invoices', invoiceReference: 'missing-invoice', onClearInvoiceReference: vi.fn()
    });
    expect(markup).toContain(LOCALES.en['billing.invoiceReferenceMissing']);
    expect(markup).toContain(LOCALES.en['billing.clearInvoiceReference']);
  });
});
