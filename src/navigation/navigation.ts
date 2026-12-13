import {
  AlertTriangle, ArrowLeftRight, BarChart3, CheckCircle2, ClipboardList, Clock,
  Database, FileText, FlaskConical, Layers, LayoutDashboard, Network, Package, Receipt,
  RefreshCcw, ShieldAlert, ShieldCheck, ShoppingCart, Store, Truck, Users, Wallet
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { LocaleKey } from '../locales';
import { canViewCustomerIntelligence } from '../rules/customerIntelligenceAccess';
import { canViewRiskInbox } from '../rules/riskInboxAccess';
import type { UserLike } from '../rules/permissions';
import { canViewAuditHistory } from '../rules/auditAccess';
import { canOpenApprovalWorkflow } from '../services/phase3PostingAccess';

export type LegacyTab =
  | 'overview' | 'reports' | 'customer_intelligence' | 'inventory_mgmt' | 'warehouses'
  | 'branch_sync' | 'adjustments' | 'batches' | 'dead_damaged' | 'purchase' | 'sales'
  | 'billing' | 'planning' | 'consumption' | 'staff' | 'audit' | 'risk_inbox'
  | 'approval_workflow' | 'data_backup' | 'mcp_connection' | 'self_test';

export type BillingView = 'customers' | 'invoices' | 'payments' | 'split_merge' | 'gst' | 'tally_sync';
export const defaultBillingView: BillingView = 'invoices';

export interface NavigationItem {
  id: string;
  label: LocaleKey;
  tab: LegacyTab;
  icon: LucideIcon;
  view?: BillingView;
  legacyDefault?: true;
  isVisible?: (user: UserLike) => boolean;
}

export interface NavigationGroup {
  id: string;
  label: LocaleKey;
  items: readonly NavigationItem[];
}

const isAdmin = (user: UserLike) => user.role === 'admin';
const dashboard: NavigationItem = { id: 'dashboard', label: 'dashboard', tab: 'overview', icon: LayoutDashboard };
export const selfTestItemId = 'rules-self-test';
export const selfTestUrlSelection = 'self-test-url';
export const mcpConnectionItemId = 'mcp-connection';
export const mcpConnectionHash = '#/mcp-connection';

export const navigationGroups: readonly NavigationGroup[] = [
  {
    id: 'main', label: 'nav.main', items: [
      dashboard,
      { id: 'analytics', label: 'analytics', tab: 'reports', icon: BarChart3 },
      { id: 'customer-intelligence', label: 'nav.customerIntelligence', tab: 'customer_intelligence', icon: Users, isVisible: canViewCustomerIntelligence }
    ]
  },
  {
    id: 'inventory', label: 'nav.inventory', items: [
      { id: 'item-master', label: 'itemMaster', tab: 'inventory_mgmt', icon: Package },
      { id: 'warehouses', label: 'warehouses', tab: 'warehouses', icon: Store },
      { id: 'branch-sync', label: 'branchSync', tab: 'branch_sync', icon: RefreshCcw },
      { id: 'adjustments', label: 'adjustments', tab: 'adjustments', icon: ArrowLeftRight },
      { id: 'batch-tracking', label: 'batchTracking', tab: 'batches', icon: Clock },
      { id: 'dead-damaged', label: 'deadDamagedStock', tab: 'dead_damaged', icon: AlertTriangle }
    ]
  },
  {
    id: 'purchases', label: 'nav.purchases', items: [
      { id: 'purchase-orders', label: 'purchasePo', tab: 'purchase', icon: Truck }
    ]
  },
  {
    id: 'sales', label: 'nav.sales', items: [
      { id: 'sales-orders', label: 'salesOrders', tab: 'sales', icon: ShoppingCart },
      { id: 'customers', label: 'nav.customers', tab: 'billing', icon: Users, view: 'customers' },
      { id: 'invoices', label: 'nav.invoices', tab: 'billing', icon: FileText, view: defaultBillingView, legacyDefault: true },
      { id: 'payments', label: 'nav.payments', tab: 'billing', icon: Wallet, view: 'payments' },
      { id: 'split-merge', label: 'nav.splitMerge', tab: 'billing', icon: Layers, view: 'split_merge' }
    ]
  },
  {
    id: 'financials', label: 'nav.financials', items: [
      { id: 'gst', label: 'nav.gst', tab: 'billing', icon: Receipt, view: 'gst' },
      { id: 'tally-sync', label: 'nav.tally', tab: 'billing', icon: RefreshCcw, view: 'tally_sync' }
    ]
  },
  {
    id: 'production', label: 'nav.production', items: [
      { id: 'planning', label: 'planning', tab: 'planning', icon: ClipboardList },
      { id: 'consumption', label: 'consumption', tab: 'consumption', icon: CheckCircle2 }
    ]
  },
  {
    id: 'system', label: 'nav.system', items: [
      { id: 'staff', label: 'staffPermissions', tab: 'staff', icon: Users },
      { id: 'audit-logs', label: 'auditLogs', tab: 'audit', icon: ShieldCheck, isVisible: canViewAuditHistory },
      { id: 'approval-workflow', label: 'nav.approvalWorkflow', tab: 'approval_workflow', icon: ClipboardList, isVisible: canOpenApprovalWorkflow },
      { id: 'risk-inbox', label: 'nav.riskInbox', tab: 'risk_inbox', icon: ShieldAlert, isVisible: canViewRiskInbox },
      { id: 'data-backup', label: 'dataBackupNav', tab: 'data_backup', icon: Database, isVisible: isAdmin },
      { id: mcpConnectionItemId, label: 'nav.mcpConnection', tab: 'mcp_connection', icon: Network },
      { id: selfTestItemId, label: 'nav.selfTest', tab: 'self_test', icon: FlaskConical, isVisible: isAdmin }
    ]
  }
];

export function visibleNavigation(user: UserLike, groups = navigationGroups): NavigationGroup[] {
  return groups
    .map(group => ({ ...group, items: group.items.filter(item => item.isVisible?.(user) ?? true) }))
    .filter(group => group.items.length > 0);
}

export function itemForLegacyTab(groups: readonly NavigationGroup[], tab: string): NavigationItem | undefined {
  const items = groups.flatMap(group => group.items).filter(item => item.tab === tab);
  return items.find(item => item.legacyDefault) ?? items[0];
}

export function resolveNavigation(groups: readonly NavigationGroup[], selectionId: string): {
  selectionId: string;
  activeTab: LegacyTab;
  activeNavItem?: NavigationItem;
} {
  const items = groups.flatMap(group => group.items);
  if (selectionId === selfTestUrlSelection) {
    // The legacy URL still renders the page's existing access-denied screen for non-admins.
    return { selectionId, activeTab: 'self_test', activeNavItem: items.find(item => item.id === selfTestItemId) };
  }
  const item = items.find(item => item.id === selectionId) ?? dashboard;
  return { selectionId: item.id, activeTab: item.tab, activeNavItem: item };
}

export function isGroupExpanded(group: string, activeGroup: string | undefined, expandedGroup: string | null): boolean {
  return group === activeGroup || group === expandedGroup;
}

export function toggleNavigationGroup(group: string, activeGroup: string | undefined, expandedGroup: string | null): string | null {
  if (group === activeGroup) return expandedGroup;
  return group === expandedGroup ? null : group;
}

type WorkspaceLocation = Pick<Location, 'pathname' | 'hash' | 'search'>;

export function isSelfTestLocation({ pathname, hash }: WorkspaceLocation): boolean {
  return pathname.endsWith('/self-test') || hash === '#/self-test';
}

export function urlNavigationSelection(location: WorkspaceLocation): string | undefined {
  if (isSelfTestLocation(location)) return selfTestUrlSelection;
  if (location.hash === mcpConnectionHash) return mcpConnectionItemId;
}

export function workspaceUrl({ pathname, hash, search }: WorkspaceLocation): string {
  const workspacePath = pathname.endsWith('/self-test') ? pathname.slice(0, -'self-test'.length) : pathname;
  return workspacePath + search + (hash === '#/self-test' || hash === mcpConnectionHash ? '' : hash);
}
