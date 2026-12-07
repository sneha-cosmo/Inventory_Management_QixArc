import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import CashFlowForecastPanel from '../src/components/CashFlowForecastPanel';
import FinancialReportsPage from '../src/components/FinancialReportsPage';
import type { Invoice, PurchaseOrder, Staff } from '../src/types';

const now = new Date('2026-12-07T10:00:00+05:30');
const order: PurchaseOrder = {
  id: 'PO-IN-FIXTURE', supplierId: 'supplier', date: '2026-12-01', expectedDate: '2026-12-10',
  status: 'received', items: [], totalAmount: 91234
};
const payable: Invoice = {
  id: 'INV-FIXTURE', orderId: order.id, orderType: 'purchase', date: '2026-12-01',
  dueDate: '2026-12-12', totalAmount: 270, paidAmount: 0, status: 'unpaid'
};
const panelProps = {
  invoices: [] as Invoice[], payments: [], salesOrders: [], customers: [], purchaseOrders: [order],
  suppliers: [], now, lastSavedAt: null
};

const reportsProps = { ...panelProps, inventory: [], orders: [], varianceAnalysis: [], batches: [], categories: [] };

describe('cash-flow report integration', () => {
  it('offers the forecast in existing Analytics navigation for a reader with both permissions', () => {
    const admin = { id: 'staff', role: 'admin', name: 'Fixture admin' } as Staff;
    const html = renderToStaticMarkup(createElement(FinancialReportsPage, { ...reportsProps, currentUser: admin }));
    expect(html).toContain('Cash Flow Forecast');
    expect(html).toContain('Sales Forecasting');
  });

  it('withholds the new report when financial viewing is disabled', () => {
    const reader = {
      id: 'staff', role: 'viewer', name: 'Fixture viewer', permissions: { viewFinancials: false, viewReports: true }
    } as Staff;
    const html = renderToStaticMarkup(createElement(FinancialReportsPage, { ...reportsProps, currentUser: reader }));
    expect(html).not.toContain('Cash Flow Forecast');
    expect(html).toContain('Sales Forecasting');
  });

  it('has labeled controls and leaves purchase order values out of the cash forecast', () => {
    const html = renderToStaticMarkup(createElement(CashFlowForecastPanel, panelProps));
    expect(html).toContain('Cash-flow forecast');
    expect(html).toContain('30 days');
    expect(html).toContain('60 days');
    expect(html).toContain('90 days');
    expect(html).toContain('Monthly');
    expect(html).toContain('Conservative');
    expect(html).toContain('Scenario comparison');
    expect(html).toContain('100% of dated receivables on due date');
    expect(html).toContain('Opening and closing cash are unavailable');
    expect(html).toContain('No scheduled or estimated amounts fall in this window');
    expect(html).not.toContain('91,234');
  });

  it('shows the original supplier invoice and order IDs without inventing a counterparty', () => {
    const html = renderToStaticMarkup(createElement(CashFlowForecastPanel, { ...panelProps, invoices: [payable] }));
    expect(html).toContain(payable.id);
    expect(html).toContain(order.id);
    expect(html).toContain('Unknown supplier');
    expect(html).toContain('₹270');
  });
});
