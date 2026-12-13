import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import AuditLogsPage from '../src/pages/AuditLogs';
import Dashboard, { type DashboardPageProps } from '../src/pages/Dashboard';
import { canViewAuditHistory, purchaseReceiptReportEvents } from '../src/rules/auditAccess';
import { purchaseReceiptEvidence } from '../src/rules/purchaseReceiptEvidence';
import { resolveNavigation, visibleNavigation } from '../src/navigation/navigation';
import { itemForLegacyTab } from '../src/navigation/navigation';
import type { AuditLog, Staff } from '../src/types';

const businessDay = '2026-10-15';
const log: AuditLog = { id: 'audit-1', timestamp: businessDay, entityId: 'adj-1', entityType: 'Adjustment',
  action: 'Inventory Adjustment', details: 'private audit narrative', operatorName: 'Private Operator' };
const props: DashboardPageProps = { inventory: [], auditLogs: [log], onViewAudit: () => {},
  reorderPredictions: [], varianceAnalysis: [], totalStats: { totalPlanned: 0, totalActual: 0, totalVariance: 0,
    itemsToReorder: 0, totalSales: 0, totalPurchases: 0, netProfit: 0 }, language: 'en' };

const staff = (role: Staff['role']): Staff => ({ id: role, name: role, email: '', role,
  permissions: { manageAuditLogs: true, deleteAuditLogs: true } });

describe('audit access in the workspace', () => {
  it('allows the Admin audit route and dashboard activity', () => {
    const user = staff('admin');
    expect(canViewAuditHistory(user)).toBe(true);
    expect(resolveNavigation(visibleNavigation(user), 'audit-logs').activeTab).toBe('audit');
    expect(renderToStaticMarkup(createElement(AuditLogsPage, { user, logs: [log] }))).toContain('private audit narrative');
    expect(renderToStaticMarkup(createElement(Dashboard, { ...props, currentUser: user }))).toContain('private audit narrative');
  });

  it.each(['billing_clerk', 'inventory_manager', 'production_supervisor', 'viewer'] as const)(
    'denies the audit route and never renders Admin audit content for %s', role => {
      const user = staff(role);
      expect(canViewAuditHistory(user)).toBe(false);
      expect(resolveNavigation(visibleNavigation(user), 'audit-logs').activeTab).toBe('overview');
      expect(itemForLegacyTab(visibleNavigation(user), 'data_backup')).toBeUndefined();
      expect(renderToStaticMarkup(createElement(AuditLogsPage, { user, logs: [log] }))).toBe('');
      const dashboard = renderToStaticMarkup(createElement(Dashboard, { ...props, currentUser: user }));
      expect(dashboard).toContain('Inventory Distribution');
      expect(dashboard).not.toMatch(/private audit narrative|Recent Activity/);
    }
  );

  it('fails closed without staff and preserves approval navigation for purchase-return makers', () => {
    expect(canViewAuditHistory(null)).toBe(false);
    expect(canViewAuditHistory(undefined)).toBe(false);
    expect(renderToStaticMarkup(createElement(AuditLogsPage, { logs: [log] }))).toBe('');
    expect(resolveNavigation(visibleNavigation(staff('inventory_manager')), 'approval-workflow').activeTab).toBe('approval_workflow');
    expect(resolveNavigation(visibleNavigation(staff('viewer')), 'approval-workflow').activeTab).toBe('overview');
  });

  it('preserves an exact receipt and limits legacy narrative to the operational date', () => {
    const receipt = { ...log, id: 'receipt-1', entityId: 'po-1', entityType: 'PurchaseOrder', action: 'Goods Receipt',
      details: 'Goods received for PO po-1: 2 pcs of Cable delivered to Main under Batch Lot #LOT-1. Status updated to received.' };
    const legacy = { ...receipt, id: 'receipt-2', details: 'private legacy receipt narrative' };
    const source: Parameters<typeof purchaseReceiptReportEvents>[0] = { auditLogs: [log, receipt, legacy],
      purchaseOrders: [{ id: 'po-1', date: businessDay, status: 'received', supplierId: 's1', totalAmount: 2,
        items: [{ itemId: 'i1', quantity: 2, rate: 1 }] }],
      warehouses: [{ id: 'w1', name: 'Main', location: '' }],
      inventory: [{ id: 'i1', name: 'Cable', sku: 'C0', unit: 'pcs', categoryId: '', currentStock: 2,
        minStock: 0, dailyConsumption: 0, safetyStock: 0, leadTime: 0 }],
      batches: [{ id: 'b1', itemId: 'i1', warehouseId: 'w1', batchNumber: 'LOT-1', quantity: 2,
        manufactureDate: businessDay, expiryDate: '2027-10-15' }] };
    const projection = purchaseReceiptReportEvents(source);
    expect(projection.map(row => row.id)).toEqual(['receipt-1', 'receipt-2']);
    expect(purchaseReceiptEvidence(projection).get('po-1')?.completionDays.has(businessDay)).toBe(true);
    expect(JSON.stringify(projection)).not.toMatch(/private|Private Operator|operatorName/);
  });
});
