import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import CustomerIntelligence from '../src/pages/CustomerIntelligence';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import type { Staff } from '../src/types';

function actor(permissions: Staff['permissions']): Staff {
  return { id: 'staff', name: 'Analyst', email: 'analyst@example.test', role: 'viewer', permissions };
}

const props = {
  customers: [], salesOrders: [], invoices: [], payments: [], inventory: [], warehouses: [],
  now: new Date('2026-06-30T10:00:00+05:30'), taxSettings: DEFAULT_TAX_SETTINGS, language: 'en' as const
};

describe('Customer Intelligence workspace', () => {
  it('renders date controls, current-versus-period explanations and an honest empty state', () => {
    const html = renderToStaticMarkup(React.createElement(CustomerIntelligence, {
      ...props, currentUser: actor({ viewReports: true, viewFinancials: true })
    }));
    expect(html).toContain('From date');
    expect(html).toContain('To date');
    expect(html).toContain('New by first recorded purchase');
    expect(html).toContain('current as of 2026-06-30');
    expect(html).toContain('No customer records available');
    expect(html).not.toContain('wa.me');
  });

  it('renders no evidence when either required read permission is denied', () => {
    for (const permissions of [{ viewReports: false, viewFinancials: true }, { viewReports: true, viewFinancials: false }]) {
      expect(renderToStaticMarkup(React.createElement(CustomerIntelligence, {
        ...props,
        customers: [{ id: 'restricted', name: 'Restricted customer', email: '', contact: '' }],
        currentUser: actor(permissions)
      }))).toBe('');
    }
  });
});
