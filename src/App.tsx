import React, { Suspense, useEffect, useRef, useState } from 'react';
import {
  LayoutDashboard,
  Package,
  AlertTriangle,
  RefreshCcw,
  ClipboardList,
  CheckCircle2,
  Settings2,
  Truck,
  ShoppingCart,
  Store,
  BarChart3,
  Layers,
  ShieldCheck,
  ShieldAlert,
  ArrowLeftRight,
  Clock,
  Users,
  FlaskConical,
  Database,
  Menu,
  Search,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

import { INITIAL_STAFF, INITIAL_AUDIT_LOGS } from './constants';
import { LOCALES } from './locales';
import { PermissionKey } from './rules/permissions';
import { canViewRiskInbox } from './rules/riskInboxAccess';
import { canViewCustomerIntelligence } from './rules/customerIntelligenceAccess';
import { InventoryItem } from './types';
import { useInventoryStore } from './hooks/useInventoryStore';
import Phase3Workspace from './components/Phase3Workspace';
import { BackupSnapshot, migrateSnapshot, validateSnapshot } from './persistence/snapshot';
import {
  SnapshotStorage,
  createDefaultSnapshotStorage
} from './persistence/snapshotStorage';
import { NavButton } from './components/shared/NavButton';
import { ScannerDialog } from './components/shared/ScannerDialog';
import { NotificationCenterPanel } from './components/NotificationCenterPanel';
import { NotificationSettingsModal } from './components/NotificationSettingsModal';
import { DraftPoDialog } from './components/DraftPoDialog';
import { ToastHost } from './components/shared/ToastHost';
import { PageErrorBoundary } from './components/shared/PageErrorBoundary';
import { notify } from './utils/toastBus';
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
  initialHasPrevious
}: {
  initialSnapshot: BackupSnapshot | null;
  storage: SnapshotStorage;
  initialStorageAvailable: boolean;
  initialHasPrevious: boolean;
}) {
  const store = useInventoryStore({
    initialSnapshot,
    storage,
    initialStorageAvailable,
    initialHasPrevious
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
    ewayBills,
    ewbSettings,
    taxSettings,
    activeTab,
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
    reorderPredictions,
    varianceAnalysis,
    totalStats,
    addAuditLog,
    checkPermission,
    now,
    persistence
  } = store;

  const t = LOCALES[language];
  const showRiskInbox = canViewRiskInbox(currentUser);
  const showCustomerIntelligence = canViewCustomerIntelligence(currentUser);
  const [navigationOpen, setNavigationOpen] = useState(false);
  const [itemSearch, setItemSearch] = useState('');
  const navigationToggle = useRef<HTMLButtonElement>(null);

  const closeNavigation = () => {
    setNavigationOpen(false);
    navigationToggle.current?.focus();
  };

  const [draftPoItem, setDraftPoItem] = useState<InventoryItem | null>(null);
  const [newItemBarcode, setNewItemBarcode] = useState<string | null>(null);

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

        <nav className="inv-navigation" aria-label={language === 'ta' ? 'முதன்மை வழிசெலுத்தல்' : 'Main navigation'}
          onClick={event => {
            if (navigationOpen && (event.target as Element).closest('button')) closeNavigation();
          }}
        >
          <p className="inv-nav-group">Main</p>
          <NavButton
            active={activeTab === 'overview'}
            onClick={() => setActiveTab('overview')}
            icon={<LayoutDashboard size={18} />}
            label={t.dashboard}
          />
          <NavButton
            active={activeTab === 'reports'}
            onClick={() => setActiveTab('reports')}
            icon={<BarChart3 size={18} />}
            label={t.analytics}
          />

          {showCustomerIntelligence && (
            <NavButton
              active={activeTab === 'customer_intelligence'}
              onClick={() => handleTabChange('customer_intelligence')}
              icon={<Users size={18} />}
              label="Customer Intelligence"
            />
          )}

          <p className="inv-nav-group">Inventory</p>
          <NavButton
            active={activeTab === 'inventory_mgmt'}
            onClick={() => setActiveTab('inventory_mgmt')}
            icon={<Package size={18} />}
            label={t.itemMaster}
          />
          <NavButton
            active={activeTab === 'warehouses'}
            onClick={() => setActiveTab('warehouses')}
            icon={<Store size={18} />}
            label={t.warehouses}
          />
          <NavButton
            active={activeTab === 'branch_sync'}
            onClick={() => setActiveTab('branch_sync')}
            icon={<RefreshCcw size={18} />}
            label={t.branchSync}
          />
          <NavButton
            active={activeTab === 'adjustments'}
            onClick={() => setActiveTab('adjustments')}
            icon={<ArrowLeftRight size={18} />}
            label={t.adjustments}
          />
          <NavButton
            active={activeTab === 'batches'}
            onClick={() => setActiveTab('batches')}
            icon={<Clock size={18} />}
            label={t.batchTracking}
          />
          <NavButton
            active={activeTab === 'dead_damaged'}
            onClick={() => setActiveTab('dead_damaged')}
            icon={<AlertTriangle size={18} />}
            label={t.deadDamagedStock}
          />

          <p className="inv-nav-group">Orders</p>
          <NavButton
            active={activeTab === 'purchase'}
            onClick={() => setActiveTab('purchase')}
            icon={<Truck size={18} />}
            label={t.purchasePo}
          />
          <NavButton
            active={activeTab === 'sales'}
            onClick={() => setActiveTab('sales')}
            icon={<ShoppingCart size={18} />}
            label={t.salesOrders}
          />

          <p className="inv-nav-group">Financials</p>
          <NavButton
            active={activeTab === 'billing'}
            onClick={() => setActiveTab('billing')}
            icon={<Layers size={18} />}
            label={t.billingPayments}
          />

          <p className="inv-nav-group">Production</p>
          <NavButton
            active={activeTab === 'planning'}
            onClick={() => setActiveTab('planning')}
            icon={<ClipboardList size={18} />}
            label={t.planning}
          />
          <NavButton
            active={activeTab === 'consumption'}
            onClick={() => setActiveTab('consumption')}
            icon={<CheckCircle2 size={18} />}
            label={t.consumption}
          />

          <p className="inv-nav-group">System</p>
          <NavButton
            active={activeTab === 'staff'}
            onClick={() => setActiveTab('staff')}
            icon={<Users size={18} />}
            label={t.staffPermissions}
          />
          <NavButton
            active={activeTab === 'audit'}
            onClick={() => handleTabChange('audit')}
            icon={<ShieldCheck size={18} />}
            label={t.auditLogs}
          />
          {showRiskInbox && (
            <NavButton
              active={activeTab === 'risk_inbox'}
              onClick={() => handleTabChange('risk_inbox')}
              icon={<ShieldAlert size={18} />}
              label="Risk Inbox"
            />
          )}
          {currentUser.role === 'admin' && (
            <>
              <NavButton
                active={activeTab === 'data_backup'}
                onClick={() => handleTabChange('data_backup')}
                icon={<Database size={18} />}
                label={t.dataBackupNav}
              />
              <NavButton
                active={activeTab === 'self_test'}
                onClick={() => handleTabChange('self_test')}
                icon={<FlaskConical size={18} />}
                label="Rules Self-Test"
              />
            </>
          )}
        </nav>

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

      <main className="inv-main" data-workspace-page={activeTab}>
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
              {activeTab === 'billing' && t.billingPayments}
              {activeTab === 'staff' && t.staffRolePermissions}
              {activeTab === 'audit' && t.systemAuditLogs}
              {activeTab === 'risk_inbox' && 'Risk Inbox'}
              {activeTab === 'dead_damaged' && t.deadStockDamagedGoods}
              {activeTab === 'data_backup' && t.dataBackupNav}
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
              {activeTab === 'billing' && t.manageInvoices}
              {activeTab === 'staff' && t.configurePermissions}
              {activeTab === 'audit' && t.reviewAllSystem}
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
              {/* Interactive Sandbox Role Switcher */}
              <div className="inv-profile">
                <select
                  className="inv-profile-select" aria-label={language === 'ta' ? 'பணியாளர் சுயவிவரம்' : 'Staff profile'}
                  value={currentStaffId}
                  onChange={(e) => {
                    const targetStaffId = e.target.value;
                    setCurrentStaffId(targetStaffId);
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
                </select>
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
                  categories={categories}
                  auditLogs={auditLogs}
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
                  now={now}
                  deliveryFollowUpDays={notificationSettings.deliveryFollowUpDays}
                />
              )}

              {activeTab === 'billing' && <Phase3Workspace surface="sales" getSnapshot={store.persistence.getCurrentSnapshot}
                user={currentUser} execute={store.executeApproval} postEnabled={store.approvalPostEnabled} busy={store.approvalBusy} />}
              {activeTab === 'billing' && (
                <BillingPage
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

              {activeTab === 'audit' && <Phase3Workspace surface="approvals" getSnapshot={store.persistence.getCurrentSnapshot}
                user={currentUser} execute={store.executeApproval} postEnabled={store.approvalPostEnabled} busy={store.approvalBusy} />}
              {activeTab === 'audit' && (
                <AuditLogsPage logs={auditLogs} language={language} />
              )}

              {activeTab === 'risk_inbox' && (
                <RiskInboxPage
                  inventory={inventory}
                  adjustments={adjustments}
                  salesOrders={salesOrders}
                  purchaseOrders={purchaseOrders}
                  invoices={invoices}
                  auditLogs={auditLogs}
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
                  onSimulateSwitchUser={setCurrentStaffId}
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
                  categories={categories}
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
                  categories={categories}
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
