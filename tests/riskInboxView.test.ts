import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import RiskInboxPage from '../src/pages/RiskInbox';
import type { RiskInput } from '../src/rules/riskInbox';
import type { Staff } from '../src/types';

const input: RiskInput = {
  inventory: [], salesOrders: [], purchaseOrders: [], auditLogs: [], suppliers: [], invoices: [],
  adjustments: [{
    id: 'ADJ-EXAMPLE', itemId: 'ITEM-EXAMPLE', warehouseId: 'WH-EXAMPLE', type: 'damage', quantity: -10,
    date: '2026-04-28', reason: 'Broken case', severity: 'Severe'
  }],
  now: new Date('2026-04-29T09:00:00+05:30')
};
const admin: Staff = { id: 'admin', name: 'Admin', email: '', role: 'admin' };

describe('Risk Inbox view integration', () => {
  it('renders real rule evidence and all four filter dimensions in an adaptive grid', () => {
    const html = renderToStaticMarkup(createElement(RiskInboxPage, { ...input, currentUser: admin }));
    for (const label of ['Flagged activities', 'High severity', 'Medium severity', 'Low severity',
      'Stock damage or write-off', 'ADJ-EXAMPLE', 'Comparison or rule', 'Detection category', 'Review status', 'From date', 'To date']) {
      expect(html).toContain(label);
    }
    expect(html).toContain('grid-cols-1');
    expect(html).toContain('lg:grid-cols-4');
  });

  it('withholds all activity evidence without report and financial permission', () => {
    const html = renderToStaticMarkup(createElement(RiskInboxPage, {
      ...input, currentUser: { ...admin, role: 'viewer', permissions: { viewFinancials: false } }
    }));
    expect(html).toContain('requires report and financial viewing permissions');
    expect(html).not.toContain('ADJ-EXAMPLE');
  });
});
