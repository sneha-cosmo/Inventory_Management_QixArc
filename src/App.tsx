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
  ArrowLeftRight,
  Clock,
  Users,
  FlaskConical,
  Database,
  X
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';

import { INITIAL_STAFF, INITIAL_AUDIT_LOGS } from './constants';
import { LOCALES } from './locales';
import { PermissionKey } from './rules/permissions';
import { InventoryItem } from './types';
import { useInventoryStore } from './hooks/useInventoryStore';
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
    <div className="min-h-screen bg-[#F8F9FA] text-[#1A1A1A] font-sans">
      {/* Sidebar Navigation */}
      <div className="fixed left-0 top-0 h-full w-64 bg-white border-r border-gray-200 flex flex-col z-10 hidden lg:flex">
        <div className="flex items-center gap-3 p-6 pb-4 shrink-0">
          <div className="bg-indigo-600 p-2 rounded-lg">
            <Package className="text-white w-6 h-6" />
          </div>
          <h1 className="font-bold text-xl tracking-tight">InvPredict</h1>
        </div>

        <nav className="flex-1 space-y-1 overflow-y-auto px-6 py-2">
          <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 px-4">Main</p>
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

          <div className="pt-4 pb-2">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 px-4">Inventory</p>
          </div>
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

          <div className="pt-4 pb-2">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 px-4">Orders</p>
          </div>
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

          <div className="pt-4 pb-2">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 px-4">Financials</p>
          </div>
          <NavButton
            active={activeTab === 'billing'}
            onClick={() => setActiveTab('billing')}
            icon={<Layers size={18} />}
            label={t.billingPayments}
          />

          <div className="pt-4 pb-2">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 px-4">Production</p>
          </div>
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

          <div className="pt-4 pb-2">
            <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest mb-2 px-4">System</p>
          </div>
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

        <div className="p-6 pt-3 shrink-0 border-t border-gray-100 bg-white">
          <div className="bg-indigo-50 p-4 rounded-xl border border-indigo-100">
            <p className="text-xs font-semibold text-indigo-600 uppercase tracking-wider mb-1">{t.systemStatus}</p>
            <div className="flex items-center gap-2">
              <div className="w-2 h-2 bg-green-500 rounded-full animate-pulse" />
              <span className="text-sm font-medium text-indigo-900">{t.liveMonitoring}</span>
            </div>
          </div>
        </div>
      </div>

      {/* Main Content */}
      <main className="lg:ml-64 p-8">
        <header className="flex justify-between items-center mb-8">
          <div>
            <h2 className="text-3xl font-bold tracking-tight">
              {activeTab === 'overview' && t.dashboardOverview}
              {activeTab === 'planning' && t.productPlanning}
              {activeTab === 'consumption' && t.actualConsumption}
              {activeTab === 'inventory_mgmt' && t.itemMasterList}
              {activeTab === 'reports' && t.analyticsReports}
              {activeTab === 'warehouses' && t.warehouseManagement}
              {activeTab === 'adjustments' && t.inventoryAdjustments}
              {activeTab === 'batches' && t.batchExpiryTracking}
              {activeTab === 'purchase' && t.purchaseOrders}
              {activeTab === 'sales' && t.salesOrders}
              {activeTab === 'billing' && t.billingPayments}
              {activeTab === 'staff' && t.staffRolePermissions}
              {activeTab === 'audit' && t.systemAuditLogs}
              {activeTab === 'dead_damaged' && t.deadStockDamagedGoods}
              {activeTab === 'data_backup' && t.dataBackupNav}
              {activeTab === 'self_test' && 'Rules Diagnostic Self-Test (/self-test)'}
            </h2>
            <p className="text-gray-500 mt-1">
              {activeTab === 'overview' && t.realTimeMonitoring}
              {activeTab === 'planning' && t.enterPlannedItems}
              {activeTab === 'consumption' && t.recordActualQuantities}
              {activeTab === 'inventory_mgmt' && t.manageYourItem}
              {activeTab === 'reports' && t.detailedBreakdownOfCost}
              {activeTab === 'warehouses' && t.trackStockAcross}
              {activeTab === 'adjustments' && t.recordStockCorrections}
              {activeTab === 'batches' && t.monitorBatchNumbers}
              {activeTab === 'purchase' && t.manageSuppliers}
              {activeTab === 'sales' && t.trackSalesOrders}
              {activeTab === 'billing' && t.manageInvoices}
              {activeTab === 'staff' && t.configurePermissions}
              {activeTab === 'audit' && t.reviewAllSystem}
              {activeTab === 'dead_damaged' && t.agedObsoleteStock}
              {activeTab === 'data_backup' && t.dataBackupSubtitle}
              {activeTab === 'self_test' && 'Live verification of business formulas, FIFO valuation, GST calculations, and safety rules'}
            </p>
          </div>

          <div className="flex items-center gap-3">
            {/* Interactive Sandbox Role Switcher */}
            <div className="flex items-center gap-2 bg-indigo-50/70 border border-indigo-100 px-3 py-1.5 rounded-2xl shadow-sm">
              <div className="hidden md:flex flex-col text-right">
                <span className="text-xs font-bold text-slate-800 leading-none">{currentUser.name}</span>
                <span className="text-[9px] font-bold text-indigo-600 uppercase tracking-wider mt-0.5">{currentUser.role.replace('_', ' ')}</span>
              </div>
              <select
                className="h-8 text-xs font-semibold rounded-xl bg-white border border-indigo-200 text-slate-700 focus:outline-none px-2 py-0.5 cursor-pointer shadow-sm"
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
              <div className="w-8 h-8 rounded-xl bg-indigo-600 text-white font-extrabold text-xs flex items-center justify-center shadow-md shadow-indigo-100 select-none">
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
                  language={language}
                  now={now}
                />
              )}

              {activeTab === 'purchase' && (
                <PurchasePage
                  purchaseOrders={purchaseOrders}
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
                  onOpenPaymentReminder={store.handleOpenPaymentReminder}
                  onAddCustomer={store.handleAddCustomer}
                  addAuditLog={addAuditLog}
                  checkPermission={(perm) => checkPermission(perm as PermissionKey)}
                  now={now}
                  deliveryFollowUpDays={notificationSettings.deliveryFollowUpDays}
                />
              )}

              {activeTab === 'audit' && (
                <AuditLogsPage logs={auditLogs} language={language} />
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

              {activeTab === 'reports' && (
                <AnalyticsPage
                  inventory={inventory}
                  salesOrders={salesOrders}
                  purchaseOrders={purchaseOrders}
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
