import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Package,
  Settings2,
  Menu,
  Search,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

import { INITIAL_STAFF, INITIAL_AUDIT_LOGS } from './constants';
import { LOCALES } from './locales';
import { PermissionKey } from './rules/permissions';
import { canViewAuditHistory } from './rules/auditAccess';
import { canViewCustomerIntelligence } from './rules/customerIntelligenceAccess';
import { InventoryItem } from './types';
import { Clock } from './rules/clock';
import { DEFAULT_NOTIFICATION_SETTINGS } from './utils/notificationCenter';
import { DEFAULT_TAX_SETTINGS } from './rules/tax';
import { DEFAULT_EWAY_BILL_SETTINGS } from './rules/ewayBill';
import { fetchRemoteBusinessData } from './lib/remote/remoteData';
import { useRemoteSession, type RemoteSession } from './lib/remote/session';
import { createCategoryWriters } from './lib/remote/categoryWrites';
import type { RemoteCategoryWriters } from './lib/remote/types';
import { useInventoryStore } from './hooks/useInventoryStore';
import Phase3Workspace from './components/Phase3Workspace';
import { BackupSnapshot, buildSnapshot, migrateSnapshot, validateSnapshot } from './persistence/snapshot';
import {
  SnapshotStorage,
  MemorySnapshotStorage,
  createDefaultSnapshotStorage
} from './persistence/snapshotStorage';
import { WorkspaceNavigation } from './navigation/WorkspaceNavigation';
import { defaultBillingView, itemForLegacyTab } from './navigation/navigation';
import { ScannerDialog } from './components/shared/ScannerDialog';
import { NotificationCenterPanel } from './components/NotificationCenterPanel';
import { NotificationSettingsModal } from './components/NotificationSettingsModal';
import { DraftPoDialog } from './components/DraftPoDialog';
import { ToastHost } from './components/shared/ToastHost';
import StockAllocationDialog from './components/shared/StockAllocationDialog';
import type { AllocationScope } from './rules/stockAllocation/drawerView';
import { PageErrorBoundary } from './components/shared/PageErrorBoundary';
import { clearAllToasts, notify } from './utils/toastBus';
import { lazyWithRetry } from './utils/lazyWithRetry';

const DashboardPage = lazyWithRetry(() => import('./pages/Dashboard'));
const AnalyticsPage = lazyWithRetry(() => import('./pages/Analytics'));
const CustomerIntelligencePage = lazyWithRetry(() => import('./pages/CustomerIntelligence'));
const ItemMasterPage = lazyWithRetry(() => import('./pages/ItemMaster'));
const WarehousesPage = lazyWithRetry(() => import('./pages/Warehouses'));
const BranchSyncPage = lazyWithRetry(() => import('./pages/BranchSync'));
const AdjustmentsPage = lazyWithRetry(() => import('./pages/Adjustments'));
const BatchesPage = lazyWithRetry(() => import('./pages/Batches'));
const DeadStockPage = lazyWithRetry(() => import('./pages/DeadStock'));
const PurchasePage = lazyWithRetry(() => import('./pages/Purchase'));
const SalesPage = lazyWithRetry(() => import('./pages/Sales'));
const BillingPage = lazyWithRetry(() => import('./pages/Billing'));
const PlanningPage = lazyWithRetry(() => import('./pages/Planning'));
const ConsumptionPage = lazyWithRetry(() => import('./pages/Consumption'));
const StaffPage = lazyWithRetry(() => import('./pages/Staff'));
const AuditLogsPage = lazyWithRetry(() => import('./pages/AuditLogs'));
const RiskInboxPage = lazyWithRetry(() => import('./pages/RiskInbox'));
const SelfTestPage = lazyWithRetry(() => import('./pages/SelfTest'));
const DataBackupPage = lazyWithRetry(() => import('./pages/DataBackup'));
const McpConnectionPage = lazyWithRetry(() => import('./pages/McpConnection'));
const LazyAddItemDialog = lazyWithRetry(() =>
  import('./components/shared/AddItemDialog').then(m => ({ default: m.AddItemDialog }))
);

export { INITIAL_STAFF, INITIAL_AUDIT_LOGS };

function PageLoadingFallback() {
  return (
    <div className="flex items-center justify-center py-24 text-sm font-medium text-slate-400">
      Loading module...
    </div>
  );
}

interface HydratedBootState {
  ready: boolean;
  initialSnapshot: BackupSnapshot | null;
  storageAvailable: boolean;
  hasPrevious: boolean;
}

export default function App() {
  const session = useRemoteSession();
  return session ? <AuthenticatedWorkspace key={session.staff.id} session={session} /> : <LocalWorkspace />;
}

function AuthenticatedWorkspace({ session }: { session: RemoteSession }) {
  const { client, staff, signOut } = session;
  const categoryWriters = useMemo(() => createCategoryWriters(client), [client]);
  const [snapshot, setSnapshot] = useState<BackupSnapshot | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [storage] = useState(() => new MemorySnapshotStorage());

  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]);
    void fetchRemoteBusinessData(client, canViewAuditHistory(staff), signal).then(data => {
      if (controller.signal.aborted) return;
      setSnapshot(buildSnapshot({
        createdAt: Clock.getCurrentDate().toISOString(), revision: 0,
        data: {
          ...data, staff: [staff], orders: [], transfers: [], syncStatuses: [], ewayBills: [],
          adaptiveSettings: {}, userNotificationStates: {}, notificationSettings: DEFAULT_NOTIFICATION_SETTINGS,
          taxSettings: DEFAULT_TAX_SETTINGS, ewbSettings: DEFAULT_EWAY_BILL_SETTINGS
        }
      }));
    }).catch(() => {
      if (!controller.signal.aborted) setUnavailable(true);
    });
    return () => { controller.abort(); clearAllToasts(); };
  }, [client, staff, attempt]);

  if (snapshot) return <AppInner initialSnapshot={snapshot} storage={storage}
    initialStorageAvailable={false} initialHasPrevious={false} signOut={signOut} categoryWriters={categoryWriters} />;
  if (!unavailable) return <PageLoadingFallback />;
  return <main className="p-8">
    <p role="alert">Supabase workspace data could not be loaded.</p>
    <button type="button" className="mr-4 underline" onClick={() => { setUnavailable(false); setAttempt(attempt + 1); }}>Retry</button>
    <button type="button" className="underline" onClick={() => void signOut()}>Sign out</button>
  </main>;
}

function LocalWorkspace() {
  const storageRef = useRef<SnapshotStorage | null>(null);
  if (storageRef.current === null) {
    storageRef.current = createDefaultSnapshotStorage();
  }
  const bootPromiseRef = useRef<Promise<HydratedBootState> | null>(null);
  const [boot, setBoot] = useState<HydratedBootState>({
    ready: false,
    initialSnapshot: null,
    storageAvailable: storageRef.current.kind === 'indexeddb',
    hasPrevious: false
  });

  useEffect(() => {
    const storage = storageRef.current!;
    if (bootPromiseRef.current === null) {
      bootPromiseRef.current = (async (): Promise<HydratedBootState> => {
        try {
          const available = await storage.isAvailable();
          if (!available) {
            return { ready: true, initialSnapshot: null, storageAvailable: false, hasPrevious: false };
          }
          const rawLoaded = await storage.load('current');
          const hasPrev = await storage.has('previous');
          let validSnapshot: BackupSnapshot | null = null;
          if (rawLoaded) {
            const checked = validateSnapshot(migrateSnapshot(rawLoaded));
            if (checked.valid) {
              validSnapshot = checked.snapshot;
            }
          }
          return {
            ready: true,
            initialSnapshot: validSnapshot,
            storageAvailable: storage.kind === 'indexeddb',
            hasPrevious: hasPrev
          };
        } catch {
          return { ready: true, initialSnapshot: null, storageAvailable: false, hasPrevious: false };
        }
      })();
    }

    let cancelled = false;
    void bootPromiseRef.current.then(result => {
      if (!cancelled) {
        setBoot(result);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  if (!boot.ready) {
    return (
      <div className="min-h-screen bg-[#F8F9FA] text-[#1A1A1A] font-sans flex items-center justify-center">
        <PageLoadingFallback />
      </div>
    );
  }

  return (
    <AppInner
      initialSnapshot={boot.initialSnapshot}
      storage={storageRef.current}
      initialStorageAvailable={boot.storageAvailable}
      initialHasPrevious={boot.hasPrevious}
    />
  );
}

function AppInner({
  initialSnapshot,
  storage,
  initialStorageAvailable,
  initialHasPrevious,
  signOut,
  categoryWriters
}: {
  initialSnapshot: BackupSnapshot | null;
  storage: SnapshotStorage;
  initialStorageAvailable: boolean;
  initialHasPrevious: boolean;
  signOut?: () => Promise<void>;
  categoryWriters?: RemoteCategoryWriters;
}) {
  const store = useInventoryStore({
    initialSnapshot,
    storage,
    initialStorageAvailable,
    initialHasPrevious,
    categoryWriters
  });
  const {
    inventory,
    orders,
    adaptiveSettings,
    warehouses,
    categories,
    suppliers,
    customers,
    invoices,
    setInvoices,
    payments,
    purchaseOrders,
    salesOrders,
    setSalesOrders,
    adjustments,
    batches,
    staff,
    currentStaffId,
    setCurrentStaffId,
    auditLogs,
    reportAuditLogs,
    ewayBills,
    ewbSettings,
    taxSettings,
    activeTab,
    activeNavItem,
    navigationGroups,
    selectNavItem,
    setActiveTab,
    handleTabChange,
    language,
    setLanguage,
    stockLevels,
    transfers,
    syncStatuses,
    currentUser,
    notificationSettings,
    isNotificationSettingsOpen,
    setIsNotificationSettingsOpen,
    currentUserNotifState,
    notifications,
    preloadedPOItem,
    setPreloadedPOItem,
    searchQuery,
    setSearchQuery,
    invoiceReference,
    setInvoiceReference,
    reorderPredictions,
    varianceAnalysis,
    totalStats,
    addAuditLog,
    checkPermission,
    now,
    persistence
  } = store;

  const t = LOCALES[language];
  const rootCategories = useMemo(() => categories.filter(category => !category.parentId), [categories]);
  const billingDestination = activeTab === 'billing'
    ? activeNavItem?.view ? activeNavItem : itemForLegacyTab(navigationGroups, 'billing')
    : undefined;
  const billingView = billingDestination?.view ?? defaultBillingView;
  const showCustomerIntelligence = canViewCustomerIntelligence(currentUser);
  const showAuditHistory = canViewAuditHistory(currentUser);
  const workspaceIdentity = JSON.stringify([currentUser.id, currentUser.role]);
  const [allocationDialog, setAllocationDialog] = useState<{
    scope: AllocationScope; openedOn: string; actor: string; open: boolean;
  }>();
  const allocationTrigger = useRef<HTMLElement | null>(null);
  const openStockAllocation = (scope: AllocationScope, trigger: HTMLElement) => {
    if (scope.kind === 'draft' && (activeTab !== 'sales' || scope.id !== store.savedSalesDraft?.id)) return;
    if ((scope.kind === 'order' && activeTab !== 'sales') ||
        (scope.kind === 'item' && activeTab !== 'inventory_mgmt') ||
        (scope.kind === 'warehouse' && activeTab !== 'warehouses')) return;
    allocationTrigger.current = trigger;
    setAllocationDialog({ scope, openedOn: activeTab, actor: workspaceIdentity, open: true });
  };
  const allocationContextCurrent = allocationDialog?.actor === workspaceIdentity && allocationDialog.openedOn === activeTab;
  const canViewAllocationSales = allocationContextCurrent && store.navigationGroups.some(group =>
    group.items.some(item => item.tab === 'sales'));
  const recordedOrderIds = useMemo(() => {
    const consumedDrafts = new Set(store.salesAllocation?.history.events.filter(event => event.kind === 'consume')
      .map(event => event.draftId));
    return new Set(store.salesAllocation?.drafts.flatMap(draft =>
      draft.postedOrderId && consumedDrafts.has(draft.id) ? [draft.postedOrderId] : []));
  }, [store.salesAllocation]);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [itemSearch, setItemSearch] = useState('');
  const navigationToggle = useRef<HTMLButtonElement>(null);

  const closeNavigation = () => {
    setNavigationOpen(false);
    navigationToggle.current?.focus();
  };

  const [draftPoItem, setDraftPoItem] = useState<InventoryItem | null>(null);
  const [newItemBarcode, setNewItemBarcode] = useState<string | null>(null);

  function switchWorkspaceStaff(staffId: string) {
    if (staffId === currentStaffId || !staff.some(person => person.id === staffId)) return;
    clearAllToasts();
    setDraftPoItem(null);
    setNewItemBarcode(null);
    setItemSearch('');
    setSearchQuery('');
    setInvoiceReference('');
    setPreloadedPOItem(null);
    setIsNotificationSettingsOpen(false);
    setNavigationOpen(false);
    setCurrentStaffId(staffId);
  }

  const handleConfirmDraftPo = (
    itemId: string,
    supplierId: string,
    quantity: number,
    rate: number
  ): string | null => {
    const newPoId = store.handleCreateDraftPoFromAlert(itemId, supplierId, quantity, rate);
    if (newPoId) {
      setDraftPoItem(null);
      notify({
        variant: 'success',
        messageKey: 'toast.draftPo.created',
        params: { poId: newPoId }
      });
      store.handleNotificationActionNavigate({
        label: t.draftPoButton,
        actionType: 'reorder_po',
        targetTab: 'purchase',
        searchQuery: newPoId,
        entityId: newPoId
      });
    }
    return newPoId;
  };

  return (
    <div className="inv-shell font-sans">
      {navigationOpen && <div className="inv-nav-backdrop" onClick={closeNavigation} aria-hidden="true" />}
      <aside id="workspace-navigation" className="inv-sidebar" data-open={navigationOpen}
        onKeyDown={event => {
          if (event.key === 'Escape' && navigationOpen) closeNavigation();
        }}
      >
        <div className="inv-brand">
          <div className="inv-brand-icon"><Package aria-hidden="true" /></div>
          <span>InvPredict</span>
          <button type="button" className="inv-nav-close" onClick={closeNavigation}
            aria-label={language === 'ta' ? 'வழிசெலுத்தலை மூடு' : 'Close navigation'}>
            <X size={18} aria-hidden="true" />
          </button>
        </div>

        <WorkspaceNavigation groups={navigationGroups} activeNavItem={activeNavItem} language={language}
          onSelect={id => {
            selectNavItem(id);
            if (navigationOpen) closeNavigation();
          }} />

        <div className="inv-sidebar-footer">
          <div className="inv-system-status">
            <p className="inv-system-label">{t.systemStatus}</p>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
              <span className="text-sm font-medium text-white">{t.liveMonitoring}</span>
            </div>
          </div>
        </div>
      </aside>

      <main key={workspaceIdentity} className="inv-main" data-workspace-page={activeTab}>
        <header className="inv-header">
          <div className="inv-page-title" hidden={activeTab === 'inventory_mgmt'}>
            <h2 className="text-3xl font-bold tracking-tight">
              {activeTab === 'overview' && (
                language === 'ta'
                  ? `${currentUser.name}, மீண்டும் வரவேற்கிறோம்!`
                  : `Welcome back, ${currentUser.name.split(' ')[0]}!`
              )}
              {activeTab === 'planning' && t.productPlanning}
              {activeTab === 'consumption' && t.actualConsumption}
              {activeTab === 'reports' && t.analyticsReports}
              {activeTab === 'customer_intelligence' && showCustomerIntelligence && 'Customer Intelligence'}
              {activeTab === 'warehouses' && t.warehouseManagement}
              {activeTab === 'branch_sync' && t.branchSync}
              {activeTab === 'adjustments' && t.inventoryAdjustments}
              {activeTab === 'batches' && t.batchExpiryTracking}
              {activeTab === 'purchase' && t.purchaseOrders}
              {activeTab === 'sales' && t.salesOrders}
              {activeTab === 'billing' && t[billingDestination?.label ?? 'nav.invoices']}
              {activeTab === 'staff' && t.staffRolePermissions}
              {activeTab === 'audit' && showAuditHistory && t.systemAuditLogs}
              {activeTab === 'approval_workflow' && t['nav.approvalWorkflow']}
              {activeTab === 'risk_inbox' && 'Risk Inbox'}
              {activeTab === 'dead_damaged' && t.deadStockDamagedGoods}
              {activeTab === 'data_backup' && t.dataBackupNav}
              {activeTab === 'mcp_connection' && t['nav.mcpConnection']}
              {activeTab === 'self_test' && 'Rules Diagnostic Self-Test (/self-test)'}
            </h2>
            <p className="text-gray-500 mt-1">
              {activeTab === 'overview' && t.realTimeMonitoring}
              {activeTab === 'planning' && t.enterPlannedItems}
              {activeTab === 'consumption' && t.recordActualQuantities}
              {activeTab === 'reports' && t.detailedBreakdownOfCost}
              {activeTab === 'customer_intelligence' && showCustomerIntelligence && 'Review purchase history, payment risk, and customer segments'}
              {activeTab === 'warehouses' && t.trackStockAcross}
              {activeTab === 'branch_sync' && t.trackStockAcross}
              {activeTab === 'adjustments' && t.recordStockCorrections}
              {activeTab === 'batches' && t.monitorBatchNumbers}
              {activeTab === 'purchase' && t.manageSuppliers}
              {activeTab === 'sales' && t.trackSalesOrders}
              {activeTab === 'staff' && t.configurePermissions}
              {activeTab === 'audit' && showAuditHistory && t.reviewAllSystem}
              {activeTab === 'risk_inbox' && 'Review unusual activity and its supporting records'}
              {activeTab === 'dead_damaged' && t.agedObsoleteStock}
              {activeTab === 'data_backup' && t.dataBackupSubtitle}
              {activeTab === 'self_test' && 'Live verification of business formulas, FIFO valuation, GST calculations, and safety rules'}
            </p>
          </div>

          <div className="inv-topbar">
            <button ref={navigationToggle} type="button" className="inv-nav-toggle"
              aria-controls="workspace-navigation" aria-expanded={navigationOpen}
              aria-label={language === 'ta' ? 'வழிசெலுத்தல்' : 'Navigation'}
              onClick={() => {
                setNavigationOpen(true);
                requestAnimationFrame(() => document.querySelector<HTMLButtonElement>('.inv-nav-close')?.focus());
              }}>
              <Menu size={20} aria-hidden="true" />
            </button>
            {activeTab === 'overview' && (
              <form className="inv-header-search" role="search" onSubmit={event => {
                event.preventDefault();
                const query = itemSearch.trim();
                if (!query) return;
                setSearchQuery(query);
                setActiveTab('inventory_mgmt');
                setItemSearch('');
              }}>
                <button type="submit" aria-label={language === 'ta' ? 'தேடு' : 'Search'}>
                  <Search size={18} aria-hidden="true" />
                </button>
                <input type="search" aria-label={language === 'ta' ? 'பொருட்களைத் தேடு' : 'Search items'}
                  placeholder={language === 'ta' ? 'பொருட்களைத் தேடு…' : 'Search items by name, SKU or barcode…'}
                  value={itemSearch} onChange={event => setItemSearch(event.target.value)} />
              </form>
            )}
            <div className="inv-topbar-actions">
              <div className="inv-profile">
                {signOut ? <div className="flex items-center gap-2 text-sm">
                  <span>{currentUser.name} · Read-only</span>
                  <button type="button" className="underline" onClick={() => void signOut()}>Sign out</button>
                </div> : <select
                  className="inv-profile-select" aria-label={language === 'ta' ? 'பணியாளர் சுயவிவரம்' : 'Staff profile'}
                  value={currentStaffId}
                  onChange={(e) => {
                    const targetStaffId = e.target.value;
                    switchWorkspaceStaff(targetStaffId);
                    const selectedStaff = staff.find(s => s.id === targetStaffId);
                    if (selectedStaff) {
                      addAuditLog('Role Switch', 'User', selectedStaff.id, `Simulated login changed to ${selectedStaff.name} (Role: ${selectedStaff.role})`);
                    }
                  }}
                >
                  {staff.map(member => (
                    <option key={member.id} value={member.id}>
                      {member.name} ({member.role.replace('_', ' ')})
                    </option>
                  ))}
                </select>}
                <div className="inv-avatar" aria-hidden="true">
                  {currentUser.name.split(' ').map(n => n[0]).join('')}
                </div>
              </div>

              {/* Language Selector */}
              <div className="flex items-center gap-1 bg-slate-100/80 p-1 rounded-2xl border border-slate-200/60 shadow-xs">
                <button
                  onClick={() => {
                    setLanguage('en');
                    addAuditLog('Language Changed', 'System', 'en', 'System language updated to English');
                  }}
                  className={`px-2.5 py-1 text-[11px] font-extrabold rounded-xl transition-all ${language === 'en' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  EN
                </button>
                <button
                  onClick={() => {
                    setLanguage('ta');
                    addAuditLog('Language Changed', 'System', 'ta', 'மாநில மொழி தமிழுக்கு மாற்றப்பட்டது');
                  }}
                  className={`px-3 py-1 text-[11px] font-extrabold rounded-xl transition-all ${language === 'ta' ? 'bg-white text-indigo-600 shadow-xs' : 'text-slate-500 hover:text-slate-800'}`}
                >
                  தமிழ்
                </button>
              </div>

              {/* Notification Center */}
              <NotificationCenterPanel
                notifications={notifications}
                userState={currentUserNotifState}
                onUpdateUserState={store.handleUpdateUserState}
                currentUser={currentUser}
                language={language}
                onOpenSettings={() => setIsNotificationSettingsOpen(true)}
                onActionNavigate={store.handleNotificationActionNavigate}
                inventory={inventory}
                purchaseOrders={purchaseOrders}
                onRequestDraftPo={setDraftPoItem}
              />

              <ScannerDialog
                inventory={inventory}
                language={language}
                currentUser={currentUser}
                onAddNewItem={(barcode) => setNewItemBarcode(barcode)}
                onScan={(item) => {
                  setActiveTab('inventory_mgmt');
                  setSearchQuery(item.sku);
                }}
              />
              <button
                onClick={() => setIsNotificationSettingsOpen(true)}
                className="p-3 bg-white border border-gray-200 rounded-2xl shadow-sm text-gray-500 hover:text-indigo-600 transition-colors cursor-pointer"
                title={t.notificationSettings}
                aria-label={t.notificationSettings}
              >
                <Settings2 size={20} />
              </button>
            </div>
          </div>
        </header>

        {/* Non-blocking Multi-Tab Conflict Banner */}
        {persistence.multiTabConflict && (
          <div
            role="alert"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300 bg-amber-50 px-4 py-3 text-xs font-semibold text-amber-900 shadow-xs"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0" />
              <span>{t['backup.multiTabBanner']}</span>
            </div>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="rounded-xl bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700 cursor-pointer"
            >
              {t['backup.reloadButton']}
            </button>
          </div>
        )}

        {/* Non-blocking One-Time Storage Unavailable Warning Banner */}
        {persistence.storageWarning && (
          <div
            role="status"
            className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-semibold text-rose-900 shadow-xs"
          >
            <div className="flex items-center gap-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{t['backup.storageUnavailableBanner']}</span>
            </div>
            <div className="flex items-center gap-2">
              {currentUser.role === 'admin' && (
                <button
                  type="button"
                  onClick={() => handleTabChange('data_backup')}
                  className="rounded-xl border border-rose-300 bg-white px-3 py-1 text-xs font-bold text-rose-700 hover:bg-rose-100 cursor-pointer"
                >
                  {t['backup.downloadButton']}
                </button>
              )}
              <button
                type="button"
                onClick={persistence.dismissStorageWarning}
                aria-label={t['toast.dismiss']}
                className="p-1 text-rose-600 hover:text-rose-800 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        <AnimatePresence mode="wait">
          <motion.div
            key={activeTab}
            className={activeTab === 'overview' || activeTab === 'inventory_mgmt' ? undefined : 'inv-workspace-page'}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.2 }}
          >
            <PageErrorBoundary resetKey={activeTab} language={language}>
              <Suspense fallback={<PageLoadingFallback />}>
              {activeTab === 'overview' && (
                <DashboardPage
                  inventory={inventory}
                  reorderPredictions={reorderPredictions}
                  varianceAnalysis={varianceAnalysis}
                  totalStats={totalStats}
                  auditLogs={auditLogs}
                  onViewAudit={() => handleTabChange('audit')}
                  language={language}
                  purchaseOrders={purchaseOrders}
                  currentUser={currentUser}
                  onRequestDraftPo={setDraftPoItem}
                />
              )}

              {activeTab === 'planning' && (
                <PlanningPage
                  inventory={inventory}
                  onAddOrder={store.handleAddPlannedOrder}
                  currentUser={currentUser}
                  language={language}
                />
              )}

              {activeTab === 'consumption' && (
                <ConsumptionPage
                  orders={orders}
                  onUpdateActuals={store.handleUpdateActuals}
                  currentUser={currentUser}
                  language={language}
                />
              )}

              {activeTab === 'inventory_mgmt' && (
                <ItemMasterPage
                  inventory={inventory}
                  categories={categories}
                  warehouses={warehouses}
                  currentUser={currentUser}
                  searchQuery={searchQuery}
                  onClearSearch={() => setSearchQuery('')}
                  onSearchChange={setSearchQuery}
                  onUpdateStock={store.handleUpdateStock}
                  onAddItem={store.handleAddItem}
                  canManageCategories={store.canManageCategories}
                  onSaveCategory={store.handleSaveItemCategory}
                  onClassifyItem={store.handleClassifyItem}
                  onStockAllocation={(id, trigger) => openStockAllocation({ kind: 'item', id }, trigger)}
                  onBulkImport={store.handleBulkImport}
                  onDeleteItem={store.handleDeleteItem}
                  salesOrders={salesOrders}
                  purchaseOrders={purchaseOrders}
                  addAuditLog={addAuditLog}
                  language={language}
                  developerToolsEnabled={!!notificationSettings.developerToolsEnabled && currentUser.role === 'admin'}
                  taxSettings={taxSettings}
                />
              )}

              {activeTab === 'warehouses' && (
                <WarehousesPage
                  warehouses={warehouses}
                  inventory={inventory}
                  currentUser={currentUser}
                  onAddWarehouse={store.handleAddWarehouse}
                  onUpdateWarehouse={store.handleUpdateWarehouse}
                  onStockAllocation={(id, trigger) => openStockAllocation({ kind: 'warehouse', id }, trigger)}
                  language={language}
                />
              )}

              {activeTab === 'adjustments' && <Phase3Workspace surface="stock" getSnapshot={store.persistence.getCurrentSnapshot}
                user={currentUser} execute={store.executeApproval} postEnabled={store.approvalPostEnabled} busy={store.approvalBusy} />}
              {activeTab === 'adjustments' && (
                <AdjustmentsPage
                  adjustments={adjustments}
                  inventory={inventory}
                  warehouses={warehouses}
                  currentUser={currentUser}
                  onAddAdjustment={store.handleAddAdjustment}
                  language={language}
                />
              )}

              {activeTab === 'batches' && (
                <BatchesPage
                  batches={batches}
                  inventory={inventory}
                  warehouses={warehouses}
                  currentUser={currentUser}
                  checkPermission={checkPermission}
                  onAddBatch={store.handleAddBatch}
                  onBulkImportBatches={store.handleBulkImportBatches}
                  onRecallBatch={store.handleRecallBatch}
                  getTraceSnapshot={store.persistence.getCurrentSnapshot}
                  language={language}
                  now={now}
                />
              )}

              {activeTab === 'purchase' && <Phase3Workspace surface="purchase" getSnapshot={store.persistence.getCurrentSnapshot}
                user={currentUser} execute={store.executeApproval} postEnabled={store.approvalPostEnabled} busy={store.approvalBusy} />}
              {activeTab === 'purchase' && (
                <PurchasePage
                  purchaseOrders={purchaseOrders}
                  salesOrders={salesOrders}
                  categories={rootCategories}
                  auditLogs={reportAuditLogs}
                  invoices={invoices}
                  onAuditThreeWayMatch={addAuditLog}
                  onCreatePlannerDrafts={store.handleCreatePlannerDrafts}
                  suppliers={suppliers}
                  inventory={inventory}
                  warehouses={warehouses}
                  currentUser={currentUser}
                  onAddPO={store.handleAddPO}
                  onAddSupplier={store.handleAddSupplier}
                  onReceivePO={store.handleReceivePO}
                  language={language}
                  preloadedPOItem={preloadedPOItem}
                  onClearPreloadedPO={() => setPreloadedPOItem(null)}
                  now={now}
                  searchQuery={searchQuery}
                  onClearSearch={() => setSearchQuery('')}
                />
              )}

              {activeTab === 'sales' && (
                <SalesPage
                  salesOrders={salesOrders}
                  inventory={inventory}
                  customers={customers}
                  invoices={invoices}
                  payments={payments}
                  warehouses={warehouses}
                  ewayBills={ewayBills}
                  currentUser={currentUser}
                  onGenerateEwb={store.handleGenerateEwbForInvoice}
                  onUpdateEwbVehicle={store.handleUpdateEwbVehicle}
                  onCancelEwb={store.handleCancelEwb}
                  ewbSettings={ewbSettings}
                  taxSettings={taxSettings}
                  onUpdateSOStatus={store.handleUpdateSOStatus}
                  onGenerateIRN={store.handleGenerateIRN}
                  onOpenPaymentReminder={store.handleOpenPaymentReminder}
                  onAddNewItem={(barcode) => setNewItemBarcode(barcode)}
                  addAuditLog={addAuditLog}
                  language={language}
                  onAddSO={store.handleAddSO}
                  savedDraft={store.savedSalesDraft}
                  recordedOrderIds={recordedOrderIds}
                  onStockAllocation={openStockAllocation}
                  onSalesDraftCommand={store.canPersistSalesDraft ? store.handleSalesDraftCommand : undefined}
                  now={now}
                  deliveryFollowUpDays={notificationSettings.deliveryFollowUpDays}
                />
              )}

              {activeTab === 'billing' && (
                <div hidden={billingView !== 'invoices'}>
                  <Phase3Workspace surface="sales" getSnapshot={store.persistence.getCurrentSnapshot}
                    user={currentUser} execute={store.executeApproval} postEnabled={store.approvalPostEnabled} busy={store.approvalBusy} />
                </div>
              )}
              {activeTab === 'billing' && (
                <BillingPage
                  view={billingView}
                  invoiceReference={invoiceReference}
                  onClearInvoiceReference={() => setInvoiceReference('')}
                  invoices={invoices}
                  setInvoices={setInvoices}
                  payments={payments}
                  customers={customers}
                  salesOrders={salesOrders}
                  setSalesOrders={setSalesOrders}
                  inventory={inventory}
                  purchaseOrders={purchaseOrders}
                  suppliers={suppliers}
                  warehouses={warehouses}
                  ewayBills={ewayBills}
                  ewbSettings={ewbSettings}
                  taxSettings={taxSettings}
                  onGenerateEwb={store.handleGenerateEwbForInvoice}
                  onUpdateEwbVehicle={store.handleUpdateEwbVehicle}
                  onCancelEwb={store.handleCancelEwb}
                  onGenerateIRN={store.handleGenerateIRN}
                  language={language}
                  currentUser={currentUser}
                  onAddPayment={store.handleAddPayment}
                  getInvoiceView={store.getWorkspaceInvoiceView}
                  onOpenPaymentReminder={store.handleOpenPaymentReminder}
                  onAddCustomer={store.handleAddCustomer}
                  addAuditLog={addAuditLog}
                  checkPermission={(perm) => checkPermission(perm as PermissionKey)}
                  now={now}
                  deliveryFollowUpDays={notificationSettings.deliveryFollowUpDays}
                />
              )}

              {activeTab === 'approval_workflow' && <Phase3Workspace surface="approvals" getSnapshot={store.persistence.getCurrentSnapshot}
                user={currentUser} execute={store.executeApproval} postEnabled={store.approvalPostEnabled} busy={store.approvalBusy} />}
              {activeTab === 'audit' && showAuditHistory && (
                <AuditLogsPage logs={auditLogs} user={currentUser} language={language} />
              )}

              {activeTab === 'risk_inbox' && (
                <RiskInboxPage
                  inventory={inventory}
                  adjustments={adjustments}
                  salesOrders={salesOrders}
                  purchaseOrders={purchaseOrders}
                  invoices={invoices}
                  auditLogs={reportAuditLogs}
                  suppliers={suppliers}
                  currentUser={currentUser}
                  now={now}
                />
              )}

              {activeTab === 'staff' && (
                <StaffPage
                  canManageStaff={checkPermission('manageStaff')}
                  currentUser={currentUser}
                  staff={staff}
                  onUpdateStaff={store.handleUpdateStaff}
                  onAddStaff={store.handleAddStaff}
                  addAuditLog={addAuditLog}
                  language={language}
                  onSimulateSwitchUser={switchWorkspaceStaff}
                />
              )}

              {activeTab === 'customer_intelligence' && showCustomerIntelligence && (
                <CustomerIntelligencePage
                  customers={customers}
                  salesOrders={salesOrders}
                  invoices={invoices}
                  payments={payments}
                  inventory={inventory}
                  warehouses={warehouses}
                  taxSettings={taxSettings}
                  language={language}
                  currentUser={currentUser}
                  now={now}
                />
              )}

              {activeTab === 'reports' && (
                <AnalyticsPage
                  inventory={inventory}
                  invoices={invoices}
                  payments={payments}
                  now={now}
                  lastSavedAt={persistence.lastSavedAt}
                  salesOrders={salesOrders}
                  purchaseOrders={purchaseOrders}
                  suppliers={suppliers}
                  orders={orders}
                  customers={customers}
                  varianceAnalysis={varianceAnalysis}
                  batches={batches}
                  categories={rootCategories}
                  language={language}
                  currentUser={currentUser}
                  addAuditLog={addAuditLog}
                  adaptiveSettings={adaptiveSettings}
                  onApplyAdaptiveSettings={store.handleApplyAdaptiveSettings}
                />
              )}

              {activeTab === 'dead_damaged' && <Phase3Workspace surface="quarantine" getSnapshot={store.persistence.getCurrentSnapshot}
                user={currentUser} execute={store.executeApproval} postEnabled={store.approvalPostEnabled} busy={store.approvalBusy} />}
              {activeTab === 'dead_damaged' && (
                <DeadStockPage
                  inventory={inventory}
                  adjustments={adjustments}
                  warehouses={warehouses}
                  categories={rootCategories}
                  salesOrders={salesOrders}
                  orders={orders}
                  purchaseOrders={purchaseOrders}
                  currentUser={currentUser}
                  onAddAdjustment={store.handleAddDeadStockAdjustment}
                  onUpdateAdjustmentDisposition={store.handleUpdateAdjustmentDisposition}
                  now={now}
                />
              )}

              {activeTab === 'branch_sync' && (
                <BranchSyncPage
                  inventory={inventory}
                  warehouses={warehouses}
                  stockLevels={stockLevels}
                  transfers={transfers}
                  syncStatuses={syncStatuses}
                  onAddWarehouse={store.handleAddBranchWarehouse}
                  onAddTransfer={store.handleAddTransfer}
                  onUpdateTransferStatus={store.handleUpdateTransferStatus}
                  onSyncBranch={store.handleSyncBranch}
                  onSyncAllBranches={store.handleSyncAllBranches}
                  checkPermission={(perm) => checkPermission(perm as PermissionKey)}
                  addAuditLog={addAuditLog}
                  ewayBills={ewayBills}
                  currentUser={currentUser}
                  language={language}
                  onGenerateEwb={store.handleGenerateEwbForTransfer}
                  onUpdateEwbVehicle={store.handleUpdateEwbVehicle}
                  onCancelEwb={store.handleCancelEwb}
                  now={now}
                  stuckTransferDays={notificationSettings.stuckTransferDays}
                />
              )}

              {activeTab === 'data_backup' && (
                <DataBackupPage
                  currentUser={currentUser}
                  language={language}
                  storageAvailable={persistence.storageAvailable}
                  storageKind={persistence.storageKind}
                  lastSavedAt={persistence.lastSavedAt}
                  lastSavedBytes={persistence.lastSavedBytes}
                  revision={persistence.revision}
                  hasPreviousSnapshot={persistence.hasPreviousSnapshot}
                  getCurrentSnapshot={persistence.getCurrentSnapshot}
                  onDownloadBackup={store.handleDownloadBackup}
                  onMergeBackup={store.handleMergeBackup}
                  onUndoMerge={store.handleUndoMerge}
                  onClearSavedData={store.handleClearSavedData}
                  onNavigateHome={() => handleTabChange('overview')}
                />
              )}

              {activeTab === 'mcp_connection' && <McpConnectionPage />}

              {activeTab === 'self_test' && (
                <SelfTestPage
                  currentUser={currentUser}
                  onNavigateHome={() => handleTabChange('overview')}
                />
              )}
              </Suspense>
            </PageErrorBoundary>
          </motion.div>
        </AnimatePresence>
      </main>

      {allocationDialog && (
        <StockAllocationDialog
          key={allocationDialog.scope.kind + ':' + allocationDialog.scope.id}
          open={allocationContextCurrent && allocationDialog.open}
          onClose={() => setAllocationDialog(current => current && { ...current, open: false })}
          onClosed={() => setAllocationDialog(current => current === allocationDialog ? undefined : current)}
          finalFocus={allocationTrigger}
          scope={allocationDialog.scope}
          language={language}
          inventory={inventory}
          warehouses={warehouses}
          stockLevels={stockLevels}
          batches={batches}
          orders={canViewAllocationSales ? salesOrders : []}
          customers={canViewAllocationSales ? customers : []}
          data={allocationContextCurrent ? store.salesAllocation : undefined}
          canViewSalesDetails={!!canViewAllocationSales}
          getEvidence={store.getStockAllocationEvidence}
          onReservation={allocationContextCurrent && store.canPersistSalesDraft && allocationDialog.scope.kind === 'draft' &&
            store.savedSalesDraft?.id === allocationDialog.scope.id
            ? command => store.handleSalesDraftCommand({ kind: 'reservation', command }, crypto.randomUUID())
            : undefined}
        />
      )}

      {/* Global Notification Settings Modal */}
      <NotificationSettingsModal
        isOpen={isNotificationSettingsOpen}
        onClose={() => setIsNotificationSettingsOpen(false)}
        settings={notificationSettings}
        onSave={store.handleSaveNotificationSettings}
        currentUser={currentUser}
        language={language}
      />

      {/* One-Click Draft PO Dialog */}
      <DraftPoDialog
        item={draftPoItem}
        suppliers={suppliers}
        purchaseOrders={purchaseOrders}
        language={language}
        onClose={() => setDraftPoItem(null)}
        onCreateDraftPo={handleConfirmDraftPo}
      />

      {/* Permission-gated Add Item Dialog pre-filled from unknown barcode scans */}
      {newItemBarcode !== null && (
        <Suspense fallback={null}>
          <LazyAddItemDialog
            hideTrigger
            externalOpen
            onExternalOpenChange={(isOpen) => {
              if (!isOpen) setNewItemBarcode(null);
            }}
            initialBarcode={newItemBarcode}
            onAdd={(item) => {
              store.handleAddItem(item);
              setNewItemBarcode(null);
            }}
            categories={categories}
            currentUser={currentUser}
            language={language}
          />
        </Suspense>
      )}

      {/* Global Toast Host */}
      <ToastHost language={language} />
    </div>
  );
}
