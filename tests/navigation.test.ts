import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LOCALES } from '../src/locales';
import { WorkspaceNavigation } from '../src/navigation/WorkspaceNavigation';
import {
  isGroupExpanded, isSelfTestLocation, itemForLegacyTab, navigationGroups, resolveNavigation,
  selfTestItemId, selfTestUrlSelection, toggleNavigationGroup, urlNavigationSelection, visibleNavigation, workspaceUrl
} from '../src/navigation/navigation';
import { canViewCustomerIntelligence } from '../src/rules/customerIntelligenceAccess';
import { canViewRiskInbox } from '../src/rules/riskInboxAccess';

const admin = { role: 'admin' };
const viewer = { role: 'viewer' };
const adminNavigation = visibleNavigation(admin);
const allItems = navigationGroups.flatMap(group => group.items);

describe('workspace navigation configuration', () => {
  it('preserves the legacy destinations and adds MCP Connection with unique IDs', () => {
    const ids = [...navigationGroups.map(group => group.id), ...allItems.map(item => item.id)];
    expect(new Set(ids).size).toBe(ids.length);
    expect(new Set(allItems.map(item => item.tab))).toEqual(new Set([
      'overview', 'reports', 'customer_intelligence', 'inventory_mgmt', 'warehouses',
      'branch_sync', 'adjustments', 'batches', 'dead_damaged', 'purchase', 'sales',
      'billing', 'planning', 'consumption', 'staff', 'audit', 'risk_inbox', 'approval_workflow', 'data_backup', 'mcp_connection', 'self_test'
    ]));
  });

  it('has English and Tamil labels for every parent and leaf', () => {
    const labels = ['nav.label' as const, ...navigationGroups.map(group => group.label), ...allItems.map(item => item.label)];
    for (const key of labels) {
      expect(LOCALES.en[key].trim()).not.toBe('');
      expect(LOCALES.ta[key].trim()).not.toBe('');
    }
  });

  it('reuses the existing page visibility rules and leaves action permissions in the pages', () => {
    for (const user of [admin, viewer, { role: 'billing_clerk' }, { role: 'inventory_manager' },
      { role: 'production_supervisor' }, { role: 'staff_viewer' },
      { role: 'billing_clerk', permissions: { viewFinancials: false } }]) {
      const groups = visibleNavigation(user);
      expect(Boolean(itemForLegacyTab(groups, 'customer_intelligence'))).toBe(canViewCustomerIntelligence(user));
      expect(Boolean(itemForLegacyTab(groups, 'risk_inbox'))).toBe(canViewRiskInbox(user));
      expect(Boolean(itemForLegacyTab(groups, 'data_backup'))).toBe(user.role === 'admin');
      expect(Boolean(itemForLegacyTab(groups, 'self_test'))).toBe(user.role === 'admin');
      expect(groups.flatMap(group => group.items).filter(item => item.tab === 'billing')).toHaveLength(6);
    }
  });

  it('filters a group with no visible leaves', () => {
    const restrictedItems = allItems.filter(item => item.tab === 'data_backup' || item.tab === 'self_test');
    const systemGroup = navigationGroups.find(group => group.id === 'system')!;
    expect(visibleNavigation(viewer, [{ ...systemGroup, items: restrictedItems }])).toEqual([]);
    expect(visibleNavigation(admin, [{ ...systemGroup, items: restrictedItems }])[0].items).toEqual(restrictedItems);
  });

  it('defaults programmatic Billing navigation to Invoices or the next visible leaf', () => {
    expect(itemForLegacyTab(adminNavigation, 'billing')?.id).toBe('invoices');
    const withoutInvoices = adminNavigation.map(group => ({
      ...group, items: group.items.filter(item => item.id !== 'invoices')
    }));
    expect(itemForLegacyTab(withoutInvoices, 'billing')?.id).toBe('customers');
  });
});

describe('workspace navigation selection', () => {
  it('resolves different Billing leaves without changing the active legacy page', () => {
    const leaves = [
      ['customers', 'customers'], ['invoices', 'invoices'], ['payments', 'payments'],
      ['split-merge', 'split_merge'], ['gst', 'gst'], ['tally-sync', 'tally_sync'], ['customers', 'customers']
    ];
    for (const [id, view] of leaves) {
      const selection = resolveNavigation(adminNavigation, id);
      expect(selection.activeTab).toBe('billing');
      expect(selection.activeNavItem).toMatchObject({ id, view });
      expect(resolveNavigation(adminNavigation, id)).toEqual(selection);
    }
    expect(itemForLegacyTab(adminNavigation, 'billing')?.id).toBe('invoices');
  });

  it('resolves notification and workspace shortcut legacy IDs', () => {
    const destinations = {
      purchase: 'purchase-orders', inventory_mgmt: 'item-master', batches: 'batch-tracking',
      billing: 'invoices', branch_sync: 'branch-sync', sales: 'sales-orders', audit: 'audit-logs'
    };
    for (const [tab, id] of Object.entries(destinations)) {
      expect(itemForLegacyTab(adminNavigation, tab)?.id).toBe(id);
    }
  });

  it('falls back from hidden and invalid selections while preserving the Self-Test access-denied URL', () => {
    const groups = visibleNavigation(viewer);
    for (const id of [selfTestItemId, 'data-backup', 'unknown']) {
      expect(resolveNavigation(groups, id)).toMatchObject({ selectionId: 'dashboard', activeTab: 'overview' });
    }
    expect(itemForLegacyTab(groups, 'unknown')).toBeUndefined();
    expect(resolveNavigation(groups, selfTestUrlSelection)).toMatchObject({ activeTab: 'self_test', activeNavItem: undefined });
    expect(resolveNavigation(adminNavigation, selfTestUrlSelection).activeNavItem?.id).toBe(selfTestItemId);
  });

  it('preserves legacy path and hash recognition and the workspace base on exit', () => {
    for (const [pathname, search, hash, next] of [
      ['/self-test', '', '', '/'], ['/workspace/self-test', '?source=nav', '', '/workspace/?source=nav'],
      ['/workspace/', '?source=nav', '#/self-test', '/workspace/?source=nav']
    ]) {
      expect(isSelfTestLocation({ pathname, search, hash })).toBe(true);
      expect(workspaceUrl({ pathname, search, hash })).toBe(next);
    }
    expect(isSelfTestLocation({ pathname: '/', search: '', hash: '#other' })).toBe(false);
  });

  it('links and renders MCP Connection in the system group', () => {
    const location = { pathname: '/', search: '', hash: '#/mcp-connection' };
    expect(urlNavigationSelection(location)).toBe('mcp-connection');
    expect(workspaceUrl(location)).toBe('/');
    const groups = visibleNavigation(viewer);
    const active = resolveNavigation(groups, 'mcp-connection');
    expect(active.activeTab).toBe('mcp_connection');
    const markup = renderToStaticMarkup(createElement(WorkspaceNavigation, {
      groups, language: 'en', activeNavItem: active.activeNavItem, onSelect: () => {}
    }));
    expect(markup).toContain('MCP Connection');
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
  });

  it('pins the active group and toggles one other group at a time', () => {
    let expanded = toggleNavigationGroup('inventory', 'main', null);
    expect(isGroupExpanded('main', 'main', expanded)).toBe(true);
    expect(isGroupExpanded('inventory', 'main', expanded)).toBe(true);
    expanded = toggleNavigationGroup('sales', 'main', expanded);
    expect(isGroupExpanded('inventory', 'main', expanded)).toBe(false);
    expect(toggleNavigationGroup('main', 'main', expanded)).toBe('sales');
    expect(toggleNavigationGroup('sales', 'main', expanded)).toBeNull();
  });

  it('renders one current leaf and accessible controls in the selected locale', () => {
    const markup = renderToStaticMarkup(createElement(WorkspaceNavigation, {
      groups: adminNavigation,
      language: 'ta',
      activeNavItem: resolveNavigation(adminNavigation, 'customers').activeNavItem,
      onSelect: () => {}
    }));
    expect(markup.match(/aria-current="page"/g)).toHaveLength(1);
    expect(markup).toContain('aria-expanded="true" aria-controls="inv-nav-sales"');
    expect(markup).toContain('id="inv-nav-sales"');
    expect(markup).toContain(LOCALES.ta['nav.customers']);
  });
});
