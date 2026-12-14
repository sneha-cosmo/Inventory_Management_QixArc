import { useState, useMemo, useEffect, useRef, useCallback } from 'react';
import { useWorkspaceNavigation } from '../navigation/useWorkspaceNavigation';
import {
  Warehouse,
  Supplier,
  Category,
  Batch,
  PurchaseOrder,
  SalesOrder,
  InventoryAdjustment,
  AuditLog,
  InventoryItem,
  ProductionOrder,
  ReorderPrediction,
  VarianceAnalysis,
  Customer,
  Invoice,
  Payment,
  Staff,
  StockTransfer,
  BranchSyncStatus,
  StockLevel,
  EwayBill,
  EwayBillSettings
} from '../types';
import {
  createSeedData,
  INITIAL_INVENTORY,
  INITIAL_ORDERS,
  INITIAL_WAREHOUSES,
  INITIAL_CATEGORIES,
  INITIAL_CUSTOMERS,
  INITIAL_INVOICES,
  INITIAL_PAYMENTS,
  INITIAL_SALES_ORDERS,
  INITIAL_SUPPLIERS,
  INITIAL_PURCHASE_ORDERS,
  INITIAL_ADJUSTMENTS,
  INITIAL_EWAY_BILLS,
  INITIAL_BATCHES,
  INITIAL_STAFF,
  INITIAL_AUDIT_LOGS,
  INITIAL_TRANSFERS,
  INITIAL_SYNC_STATUSES
} from '../constants';
import { Language } from '../locales';
import type { DuplicatePolicy } from '../utils/bulkImport';
import { notify } from '../utils/toastBus';
import type { BatchDuplicatePolicy } from '../utils/batchImport';
import type {
  EwayBillGeneratePayload,
  EwayBillVehicleUpdatePayload,
  EwayBillCancelPayload
} from '../components/EwayBillPanel';
import { createEwayBillProvider } from '../services/ewayBillProvider';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../rules/ewayBill';
import {
  NotificationSettings,
  DEFAULT_NOTIFICATION_SETTINGS,
  UserNotificationState,
  INITIAL_USER_NOTIFICATION_STATE,
  generateNotifications,
  AppNotification
} from '../utils/notificationCenter';
import { Clock as AppClock } from '../rules/clock';
import { calculateReorderLevel, validateSaleQuantity } from '../rules/stock';
import { calculateCostVariance } from '../rules/valuation';
import { TaxSettings, DEFAULT_TAX_SETTINGS } from '../rules/tax';
import { createInvoiceFromSalesOrder } from '../rules/invoice';
import {
  computeSimulatedAckNumber,
  computeSimulatedIrn,
  evaluateEinvoiceReadiness
} from '../rules/einvoice';
import {
  can,
  PermissionKey,
  ActionName,
  ActionGateResult,
  UserLike,
  evaluateActionGate,
  guardAction
} from '../rules/permissions';
import { createAuditEvent } from '../rules/audit';
import { canViewAuditHistory, purchaseReceiptReportEvents } from '../rules/auditAccess';
import { workspaceInvoiceView, workspacePaymentAllowed } from '../services/workspaceCreditBalances';
import { ApprovalError, type ApprovalCommand } from '../rules/approvalWorkflow';
import { createWorkspaceApprovalAdapter } from '../services/workspaceApprovalAdapter';
import { phase2Policies } from '../services/phase2Policies';
import { permitsFixturePosting } from '../services/phase3PostingAccess';
import { planSaleStock } from '../rules/saleStockPosting';
import { hasRecalledStock, planBatchRecall } from '../rules/batchRecall';
import { normalizePostingRecords } from '../persistence/postingRecords';
import { commitBackupMerge, commitBackupUndo } from '../services/backupTransactions';
import { clearRiskInboxReviews } from '../persistence/riskInboxReviews';
import { applyAutoDeliveryRule } from '../rules/derived';
import { draftPoBlockReason, isValidDraftPoInput } from '../rules/reorderPo';
import { amountPaise, validatePlannerDrafts, type PlannerDraftRequest } from '../rules/replenishmentPlanner';
import {
  formatReminderInr,
  prepareCustomerPaymentReminder
} from '../rules/paymentReminder';
import { useNow } from './useNow';
import {
  BACKUP_LOCAL_STORAGE_KEYS,
  BackupSnapshot,
  MergePlan,
  PersistedStoreData,
  buildDefaultStockLevels,
  buildSnapshot,
  ensureUniqueId,
  estimateSnapshotBytes,
  nextSequenceId,
  serializeSnapshot
} from '../persistence/snapshot';
import {
  SnapshotStorage,
  SnapshotStorageError,
  createDefaultSnapshotStorage,
  saveCurrentSnapshot
} from '../persistence/snapshotStorage';

import {
  canManageItemCategories, importedCategoryId, normalizeCategory, sameClassification,
  validateCategory, validateItemClassification, type CategorySaveResult, type ItemClassification
} from '../rules/itemCategories';
import type { RemoteCategoryWriters } from '../lib/remote/types';
import { hasSalesHold } from '../rules/stockAllocation/salesDrafts';
import { allocationPolicyKey, readAllocationBalances } from '../rules/stockAllocation/contracts';
import { projectItemAllocation, projectWarehouseAllocation } from '../rules/stockAllocation/availability';
import { verifySalesStockEvidence } from '../rules/stockAllocation/positionEvidence';
import { transactSalesAllocation, type SalesAllocationCommand, type SalesStockEvidence } from '../services/stockAllocationTransactions';

export interface UseInventoryStoreOptions {
  categoryWriters?: RemoteCategoryWriters;
  salesStockEvidence?: SalesStockEvidence;
  initialSnapshot?: BackupSnapshot | null;
  storage?: SnapshotStorage;
  initialStorageAvailable?: boolean;
  initialHasPrevious?: boolean;
}

export interface DownloadBackupResult {
  snapshot: BackupSnapshot;
  json: string;
  filename: string;
}

export type MergeBackupResult =
  | { ok: true; plan: MergePlan; addedCount: number }
  | {
      ok: false;
      reason: 'denied' | 'blocking_errors' | 'nothing_to_add' | 'previous_save_failed' | 'conflict' | 'storage_failed' | 'mirror_failed';
      plan?: MergePlan;
    };

export type UndoMergeResult = { ok: true } | { ok: false; reason: 'denied' | 'no_previous' | 'conflict' | 'storage_failed' | 'mirror_failed' };

export type ClearSavedDataResult = { ok: true } | { ok: false; reason: 'denied' | 'risk_reviews_unavailable' };

function resolveDefaultAdminId(staffList: Staff[]): string {
  const primary = staffList.find(s => s.id === 'STF-001' && s.role === 'admin');
  if (primary) return primary.id;
  const firstAdmin = staffList.find(s => s.role === 'admin');
  if (firstAdmin) return firstAdmin.id;
  return staffList[0]?.id || 'STF-001';
}

function readBackupLocalStorage(): Record<string, string> {
  const out: Record<string, string> = {};
  if (typeof window === 'undefined') return out;
  try {
    for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
      const value = window.localStorage.getItem(key);
      if (typeof value === 'string') {
        out[key] = value;
      }
    }
  } catch {
    // Ignore restricted storage access
  }
  return out;
}

function writeBackupLocalStorage(map: Record<string, string>): boolean {
  if (typeof window === 'undefined') return true;
  try {
    for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
      if (Object.prototype.hasOwnProperty.call(map, key) && typeof map[key] === 'string') {
        window.localStorage.setItem(key, map[key]);
      } else window.localStorage.removeItem(key);
    }
    return true;
  } catch {
    return false;
  }
}

function clearBackupLocalStorage(): void {
  if (typeof window === 'undefined') return;
  try {
    for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore restricted storage access
  }
}

/**
 * Unified React hook for UI control gating.
 * Built directly on evaluateActionGate() / can() from src/rules/permissions.ts,
 * the exact same function enforced by handlers via guardAction().
 */
export function useActionGate(
  user: UserLike | null | undefined,
  action: ActionName,
  language: string = 'en'
): ActionGateResult {
  return useMemo(
    () => evaluateActionGate(user, action, language),
    [user, action, language]
  );
}

export function useInventoryStore(options?: UseInventoryStoreOptions) {
  const initData = options?.initialSnapshot?.data;
  const readOnlyWorkspace = initData?.staff.some(member => member.readOnlyWorkspace) ?? false;
  const storageRef = useRef<SnapshotStorage>(options?.storage ?? createDefaultSnapshotStorage());

  const [inventory, setInventory] = useState<InventoryItem[]>(() => initData?.inventory ?? INITIAL_INVENTORY);
  const [orders, setOrders] = useState<ProductionOrder[]>(() => initData?.orders ?? INITIAL_ORDERS);
  const [adaptiveSettings, setAdaptiveSettings] = useState<Record<string, number>>(
    () => initData?.adaptiveSettings ?? {}
  );
  const [warehouses, setWarehouses] = useState<Warehouse[]>(() => initData?.warehouses ?? INITIAL_WAREHOUSES);
  const [categories, setCategories] = useState<Category[]>(() => initData?.categories ?? INITIAL_CATEGORIES);
  const [suppliers, setSuppliers] = useState<Supplier[]>(() => initData?.suppliers ?? INITIAL_SUPPLIERS);
  const [customers, setCustomers] = useState<Customer[]>(() => initData?.customers ?? INITIAL_CUSTOMERS);
  const [invoices, setInvoices] = useState<Invoice[]>(() => initData?.invoices ?? INITIAL_INVOICES);
  const [payments, setPayments] = useState<Payment[]>(() => initData?.payments ?? INITIAL_PAYMENTS);
  const [purchaseOrders, setPurchaseOrders] = useState<PurchaseOrder[]>(
    () => initData?.purchaseOrders ?? INITIAL_PURCHASE_ORDERS
  );
  const plannerDraftBaseRef = useRef<PurchaseOrder[] | null>(null);
  const [salesOrders, setSalesOrders] = useState<SalesOrder[]>(
    () => initData?.salesOrders ?? INITIAL_SALES_ORDERS
  );
  const [adjustments, setAdjustments] = useState<InventoryAdjustment[]>(
    () => initData?.adjustments ?? INITIAL_ADJUSTMENTS
  );
  const [batches, setBatches] = useState<Batch[]>(() => initData?.batches ?? INITIAL_BATCHES);
  const [staff, setStaff] = useState<Staff[]>(() =>
    initData?.staff && initData.staff.length > 0 ? initData.staff : INITIAL_STAFF
  );
  // Active staff switcher is never persisted; always default to first admin on startup
  const [currentStaffId, setCurrentStaffId] = useState<string>(() =>
    resolveDefaultAdminId(initData?.staff && initData.staff.length > 0 ? initData.staff : INITIAL_STAFF)
  );
  const [auditLogs, setAuditLogs] = useState<AuditLog[]>(() => initData?.auditLogs ?? INITIAL_AUDIT_LOGS);

  const [ewayBills, setEwayBills] = useState<EwayBill[]>(() => initData?.ewayBills ?? INITIAL_EWAY_BILLS);
  const [ewbSettings, setEwbSettings] = useState<EwayBillSettings>(
    () => initData?.ewbSettings ?? DEFAULT_EWAY_BILL_SETTINGS
  );
  const [taxSettings, setTaxSettings] = useState<TaxSettings>(
    () => initData?.taxSettings ?? DEFAULT_TAX_SETTINGS
  );
  const ewayBillProvider = useMemo(() => createEwayBillProvider(readOnlyWorkspace ? 'mock' : undefined), [readOnlyWorkspace]);

  const [language, setLanguage] = useState<Language>('en');

  const [stockLevels, setStockLevels] = useState<StockLevel[]>(() =>
    initData?.stockLevels ? initData.stockLevels : buildDefaultStockLevels(INITIAL_INVENTORY)
  );

  const [transfers, setTransfers] = useState<StockTransfer[]>(() => initData?.transfers ?? INITIAL_TRANSFERS);
  const [syncStatuses, setSyncStatuses] = useState<BranchSyncStatus[]>(
    () => initData?.syncStatuses ?? INITIAL_SYNC_STATUSES
  );

  const currentUser = useMemo(() => {
    if (readOnlyWorkspace) return initData!.staff[0];
    return staff.find(s => s.id === currentStaffId) || staff.find(s => s.role === 'admin') || staff[0];
  }, [initData, readOnlyWorkspace, staff, currentStaffId]);
  const canSeeAudit = canViewAuditHistory(currentUser);
  const canReadReceipts = (can(currentUser, 'viewReports') && can(currentUser, 'viewFinancials')) ||
    can(currentUser, 'createPO') || can(currentUser, 'receivePO');
  const reportAuditLogs = useMemo(() => {
    if (canSeeAudit) return auditLogs;
    return canReadReceipts ? purchaseReceiptReportEvents({ auditLogs, purchaseOrders, inventory, warehouses, batches }) : [];
  }, [canSeeAudit, canReadReceipts, auditLogs, purchaseOrders, inventory, warehouses, batches]);
  const navigation = useWorkspaceNavigation(currentUser);
  const { setActiveTab } = navigation;

  const now = useNow();
  const [notificationSettings, setNotificationSettings] = useState<NotificationSettings>(
    () => initData?.notificationSettings ?? DEFAULT_NOTIFICATION_SETTINGS
  );
  const [isNotificationSettingsOpen, setIsNotificationSettingsOpen] = useState(false);
  const [userNotificationStates, setUserNotificationStates] = useState<Record<string, UserNotificationState>>(
    () => initData?.userNotificationStates ?? {}
  );
  const [preloadedPOItem, setPreloadedPOItem] = useState<{ itemId: string; quantity: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [invoiceReference, setInvoiceReference] = useState('');

  // Persistence status & multi-tab tracking
  const revisionRef = useRef<number>(options?.initialSnapshot?.revision ?? 0);
  const [currentRevision, setCurrentRevision] = useState<number>(options?.initialSnapshot?.revision ?? 0);
  const [storageAvailable, setStorageAvailable] = useState<boolean>(
    options?.initialStorageAvailable ?? storageRef.current.kind === 'indexeddb'
  );
  const [storageWarning, setStorageWarning] = useState<boolean>(
    options?.initialStorageAvailable === false
  );
  const storageWarningShownRef = useRef<boolean>(options?.initialStorageAvailable === false);
  const [multiTabConflict, setMultiTabConflict] = useState<boolean>(false);
  const [hasPreviousSnapshot, setHasPreviousSnapshot] = useState<boolean>(
    options?.initialHasPrevious ?? false
  );
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(
    options?.initialSnapshot?.createdAt ?? null
  );
  const [lastSavedBytes, setLastSavedBytes] = useState<number>(() =>
    options?.initialSnapshot ? estimateSnapshotBytes(options.initialSnapshot) : 0
  );

  const [approvalWorkflow, setApprovalWorkflow] = useState(options?.initialSnapshot?.data.approvalWorkflow);
  const [postingRecords, setPostingRecords] = useState(() => normalizePostingRecords(initData));
  const [salesAllocation, setSalesAllocation] = useState(initData?.salesAllocation);
  const canPersistSalesDraft = !readOnlyWorkspace && storageRef.current.kind === 'indexeddb' && can(currentUser, 'createSO');
  const savedSalesDraft = canPersistSalesDraft
    ? salesAllocation?.drafts.find(draft => draft.actorId === currentUser.id && draft.status === 'open')
    : undefined;
  const businessData = useMemo<PersistedStoreData>(
    () => ({
      inventory,
      orders,
      warehouses,
      categories,
      suppliers,
      customers,
      invoices,
      payments,
      purchaseOrders,
      salesOrders,
      adjustments,
      batches,
      staff,
      auditLogs,
      ...(approvalWorkflow ? { approvalWorkflow } : {}),
      ...postingRecords,
      ...(salesAllocation ? { salesAllocation } : {}),
      ewayBills,
      stockLevels,
      transfers,
      syncStatuses,
      adaptiveSettings,
      notificationSettings,
      taxSettings,
      ewbSettings,
      userNotificationStates
    }),
    [
      inventory,
      orders,
      warehouses,
      categories,
      suppliers,
      customers,
      invoices,
      payments,
      purchaseOrders,
      salesOrders,
      adjustments,
      batches,
      staff,
      auditLogs,
      approvalWorkflow,
      postingRecords,
      salesAllocation,
      ewayBills,
      stockLevels,
      transfers,
      syncStatuses,
      adaptiveSettings,
      notificationSettings,
      taxSettings,
      ewbSettings,
      userNotificationStates
    ]
  );

  const businessDataRef = useRef<PersistedStoreData>(businessData);
  businessDataRef.current = businessData;

  const lastSavedPayloadRef = useRef<string | null>(null);
  const pendingSaveRef = useRef<boolean>(false);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isSavingRef = useRef<boolean>(false);
  const workspaceWriteRef = useRef(false);
  const postingReloadRef = useRef(false);
  const [approvalBusy, setApprovalBusy] = useState(false);
  const skipNextAutoSaveRef = useRef<boolean>(false);

  const getCurrentSnapshot = useCallback((): BackupSnapshot => {
    return buildSnapshot({
      data: businessData,
      createdAt: AppClock.getCurrentDate().toISOString(),
      revision: currentRevision,
      localStorage: readOnlyWorkspace ? undefined : readBackupLocalStorage()
    });
  }, [businessData, currentRevision, readOnlyWorkspace]);

  const persistCurrentState = useCallback(
    async (explicitData?: PersistedStoreData, explicitLs?: Record<string, string>) => {
      if (isSavingRef.current || postingReloadRef.current) return false;
      const storage = storageRef.current;
      isSavingRef.current = true;
      pendingSaveRef.current = false;

      try {
        const expectedRevision = revisionRef.current;
        const nextRev = expectedRevision + 1;
        const dataToSave = explicitData ?? businessDataRef.current;
        const lsToSave = explicitLs ?? (businessDataRef.current.staff.some(member => member.readOnlyWorkspace) ? {} : readBackupLocalStorage());
        const snapshot = buildSnapshot({
          data: dataToSave,
          createdAt: AppClock.getCurrentDate().toISOString(),
          revision: nextRev,
          localStorage: lsToSave
        });

        const saved = await saveCurrentSnapshot(storage, snapshot, expectedRevision);
        if (!saved) {
          setMultiTabConflict(true);
          return false;
        }
        revisionRef.current = nextRev;
        setCurrentRevision(nextRev);
        setLastSavedAt(snapshot.createdAt);
        setLastSavedBytes(estimateSnapshotBytes(snapshot));
        setStorageAvailable(true);
        lastSavedPayloadRef.current = JSON.stringify(dataToSave);
        return true;
      } catch {
        setStorageAvailable(false);
        if (!storageWarningShownRef.current) {
          storageWarningShownRef.current = true;
          setStorageWarning(true);
        }
        return false;
      } finally {
        isSavingRef.current = false;
      }
    },
    []
  );

  useEffect(() => {
    const serialized = JSON.stringify(businessData);

    // On initial mount (including React StrictMode double-invoke), record baseline without writing
    if (lastSavedPayloadRef.current === null) {
      lastSavedPayloadRef.current = serialized;
      return;
    }

    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      lastSavedPayloadRef.current = serialized;
      return;
    }

    if (serialized === lastSavedPayloadRef.current) {
      return;
    }

    if (multiTabConflict) {
      return;
    }

    pendingSaveRef.current = true;
    if (saveTimerRef.current !== null) {
      clearTimeout(saveTimerRef.current);
    }

    saveTimerRef.current = setTimeout(() => {
      saveTimerRef.current = null;
      void persistCurrentState();
    }, 500);

    return () => {
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    };
  }, [businessData, multiTabConflict, persistCurrentState]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;

    const flushIfPending = () => {
      if (!pendingSaveRef.current || multiTabConflict) return;
      if (saveTimerRef.current !== null) {
        clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      void persistCurrentState();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushIfPending();
      }
    };

    const onPageHide = () => {
      flushIfPending();
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [multiTabConflict, persistCurrentState]);

  const dismissStorageWarning = useCallback(() => {
    setStorageWarning(false);
  }, []);

  useEffect(() => {
    if (notificationSettings.businessTimezone) {
      AppClock.setBusinessTimezone(notificationSettings.businessTimezone);
    }
  }, [notificationSettings.businessTimezone]);

  useEffect(() => {
    if (!notificationSettings.autoDeliverEnabled) return;
    setSalesOrders(prevOrders => {
      const result = applyAutoDeliveryRule(
        prevOrders,
        now,
        notificationSettings.autoDeliverEnabled,
        notificationSettings.autoDeliverAfterDays
      );
      if (result.deliveredOrderIds.length > 0) {
        setAuditLogs(prevLogs => [...result.auditEvents, ...prevLogs]);
        return result.updatedOrders;
      }
      return prevOrders;
    });
  }, [now, notificationSettings.autoDeliverEnabled, notificationSettings.autoDeliverAfterDays]);

  const currentUserNotifState = userNotificationStates[currentUser.id] || INITIAL_USER_NOTIFICATION_STATE;

  const { notifications } = useMemo(() => {
    return generateNotifications({
      inventory,
      batches,
      purchaseOrders,
      invoices,
      payments,
      salesOrders,
      transfers,
      warehouses,
      role: currentUser.role,
      settings: notificationSettings,
      referenceDate: now,
      userState: currentUserNotifState
    });
  }, [
    inventory,
    batches,
    purchaseOrders,
    invoices,
    payments,
    salesOrders,
    transfers,
    warehouses,
    currentUser.role,
    notificationSettings,
    now,
    currentUserNotifState
  ]);

  const addAuditLog = (action: string, entityType: string, entityId: string, details: string) => {
    const newLog = createAuditEvent({
      action,
      entityType,
      entityId,
      details,
      operatorName: currentUser?.name,
      operatorRole: currentUser?.role,
      operatorId: currentUser?.id
    });
    setAuditLogs(prev => [newLog, ...prev]);
  };

  const checkPermission = (perm: PermissionKey | keyof Staff['permissions']): boolean => {
    return can(currentUser, perm as PermissionKey);
  };

  const checkActionGate = (action: ActionName): boolean => {
    if (workspaceWriteRef.current || postingReloadRef.current) return false;
    if (options?.categoryWriters && (action === 'manageItemCategories' || action === 'classifyItem')) {
      return canManageItemCategories(currentUser, currentUser.role);
    }
    return guardAction({
      user: currentUser,
      action,
      addAuditLog,
      language
    });
  };

  const handleUpdateUserState = (nextState: UserNotificationState) => {
    setUserNotificationStates(prev => ({
      ...prev,
      [currentUser.id]: nextState
    }));
  };

  const handleSaveNotificationSettings = (newSettings: NotificationSettings) => {
    if (!checkActionGate('saveNotificationSettings')) return;
    const old = notificationSettings;
    setNotificationSettings(newSettings);

    const changes: string[] = [];
    if (old.nearExpiryDays !== newSettings.nearExpiryDays) changes.push(`nearExpiryDays: ${old.nearExpiryDays} -> ${newSettings.nearExpiryDays}`);
    if (old.criticalExpiryDays !== newSettings.criticalExpiryDays) changes.push(`criticalExpiryDays: ${old.criticalExpiryDays} -> ${newSettings.criticalExpiryDays}`);
    if (old.stuckTransferDays !== newSettings.stuckTransferDays) changes.push(`stuckTransferDays: ${old.stuckTransferDays} -> ${newSettings.stuckTransferDays}`);
    if (old.enableLowStock !== newSettings.enableLowStock) changes.push(`enableLowStock: ${old.enableLowStock} -> ${newSettings.enableLowStock}`);
    if (old.enableOutOfStock !== newSettings.enableOutOfStock) changes.push(`enableOutOfStock: ${old.enableOutOfStock} -> ${newSettings.enableOutOfStock}`);
    if (old.enableExpiredBatch !== newSettings.enableExpiredBatch) changes.push(`enableExpiredBatch: ${old.enableExpiredBatch} -> ${newSettings.enableExpiredBatch}`);
    if (old.enableExpiringSoon !== newSettings.enableExpiringSoon) changes.push(`enableExpiringSoon: ${old.enableExpiringSoon} -> ${newSettings.enableExpiringSoon}`);
    if (old.enableOverdueInvoice !== newSettings.enableOverdueInvoice) changes.push(`enableOverdueInvoice: ${old.enableOverdueInvoice} -> ${newSettings.enableOverdueInvoice}`);
    if (old.enableStuckTransfer !== newSettings.enableStuckTransfer) changes.push(`enableStuckTransfer: ${old.enableStuckTransfer} -> ${newSettings.enableStuckTransfer}`);
    if (old.deliveryFollowUpDays !== newSettings.deliveryFollowUpDays) changes.push(`deliveryFollowUpDays: ${old.deliveryFollowUpDays} -> ${newSettings.deliveryFollowUpDays}`);
    if (old.autoDeliverEnabled !== newSettings.autoDeliverEnabled) changes.push(`autoDeliverEnabled: ${old.autoDeliverEnabled} -> ${newSettings.autoDeliverEnabled}`);
    if (old.autoDeliverAfterDays !== newSettings.autoDeliverAfterDays) changes.push(`autoDeliverAfterDays: ${old.autoDeliverAfterDays} -> ${newSettings.autoDeliverAfterDays}`);
    if (old.businessTimezone !== newSettings.businessTimezone) changes.push(`businessTimezone: ${old.businessTimezone} -> ${newSettings.businessTimezone}`);

    const details = changes.length > 0
      ? `Notification parameters modified by ${currentUser.name} (${currentUser.role}). Changes: ${changes.join(', ')}. Old: ${JSON.stringify(old)}, New: ${JSON.stringify(newSettings)}`
      : `Notification parameters reaffirmed by ${currentUser.name} (${currentUser.role}). No value changes.`;

    addAuditLog('Update Notification Settings', 'SystemSettings', 'notification_settings', details);
  };

  const handleNotificationActionNavigate = (action: AppNotification['action']) => {
    if (action.actionType === 'reorder_po') {
      setActiveTab('purchase');
      if (action.metadata?.itemId) {
        setPreloadedPOItem({
          itemId: String(action.metadata.itemId),
          quantity: Number(action.metadata.recommendedQty) || 100
        });
      } else if (action.searchQuery) {
        setSearchQuery(action.searchQuery);
      }
    } else if (action.actionType === 'item_details' || action.actionType === 'stock_adjustment') {
      setActiveTab(action.targetTab || 'inventory_mgmt');
      if (action.searchQuery) setSearchQuery(action.searchQuery);
    } else if (action.actionType === 'batch_view') {
      setActiveTab('batches');
      if (action.searchQuery) setSearchQuery(action.searchQuery);
    } else if (action.actionType === 'invoice_view') {
      setActiveTab('billing');
      setInvoiceReference(action.entityId?.trim() || action.searchQuery?.trim() || '');
    } else if (action.actionType === 'transfer_view') {
      setActiveTab('branch_sync');
      if (action.searchQuery) setSearchQuery(action.searchQuery);
    } else if (action.actionType === 'sales_order_view') {
      setActiveTab('sales');
      if (action.searchQuery) setSearchQuery(action.searchQuery);
    } else {
      setActiveTab(action.targetTab || 'overview');
    }
  };

  const reorderPredictions = useMemo((): ReorderPrediction[] => {
    return inventory.map(item => {
      const multiplier = adaptiveSettings[item.id] || 1.0;
      const reorderLevel = calculateReorderLevel(item.dailyConsumption, item.leadTime, item.safetyStock * multiplier);
      const reorderQuantity = Math.max(0, reorderLevel - item.currentStock);
      return {
        itemId: item.id,
        itemName: item.name,
        currentStock: item.currentStock,
        reorderLevel: parseFloat(reorderLevel.toFixed(1)),
        reorderQuantity: parseFloat(reorderQuantity.toFixed(1)),
        needsReorder: item.currentStock <= reorderLevel
      };
    });
  }, [inventory, adaptiveSettings]);

  const varianceAnalysis = useMemo((): VarianceAnalysis[] => {
    const analysisMap = new Map<string, { planned: number; actual: number }>();

    orders.filter(o => o.status === 'completed').forEach(order => {
      order.items.forEach(item => {
        const current = analysisMap.get(item.itemId) || { planned: 0, actual: 0 };
        analysisMap.set(item.itemId, {
          planned: current.planned + (item.plannedQty * item.plannedRate),
          actual: current.actual + ((item.actualQty || 0) * (item.actualRate || 0))
        });
      });
    });

    return Array.from(analysisMap.entries()).map(([itemId, data]) => {
      const itemName = inventory.find(i => i.id === itemId)?.name || 'Unknown';
      const varianceResult = calculateCostVariance(1, data.planned, 1, data.actual);
      return {
        itemId,
        itemName,
        plannedAmount: data.planned,
        actualAmount: data.actual,
        variance: varianceResult.variance,
        status: varianceResult.status === 'unfavourable' ? 'loss' : varianceResult.status === 'favourable' ? 'profit' : 'neutral'
      };
    });
  }, [orders, inventory]);

  const totalStats = useMemo(() => {
    const totalPlanned = varianceAnalysis.reduce((sum, v) => sum + v.plannedAmount, 0);
    const totalActual = varianceAnalysis.reduce((sum, v) => sum + v.actualAmount, 0);
    const totalVariance = totalActual - totalPlanned;
    const itemsToReorder = reorderPredictions.filter(p => p.needsReorder).length;

    const totalSales = salesOrders.reduce((sum, so) => sum + so.totalAmount, 0);
    const totalPurchases = purchaseOrders.reduce((sum, po) => sum + po.totalAmount, 0);
    const netProfit = totalSales - (totalPurchases + totalActual);

    return {
      totalPlanned,
      totalActual,
      totalVariance,
      itemsToReorder,
      totalSales,
      totalPurchases,
      netProfit
    };
  }, [varianceAnalysis, reorderPredictions, salesOrders, purchaseOrders]);

  const handleGenerateEwbForInvoice = async (
    invoice: Invoice,
    order: SalesOrder,
    payload: EwayBillGeneratePayload
  ) => {
    if (!checkActionGate('generateEwayBill')) return;
    try {
      const customer = customers.find(c => c.id === order.customerId);
      const defaultWh = warehouses[0];
      const mappedItems =
        invoice.lines && invoice.lines.length > 0
          ? invoice.lines.map(line => {
              const invItem = inventory.find(i => i.id === line.itemId);
              return {
                productId: line.itemId,
                productName: line.itemName || invItem?.name || 'Goods',
                hsnCode: line.hsnCode || invItem?.hsnCode || '5208',
                quantity: line.quantity,
                unit: line.uqc || invItem?.unit || 'units',
                taxableAmount: line.taxableAmount,
                gstRate: line.gstRate
              };
            })
          : order.items.map(it => {
              const invItem = inventory.find(i => i.id === it.itemId);
              return {
                productId: it.itemId,
                productName: invItem?.name || 'Goods',
                hsnCode: invItem?.hsnCode || '5208',
                quantity: it.quantity,
                unit: invItem?.unit || 'units',
                taxableAmount: it.quantity * it.rate,
                gstRate: invItem?.gstRate ?? 18
              };
            });

      const req = {
        documentRefId: invoice.id,
        documentRefType: 'invoice' as const,
        docType: 'INV' as const,
        docNo: invoice.id,
        docDate: invoice.date,
        fromWarehouse: defaultWh,
        toParty: {
          gstin: customer?.gstin,
          legalName: customer?.legalName || customer?.name,
          tradeName: customer?.name,
          addressLines: customer?.addressLines || [customer?.address || 'Mumbai'],
          place: customer?.state || 'Mumbai',
          stateCode: customer?.stateCode || '27',
          pin: customer?.pin || '400050'
        },
        items: mappedItems,
        transMode: payload.transMode,
        transporterId: payload.transporterId,
        transporterName: payload.transporterName,
        vehicleNumber: payload.vehicleNumber,
        approxDistanceKm: payload.approxDistanceKm
      };

      const newEwb = await ewayBillProvider.generate(req);
      setEwayBills(prev => [newEwb, ...prev]);

      addAuditLog(
        'Generate E-Way Bill',
        'EwayBill',
        newEwb.ewbNo,
        `E-Way Bill ${newEwb.ewbNo} generated for invoice ${invoice.id}. Consignment: ₹${newEwb.totalValue.toLocaleString()}. Provider: ${newEwb.isSandbox ? 'SANDBOX (Simulation)' : 'GSP API'}. Vehicle: ${newEwb.vehicleNumber || 'N/A'}. Distance: ${newEwb.approxDistanceKm} km.`
      );
    } catch (err: unknown) {
      addAuditLog(
        'E-Way Bill Generation Failed',
        'Invoice',
        invoice.id,
        `E-Way Bill generation failed for invoice ${invoice.id}: ${err instanceof Error ? err.message : String(err)}`
      );
      throw err;
    }
  };

  const handleGenerateEwbForTransfer = async (
    transfer: StockTransfer,
    payload: EwayBillGeneratePayload
  ) => {
    if (!checkActionGate('generateEwayBill')) return;
    try {
      const sourceWh = warehouses.find(w => w.id === transfer.sourceWarehouseId) || warehouses[0];
      const destWh = warehouses.find(w => w.id === transfer.destWarehouseId) || warehouses[1];
      const item = inventory.find(i => i.id === transfer.itemId);
      const declaredCost = 100;
      const isSameGstin = Boolean(
        sourceWh.gstin &&
        destWh.gstin &&
        sourceWh.gstin.trim().toUpperCase() === destWh.gstin.trim().toUpperCase()
      );

      const req = {
        documentRefId: transfer.id,
        documentRefType: 'transfer' as const,
        docType: (isSameGstin ? 'CHL' : 'INV') as 'CHL' | 'INV',
        docNo: `TRF-${transfer.trackingNumber}`,
        docDate: transfer.date,
        fromWarehouse: sourceWh,
        toParty: {
          gstin: destWh.gstin,
          legalName: destWh.legalName || destWh.name,
          tradeName: destWh.name,
          addressLines: destWh.addressLines || [destWh.location],
          place: destWh.location,
          stateCode: destWh.stateCode || '27',
          pin: destWh.pin || '411014'
        },
        items: [
          {
            productId: item?.id,
            productName: item?.name || 'Transferred Goods',
            hsnCode: item?.hsnCode || '5208',
            quantity: transfer.quantity,
            unit: item?.unit || 'units',
            taxableAmount: transfer.quantity * declaredCost,
            gstRate: isSameGstin ? 0 : (item?.gstRate ?? 18)
          }
        ],
        transMode: payload.transMode,
        transporterId: payload.transporterId,
        transporterName: payload.transporterName,
        vehicleNumber: payload.vehicleNumber,
        approxDistanceKm: payload.approxDistanceKm
      };

      const newEwb = await ewayBillProvider.generate(req);
      setEwayBills(prev => [newEwb, ...prev]);

      addAuditLog(
        'Generate E-Way Bill',
        'EwayBill',
        newEwb.ewbNo,
        `E-Way Bill ${newEwb.ewbNo} generated for stock transfer ${transfer.trackingNumber}. Type: ${newEwb.docType}. Provider: ${newEwb.isSandbox ? 'SANDBOX (Simulation)' : 'GSP API'}. Vehicle: ${newEwb.vehicleNumber || 'N/A'}. Distance: ${newEwb.approxDistanceKm} km.`
      );
    } catch (err: unknown) {
      addAuditLog(
        'E-Way Bill Generation Failed',
        'StockTransfer',
        transfer.id,
        `E-Way Bill generation failed for transfer ${transfer.trackingNumber}: ${err instanceof Error ? err.message : String(err)}`
      );
      throw err;
    }
  };

  const handleUpdateEwbVehicle = async (ewbNo: string, payload: EwayBillVehicleUpdatePayload) => {
    if (!checkActionGate('updateEwayBillVehicle')) return;
    try {
      const updated = await ewayBillProvider.updateVehicle(ewbNo, payload);
      setEwayBills(prev => prev.map(b => b.ewbNo === ewbNo ? updated : b));
      addAuditLog(
        'Update E-Way Bill Vehicle',
        'EwayBill',
        ewbNo,
        `Part-B vehicle updated for E-Way Bill ${ewbNo} to ${payload.newVehicleNumber} at ${payload.fromPlace}. Reason: ${payload.reason}.`
      );
    } catch (err: unknown) {
      addAuditLog(
        'Update E-Way Bill Vehicle Failed',
        'EwayBill',
        ewbNo,
        `Failed to update vehicle for E-Way Bill ${ewbNo}: ${err instanceof Error ? err.message : String(err)}`
      );
      throw err;
    }
  };

  const handleCancelEwb = async (ewbNo: string, payload: EwayBillCancelPayload) => {
    if (!checkActionGate('cancelEwayBill')) return;
    try {
      const updated = await ewayBillProvider.cancel(ewbNo, payload);
      setEwayBills(prev => prev.map(b => b.ewbNo === ewbNo ? updated : b));
      addAuditLog(
        'Cancel E-Way Bill',
        'EwayBill',
        ewbNo,
        `E-Way Bill ${ewbNo} cancelled by ${currentUser.name} (${currentUser.role}). Reason: ${payload.cancelReason}. Remarks: ${payload.cancelRemarks}.`
      );
    } catch (err: unknown) {
      addAuditLog(
        'Cancel E-Way Bill Failed',
        'EwayBill',
        ewbNo,
        `Failed to cancel E-Way Bill ${ewbNo}: ${err instanceof Error ? err.message : String(err)}`
      );
      throw err;
    }
  };

  const handleAddPlannedOrder = (newOrder: ProductionOrder) => {
    if (!checkActionGate('createProductionPlan')) return;
    setOrders([newOrder, ...orders]);
    addAuditLog('Create Production Plan', 'ProductionOrder', newOrder.id, `Planned production for ${newOrder.items[0].itemName}`);
  };

  const handleApplyAdaptiveSettings = (nextSettings: Record<string, number>) => {
    if (!checkActionGate('toggleAdaptiveMultipliers')) return;
    setAdaptiveSettings(nextSettings);
  };

  const saleHoldBlocksWithdrawal = (itemId: string, warehouseId?: string): boolean => {
    if (!hasSalesHold(businessDataRef.current.salesAllocation, itemId, warehouseId)) return false;
    notify({ variant: 'error', messageKey: 'stockAllocation.heldStock' });
    return true;
  };

  const handleUpdateActuals = (orderId: string, actualItems: { itemId: string; actualQty: number; actualRate: number }[]) => {
    if (!checkActionGate('recordConsumption')) return;
    if (actualItems.some(item => item.actualQty > 0 && saleHoldBlocksWithdrawal(item.itemId))) return;
    const updatedOrders = orders.map(order => {
      if (order.id === orderId) {
        const updatedItems = order.items.map(item => {
          const actual = actualItems.find(ai => ai.itemId === item.itemId);
          if (actual) {
            return { ...item, actualQty: actual.actualQty, actualRate: actual.actualRate };
          }
          return item;
        });
        return { ...order, items: updatedItems, status: 'completed' as const };
      }
      return order;
    });
    setOrders(updatedOrders);

    const updatedInventory = inventory.map(invItem => {
      const consumed = actualItems.find(ai => ai.itemId === invItem.id)?.actualQty || 0;
      if (consumed > 0) {
        addAuditLog('Stock Deduction', 'InventoryItem', invItem.id, `Consumed ${consumed} ${invItem.unit} for Order ${orderId}`);
      }
      return {
        ...invItem,
        currentStock: Math.max(0, invItem.currentStock - consumed)
      };
    });
    setInventory(updatedInventory);
    addAuditLog('Complete Production Order', 'ProductionOrder', orderId, `Actual consumption recorded for order ${orderId}`);
  };

  const handleUpdateStock = (itemId: string, newStock: number) => {
    if (!checkActionGate('updateStock')) return;
    if (newStock < (inventory.find(row => row.id === itemId)?.currentStock ?? 0) && saleHoldBlocksWithdrawal(itemId)) return;
    const item = inventory.find(i => i.id === itemId);
    if (!item) return;
    const diff = newStock - item.currentStock;

    setInventory(inventory.map(inv => (inv.id === itemId ? { ...inv, currentStock: newStock } : inv)));

    setStockLevels(prevLevels => {
      let found = false;
      const next = prevLevels.map(sl => {
        if (sl.itemId === itemId && sl.warehouseId === 'wh-1') {
          found = true;
          return { ...sl, quantity: Math.max(0, sl.quantity + diff) };
        }
        return sl;
      });
      if (!found) {
        next.push({ itemId, warehouseId: 'wh-1', quantity: newStock });
      }
      return next;
    });

    addAuditLog('Manual Stock Adjustment', 'InventoryItem', itemId, `Stock updated from ${item.currentStock} to ${newStock}`);
  };

  const handleAddItem = (newItem: InventoryItem) => {
    if (!checkActionGate('createItem')) return;
    const problem = validateItemClassification(newItem, categories);
    if (problem) {
      notify({ variant: 'error', messageKey: problem });
      return;
    }
    setInventory([...inventory, newItem]);

    const q1 = Math.round(newItem.currentStock * 0.6);
    const q2 = newItem.currentStock - q1;
    setStockLevels(prev => [
      ...prev,
      { itemId: newItem.id, warehouseId: 'wh-1', quantity: q1 },
      { itemId: newItem.id, warehouseId: 'wh-2', quantity: q2 }
    ]);

    addAuditLog('Add New Item', 'InventoryItem', newItem.id, `Item ${newItem.name} added to master list`);
  };

  const handleBulkImport = (payload: {
    itemsToCreate: InventoryItem[];
    itemsToUpdate: InventoryItem[];
    newCategories: string[];
    newWarehouses: string[];
    openingStockMap: Record<string, { warehouseId: string; quantity: number }>;
    duplicatePolicy: DuplicatePolicy;
    fileName: string;
    counts: {
      created: number;
      updated: number;
      skipped: number;
      failed: number;
    };
  }) => {
    if (!checkActionGate('bulkImportItems')) return;

    const { itemsToCreate, itemsToUpdate, newCategories, newWarehouses, openingStockMap, duplicatePolicy, fileName, counts } = payload;
    if (itemsToUpdate.some(item => saleHoldBlocksWithdrawal(item.id)) ||
        Object.keys(openingStockMap).some(id => saleHoldBlocksWithdrawal(id))) return;

    const importedCategories = [...categories];
    for (const name of newCategories) {
      const candidate = normalizeCategory({ id: importedCategoryId(name), name });
      const existing = importedCategories.find(row => row.id === candidate.id);
      if (existing && !existing.parentId && existing.name.toLowerCase() === candidate.name.toLowerCase()) continue;
      const problem = existing ? 'categories.duplicate' : validateCategory(candidate, importedCategories, inventory);
      if (problem) {
        notify({ variant: 'error', messageKey: problem });
        return;
      }
      importedCategories.push(candidate);
    }
    for (const item of itemsToCreate) {
      const problem = validateItemClassification(item, importedCategories);
      if (problem) {
        notify({ variant: 'error', messageKey: problem });
        return;
      }
    }
    if (importedCategories.length !== categories.length) setCategories(importedCategories);

    if (newWarehouses.length > 0) {
      const createdWhs: Warehouse[] = newWarehouses.map(whName => ({
        id: `wh-${whName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        name: whName,
        location: 'Auto-created Depot',
        isIncomplete: true
      }));
      setWarehouses(prev => {
        const existingIds = new Set(prev.map(w => w.id));
        const toAdd = createdWhs.filter(w => !existingIds.has(w.id));
        return [...prev, ...toAdd];
      });
    }

    const updatedMap = new Map<string, InventoryItem>();
    itemsToUpdate.forEach(item => updatedMap.set(item.id, item));

    let nextInventory = inventory.map(item => {
      const updated = updatedMap.get(item.id);
      return updated ? { ...updated, categoryId: item.categoryId, subcategoryId: item.subcategoryId } : item;
    });
    nextInventory = [...nextInventory, ...itemsToCreate];
    setInventory(nextInventory);

    setStockLevels(prevLevels => {
      const nextLevels = [...prevLevels];

      for (const [itemId, info] of Object.entries(openingStockMap)) {
        const existingIdx = nextLevels.findIndex(sl => sl.itemId === itemId && sl.warehouseId === info.warehouseId);
        if (existingIdx !== -1) {
          nextLevels[existingIdx] = { ...nextLevels[existingIdx], quantity: info.quantity };
        } else {
          nextLevels.push({ itemId, warehouseId: info.warehouseId, quantity: info.quantity });
        }
      }

      for (const item of itemsToCreate) {
        if (!openingStockMap[item.id]) {
          const q1 = Math.round(item.currentStock * 0.6);
          const q2 = item.currentStock - q1;
          nextLevels.push({ itemId: item.id, warehouseId: 'wh-1', quantity: q1 });
          nextLevels.push({ itemId: item.id, warehouseId: 'wh-2', quantity: q2 });
        }
      }

      return nextLevels;
    });

    const actionType = counts.updated > 0 && counts.created === 0 ? 'Update' : 'Create';
    const totalOpeningStock =
      itemsToCreate.reduce((s, i) => s + i.currentStock, 0) +
      itemsToUpdate.reduce((s, i) => s + i.currentStock, 0);

    const description = `Bulk import executed from ${fileName}: ${counts.created} created, ${counts.updated} updated, ${counts.skipped} skipped, ${counts.failed} failed. Duplicate policy: ${duplicatePolicy}. Total opening/adjusted stock: ${totalOpeningStock} units logged.`;
    const itemReference =
      itemsToCreate.length > 0
        ? `BULK-${itemsToCreate[0].sku}`
        : itemsToUpdate.length > 0
          ? `BULK-${itemsToUpdate[0].sku}`
          : 'BULK-IMPORT';

    addAuditLog(actionType, 'InventoryItem', itemReference, description);
  };

  const handleBulkImportBatches = (payload: {
    batchesToCreate: Batch[];
    batchesToUpdate: { batch: Batch; addedQuantity: number; oldQuantity: number; newQuantity: number }[];
    newWarehouses: string[];
    duplicatePolicy: BatchDuplicatePolicy;
    fileName: string;
    counts: {
      created: number;
      updated: number;
      skipped: number;
      failed: number;
      totalQuantityAdded: number;
      expiredCount: number;
      criticalCount: number;
      nearExpiryCount: number;
      healthyCount: number;
    };
  }) => {
    if (!checkActionGate('bulkImportBatches')) return;

    const { batchesToCreate, batchesToUpdate, newWarehouses, duplicatePolicy, fileName, counts } = payload;

    if (newWarehouses.length > 0) {
      const createdWhs: Warehouse[] = newWarehouses.map(whName => ({
        id: `wh-${whName.toLowerCase().replace(/[^a-z0-9]/g, '-')}`,
        name: whName,
        location: 'Auto-created Depot'
      }));
      setWarehouses(prev => {
        const existingIds = new Set(prev.map(w => w.id));
        const toAdd = createdWhs.filter(w => !existingIds.has(w.id));
        return [...prev, ...toAdd];
      });
    }

    const updatedBatchMap = new Map<string, Batch>();
    batchesToUpdate.forEach(u => updatedBatchMap.set(u.batch.id, u.batch));

    let nextBatches = batches.map(b => updatedBatchMap.get(b.id) || b);
    nextBatches = [...batchesToCreate, ...nextBatches];
    setBatches(nextBatches);

    const itemQuantityIncrements = new Map<string, number>();
    const warehouseQuantityIncrements = new Map<string, number>();

    for (const b of batchesToCreate) {
      itemQuantityIncrements.set(b.itemId, (itemQuantityIncrements.get(b.itemId) || 0) + b.quantity);
      const whKey = `${b.itemId}__${b.warehouseId}`;
      warehouseQuantityIncrements.set(whKey, (warehouseQuantityIncrements.get(whKey) || 0) + b.quantity);
    }

    for (const u of batchesToUpdate) {
      itemQuantityIncrements.set(u.batch.itemId, (itemQuantityIncrements.get(u.batch.itemId) || 0) + u.addedQuantity);
      const whKey = `${u.batch.itemId}__${u.batch.warehouseId}`;
      warehouseQuantityIncrements.set(whKey, (warehouseQuantityIncrements.get(whKey) || 0) + u.addedQuantity);
    }

    setInventory(prevInv =>
      prevInv.map(item => {
        const inc = itemQuantityIncrements.get(item.id);
        return inc ? { ...item, currentStock: item.currentStock + inc } : item;
      })
    );

    setStockLevels(prevLevels => {
      const nextLevels = [...prevLevels];
      for (const [whKey, inc] of warehouseQuantityIncrements.entries()) {
        const [itemId, warehouseId] = whKey.split('__');
        const idx = nextLevels.findIndex(sl => sl.itemId === itemId && sl.warehouseId === warehouseId);
        if (idx !== -1) {
          nextLevels[idx] = { ...nextLevels[idx], quantity: nextLevels[idx].quantity + inc };
        } else {
          nextLevels.push({ itemId, warehouseId, quantity: inc });
        }
      }
      return nextLevels;
    });

    const actionType = counts.updated > 0 && counts.created === 0 ? 'Update' : 'Create';
    const updatedDetails =
      batchesToUpdate.length > 0
        ? ` Updated batches: ${batchesToUpdate.map(u => `${u.batch.batchNumber} (${u.oldQuantity} -> ${u.newQuantity})`).join(', ')}.`
        : '';

    const description = `Bulk batch import executed from ${fileName}: ${counts.created} created, ${counts.updated} updated, ${counts.skipped} skipped, ${counts.failed} failed. Duplicate policy: ${duplicatePolicy}. Total batch quantity loaded: ${counts.totalQuantityAdded} units. Expiry health: ${counts.expiredCount} expired, ${counts.criticalCount} critical, ${counts.nearExpiryCount} near expiry, ${counts.healthyCount} healthy.${updatedDetails}`;

    const itemRef =
      batchesToCreate.length > 0
        ? `BULK-BAT-${batchesToCreate[0].batchNumber}`
        : batchesToUpdate.length > 0
          ? `BULK-BAT-${batchesToUpdate[0].batch.batchNumber}`
          : 'BULK-BATCH';

    addAuditLog(actionType, 'Batch', itemRef, description);
  };

  const handleDeleteItem = (id: string) => {
    if (!checkActionGate('deleteItem') || saleHoldBlocksWithdrawal(id)) return;
    const item = inventory.find(i => i.id === id);
    setInventory(inventory.filter(i => i.id !== id));
    addAuditLog('Delete Item', 'InventoryItem', id, `Item ${item?.name} removed from master list`);
  };

  const handleGenerateIRN = (invoiceId: string) => {
    if (!checkActionGate('generateIrn')) return;
    const targetInvoice = invoices.find(inv => inv.id === invoiceId);
    if (!targetInvoice) return;

    const linkedOrder = salesOrders.find(so => so.id === targetInvoice.orderId);
    const linkedCustomer = linkedOrder
      ? customers.find(c => c.id === linkedOrder.customerId)
      : undefined;
    const sellerWarehouse = warehouses[0];

    const readiness = evaluateEinvoiceReadiness({
      invoice: targetInvoice,
      order: linkedOrder,
      customer: linkedCustomer,
      sellerWarehouse,
      inventory,
      taxSettings
    });

    if (!readiness.canSimulate) {
      addAuditLog(
        'Simulate E-Invoice IRN Blocked',
        'Invoice',
        invoiceId,
        `E-Invoice simulation blocked (${readiness.status}): ${readiness.blockingReasons.join(' | ')}`
      );
      return;
    }

    const irn = computeSimulatedIrn({
      sellerGstin: sellerWarehouse?.gstin || '',
      financialYear: readiness.financialYear,
      docType: 'INV',
      docNo: targetInvoice.id
    });
    const ackNo = computeSimulatedAckNumber(irn);
    const ackDate = AppClock.formatDateTime();

    setInvoices(prevInvoices =>
      prevInvoices.map(inv => {
        if (inv.id === invoiceId) {
          return {
            ...inv,
            irnGenerated: true,
            irn,
            ackNumber: ackNo,
            ackDate
          };
        }
        return inv;
      })
    );
    addAuditLog(
      'Simulate E-Invoice IRN',
      'Invoice',
      invoiceId,
      `Simulated local SHA-256 IRN generated (${irn.substring(0, 12)}..., FY ${readiness.financialYear}). Demo only — not submitted to or signed by NIC IRP.`
    );
  };

  const handleAddWarehouse = (w: Warehouse) => {
    if (!checkActionGate('createWarehouse')) return;
    setWarehouses([...warehouses, w]);
    addAuditLog('Add Warehouse', 'Warehouse', w.id, `Warehouse ${w.name} created at ${w.location}`);
  };

  const handleUpdateWarehouse = (updated: Warehouse) => {
    if (!checkActionGate('updateWarehouse')) return;
    setWarehouses(prev => prev.map(w => (w.id === updated.id ? updated : w)));
    addAuditLog('Update Warehouse', 'Warehouse', updated.id, `Updated details for warehouse ${updated.name}`);
  };

  const hasRecallWithdrawalConflict = (itemId: string, warehouseId: string) => {
    if (!hasRecalledStock(batches, itemId, warehouseId)) return false;
    notify({ variant: 'error', messageKey: 'toast.store.recalledStockWithdrawal' });
    return true;
  };

  const handleAddAdjustment = (a: InventoryAdjustment) => {
    if (!checkActionGate('recordStockAdjustment')) return;
    if (a.quantity < 0 && a.type === 'return' && saleHoldBlocksWithdrawal(a.itemId, a.warehouseId)) return;
    if (a.quantity < 0 && hasRecallWithdrawalConflict(a.itemId, a.warehouseId)) return;
    if (!a.reason || !a.reason.trim()) {
      notify({ variant: 'error', messageKey: 'toast.store.adjustmentReasonRequired' });
      return;
    }
    const item = inventory.find(i => i.id === a.itemId);
    if (item && a.quantity < 0 && item.currentStock + a.quantity < 0) {
      notify({
        variant: 'error',
        messageKey: 'toast.store.adjustmentNegativeStock',
        params: { currentStock: item.currentStock, reduction: Math.abs(a.quantity) }
      });
      return;
    }
    setAdjustments([a, ...adjustments]);
    setInventory(inventory.map(inv => (inv.id === a.itemId ? { ...inv, currentStock: inv.currentStock + a.quantity } : inv)));
    setStockLevels(prevLevels => {
      let found = false;
      const next = prevLevels.map(sl => {
        if (sl.itemId === a.itemId && sl.warehouseId === a.warehouseId) {
          found = true;
          return { ...sl, quantity: Math.max(0, sl.quantity + a.quantity) };
        }
        return sl;
      });
      if (!found) {
        next.push({ itemId: a.itemId, warehouseId: a.warehouseId, quantity: Math.max(0, a.quantity) });
      }
      return next;
    });
    addAuditLog('Inventory Adjustment', 'InventoryAdjustment', a.id, `${a.type.toUpperCase()} of ${a.quantity} for item ${inventory.find(i => i.id === a.itemId)?.name}. Reason: ${a.reason}`);
  };

  const handleAddBatch = (b: Batch) => {
    if (!checkActionGate('createBatch')) return;
    setBatches(previous => [b, ...previous]);
    setStockLevels(previous => {
      const level = previous.find(row => row.itemId === b.itemId && row.warehouseId === b.warehouseId);
      if (!level) return [...previous, { itemId: b.itemId, warehouseId: b.warehouseId, quantity: b.quantity }];
      return previous.map(row => row === level ? { ...row, quantity: row.quantity + b.quantity } : row);
    });
    setInventory(prevInv => prevInv.map(item => (item.id === b.itemId ? { ...item, currentStock: item.currentStock + b.quantity } : item)));
    addAuditLog('Add Batch', 'Batch', b.id, `Batch ${b.batchNumber} created with ${b.quantity} ${inventory.find(i => i.id === b.itemId)?.unit} in warehouse.`);
  };

  const handleRecallBatch = (batchId: string) => {
    if (!checkActionGate('initiateBatchRecall')) return;
    const recall = planBatchRecall(batches, batchId);
    if (!recall) return;
    setBatches(recall.batches);
    addAuditLog('Batch Recall', 'Batch', batchId,
      'Recall hold recorded for lot ' + recall.held.batchNumber + '. Recorded quantity: ' + recall.held.quantity +
      '. Physical quarantine requires separate verification.');
  };

  const handleAddPO = (po: PurchaseOrder) => {
    if (!checkActionGate('createPurchaseOrder')) return;
    const safeId = ensureUniqueId(
      po.id,
      purchaseOrders.map(p => p.id),
      'PO-',
      AppClock.getCurrentDate().getTime()
    );
    const safePo: PurchaseOrder = safeId === po.id ? po : { ...po, id: safeId };
    setPurchaseOrders([safePo, ...purchaseOrders]);
    addAuditLog('Create Purchase Order', 'PurchaseOrder', safePo.id, `PO created for supplier ${suppliers.find(s => s.id === safePo.supplierId)?.name}`);
  };

  const handleCreateDraftPoFromAlert = (
    itemId: string,
    supplierId: string,
    quantity: number,
    rate: number
  ): string | null => {
    if (!checkActionGate('createDraftPoFromAlert')) return null;
    if (!isValidDraftPoInput(supplierId, quantity, rate)) return null;

    const item = inventory.find(i => i.id === itemId);
    const supplier = suppliers.find(s => s.id === supplierId);
    if (!item || !supplier) return null;

    if (draftPoBlockReason(item, purchaseOrders) !== null) return null;

    const baseId = `PO-${AppClock.getCurrentDate().getTime()}`;
    const newId = ensureUniqueId(
      baseId,
      purchaseOrders.map(po => po.id),
      'PO-',
      AppClock.getCurrentDate().getTime()
    );

    const newPo: PurchaseOrder = {
      id: newId,
      supplierId: supplier.id,
      date: AppClock.getCurrentDateString(),
      status: 'draft',
      items: [{ itemId: item.id, quantity, rate, receivedQuantity: 0 }],
      totalAmount: quantity * rate
    };

    setPurchaseOrders(prev => [newPo, ...prev]);
    addAuditLog(
      'Draft PO created from reorder alert',
      'PurchaseOrder',
      newPo.id,
      `Draft PO ${newPo.id} created for ${item.name} (${item.sku}): ${quantity} ${item.unit} @ ₹${rate} from ${supplier.name} (Total: ₹${newPo.totalAmount.toLocaleString()}).`
    );
    return newPo.id;
  };

  const handleCreatePlannerDrafts = (requests: PlannerDraftRequest[], budgetPaise: number | null): string[] | null => {
    if (!checkActionGate('createPurchaseOrder')) return null;
    if (plannerDraftBaseRef.current === purchaseOrders) return null;
    const createdAt = AppClock.getCurrentDate();
    if (!validatePlannerDrafts(requests, budgetPaise, {
      inventory, suppliers, purchaseOrders, salesOrders, categories, auditLogs, now: createdAt
    })) return null;

    const usedIds = purchaseOrders.map(po => po.id);
    const timestamp = createdAt.getTime();
    const date = AppClock.formatDate(createdAt);
    const drafts: PurchaseOrder[] = requests.map((request, index) => {
      const id = ensureUniqueId('PO-' + timestamp + '-RP-' + (index + 1), usedIds, 'PO-', timestamp);
      usedIds.push(id);
      return {
        id, date, supplierId: request.supplierId, status: 'draft',
        items: [{ itemId: request.itemId, quantity: request.quantity, rate: request.rate, receivedQuantity: 0 }],
        // The planner validates the paise limit before converting to the snapshot's rupee number.
        totalAmount: amountPaise(request.quantity, request.rate) / 100
      };
    });
    // Prevent repeat confirmation against the same order state before React commits the update.
    plannerDraftBaseRef.current = purchaseOrders;
    setPurchaseOrders(previous => [...drafts, ...previous]);
    for (const draft of drafts) {
      const line = draft.items[0];
      addAuditLog('Draft PO created from replenishment planner', 'PurchaseOrder', draft.id,
        'Item ' + line.itemId + ': ' + line.quantity + ' units from supplier ' + draft.supplierId +
        ' (estimated total: ₹' + draft.totalAmount.toLocaleString('en-IN') + ').');
    }
    return drafts.map(draft => draft.id);
  };

  const handleAddSupplier = (s: Supplier) => {
    if (!checkActionGate('createSupplier')) return;
    setSuppliers([...suppliers, s]);
    addAuditLog('Add Supplier', 'Supplier', s.id, `Supplier ${s.name} added to database`);
  };

  const handleReceivePO = (poId: string, receivedQty: number, warehouseId: string, batchNumber?: string, expiryDate?: string) => {
    if (!checkActionGate('receivePurchaseOrder')) return;
    const targetPO = purchaseOrders.find(p => p.id === poId);
    if (!targetPO) return;
    const item = targetPO.items[0];
    if (!item) return;
    const itemObj = inventory.find(i => i.id === item.itemId);
    const orderedQty = item.quantity;
    const prevReceived = item.receivedQuantity || 0;
    const remaining = Math.max(0, orderedQty - prevReceived);
    const effectiveReceived = Math.min(receivedQty, remaining);
    const newTotalReceived = prevReceived + effectiveReceived;
    const isFullyReceived = newTotalReceived >= orderedQty;
    const newStatus = isFullyReceived ? 'received' : 'partially_received';

    setPurchaseOrders(prevPOs =>
      prevPOs.map(p => {
        if (p.id !== poId) return p;
        return {
          ...p,
          status: newStatus,
          destinationWarehouseId: warehouseId,
          items: p.items.map((pi, idx) => (idx === 0 ? { ...pi, receivedQuantity: newTotalReceived } : pi))
        };
      })
    );

    setStockLevels(prevLevels => {
      let matched = false;
      const next = prevLevels.map(sl => {
        if (sl.itemId === item.itemId && sl.warehouseId === warehouseId) {
          matched = true;
          return { ...sl, quantity: sl.quantity + effectiveReceived };
        }
        return sl;
      });
      if (!matched) {
        next.push({ itemId: item.itemId, warehouseId, quantity: effectiveReceived });
      }
      return next;
    });

    setInventory(prevInv =>
      prevInv.map(invItem => (invItem.id === item.itemId ? { ...invItem, currentStock: invItem.currentStock + effectiveReceived } : invItem))
    );

    const lotNum = batchNumber || `LOT-${targetPO.id.replace('PO-', '')}-${String(AppClock.getCurrentDate().getTime()).slice(-4)}`;
    const expDate = expiryDate || AppClock.getCurrentDateString();
    setBatches(prevBatches => [
      {
        id: nextSequenceId('BAT-', prevBatches.map(b => b.id), AppClock.getCurrentDate().getTime()),
        itemId: item.itemId,
        batchNumber: lotNum,
        manufactureDate: AppClock.getCurrentDateString(),
        expiryDate: expDate,
        quantity: effectiveReceived,
        warehouseId
      },
      ...prevBatches
    ]);

    const whName = warehouses.find(w => w.id === warehouseId)?.name || warehouseId;
    addAuditLog(
      'Goods Receipt',
      'PurchaseOrder',
      poId,
      `Goods received for PO ${poId}: ${effectiveReceived} ${itemObj?.unit || 'units'} of ${itemObj?.name || 'item'} delivered to ${whName} under Batch Lot #${lotNum}. Status updated to ${newStatus}.`
    );
  };

  const handleUpdateSOStatus = (soId: string, status: SalesOrder['status']) => {
    if (!checkActionGate('shipSalesOrder')) return;
    const todayStr = AppClock.getCurrentDateString();
    setSalesOrders(prev =>
      prev.map(so => {
        if (so.id !== soId) return so;
        return {
          ...so,
          status,
          shippedAt: status === 'shipped' ? todayStr : so.shippedAt,
          deliveredAt: status === 'delivered' ? todayStr : so.deliveredAt
        };
      })
    );
    const actionLabel = status === 'delivered' ? 'Sales Order Delivered' : 'Sales Order Dispatched';
    addAuditLog(actionLabel, 'SalesOrder', soId, `Order ${soId} status updated to ${status}.`);
  };

  const handleAddSO = (so: SalesOrder) => {
    if (!checkActionGate('createSalesOrder')) return;
    if (so.items.some(line => saleHoldBlocksWithdrawal(line.itemId))) return;
    for (const item of so.items) {
      const invItem = inventory.find(i => i.id === item.itemId);
      const available = invItem?.currentStock || 0;
      const validation = validateSaleQuantity(available, item.quantity);
      if (!validation.valid) {
        notify({
          variant: 'error',
          messageKey: 'toast.store.saleExceedsStock',
          params: { error: validation.error || 'Requested quantity exceeds stock', itemName: invItem?.name || 'Item' }
        });
        return;
      }
    }

    let depletion: ReturnType<typeof planSaleStock>;
    try {
      depletion = planSaleStock(inventory, stockLevels, batches, warehouses, so.items);
    } catch (error) {
      notify({ variant: 'error', messageKey: 'toast.store.saleStockReconcile',
        details: [error instanceof Error ? error.message : 'Stock evidence is unavailable.'] });
      return;
    }
    const customer = customers.find(c => c.id === so.customerId);
    const isIntraState = !customer || !customer.state || customer.state.toLowerCase() === 'maharashtra';
    const safeSoId = ensureUniqueId(
      so.id,
      salesOrders.map(existing => existing.id),
      'SO-',
      AppClock.getCurrentDate().getTime()
    );
    const normalizedSo: SalesOrder = safeSoId === so.id ? so : { ...so, id: safeSoId };
    const rawInvoiceId = `INV-${normalizedSo.id.split('-')[1] || Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
    const invoiceId = ensureUniqueId(
      rawInvoiceId,
      invoices.map(existing => existing.id),
      'INV-'
    );
    const invoiceResult = createInvoiceFromSalesOrder({
      id: invoiceId,
      salesOrder: normalizedSo,
      customer,
      inventory,
      invoiceDate: normalizedSo.date,
      dueDate: AppClock.offsetDaysString(14, normalizedSo.date)
    });

    if (!invoiceResult.valid || !invoiceResult.invoice) {
      notify({
        variant: 'error',
        messageKey: 'toast.store.invoiceOutdatedGst',
        details: invoiceResult.errors && invoiceResult.errors.length > 0 ? invoiceResult.errors : undefined
      });
      return;
    }

    const newInvoice = invoiceResult.invoice;
    const totalTax = (newInvoice.cgst ?? 0) + (newInvoice.sgst ?? 0) + (newInvoice.igst ?? 0);
    const finalInvoiceTotal = newInvoice.totalAmount;

    const updatedSo: SalesOrder = {
      ...normalizedSo,
      totalAmount: finalInvoiceTotal
    };

    setSalesOrders([updatedSo, ...salesOrders]);
    setBatches(depletion.batches);
    setStockLevels(depletion.stockLevels);
    setInventory(depletion.inventory);

    setInvoices([newInvoice, ...invoices]);

    addAuditLog(
      'Create Sales Order',
      'SalesOrder',
      normalizedSo.id,
      `SO created for customer ${normalizedSo.customerName}. GST Calculated: ₹${totalTax.toFixed(2)} (${isIntraState ? 'CGST+SGST' : 'IGST'}). Invoice ${newInvoice.id} generated. ${depletion.details}`
    );
    return true;
  };

  const getWorkspaceInvoiceView = (invoice: Invoice) => workspaceInvoiceView(businessDataRef.current, invoice, now);
  const handleAddPayment = (p: Payment) => {
    if (!checkActionGate('recordPayment')) return false;
    if (!workspacePaymentAllowed(businessDataRef.current, p, now)) {
      notify({ variant: 'error', messageKey: 'toast.store.paymentAdjustedBalanceExceeded' });
      return false;
    }
    const safeId = ensureUniqueId(p.id, payments.map(existing => existing.id), 'PAY-', AppClock.getCurrentDate().getTime());
    const safePayment: Payment = safeId === p.id ? p : { ...p, id: safeId };
    setPayments([safePayment, ...payments]);
    setInvoices(
      invoices.map(inv => {
        if (inv.id === safePayment.invoiceId) {
          const newPaidAmount = inv.paidAmount + safePayment.amount;
          return { ...inv, paidAmount: newPaidAmount };
        }
        return inv;
      })
    );
    addAuditLog('Record Payment', 'Payment', safePayment.id, `Payment of ₹${safePayment.amount} received for invoice ${safePayment.invoiceId}`);
    return true;
  };

  const handleOpenPaymentReminder = (
    customerId: string,
    invoiceIds: string[]
  ): { url: string } | null => {
    if (!checkActionGate('openPaymentReminder')) return null;
    const customer = customers.find(c => c.id === customerId);
    if (!customer) return null;

    const businessName = warehouses[0]?.legalName || warehouses[0]?.name || 'InvPredict';
    const viewById = new Map(
      invoices.map(inv => [inv.id, getWorkspaceInvoiceView(inv)] as const)
    );
    const prepared = prepareCustomerPaymentReminder({
      customerId: customer.id,
      customerName: customer.name,
      customerContact: customer.contact,
      invoiceIds,
      invoices,
      salesOrders,
      getInvoiceView: id => viewById.get(id),
      formatDueDate: dueDate => AppClock.formatDisplayDate(dueDate),
      language,
      businessName,
      formatMoney: formatReminderInr
    });

    if (!prepared.url || prepared.overdueInvoiceIds.length === 0) return null;

    addAuditLog(
      'Payment reminder opened (WhatsApp)',
      'Customer',
      customer.id,
      `Opened WhatsApp payment reminder for ${customer.name} covering ${prepared.overdueInvoiceIds.join(', ')} (Total due: ${formatReminderInr(prepared.totalBalance)}).`
    );

    return { url: prepared.url };
  };

  const handleAddCustomer = (c: Customer) => {
    if (!checkActionGate('createCustomer')) return;
    setCustomers([...customers, c]);
    addAuditLog('Add Customer', 'Customer', c.id, `Customer ${c.name} added to database`);
  };

  const handleAddStaff = (newS: Staff) => {
    if (!checkActionGate('addStaff')) return;
    setStaff([...staff, newS]);
    addAuditLog('Onboard Staff', 'Staff', newS.id, `Onboarded new staff member ${newS.name} with role '${newS.role}'`);
  };

  const handleUpdateStaff = (updatedStaff: Staff[]) => {
    if (!checkActionGate('updateStaff')) return;
    setStaff(updatedStaff);
  };

  const handleAddDeadStockAdjustment = (a: InventoryAdjustment) => {
    if (!checkActionGate('recordStockAdjustment')) return;
    if (a.quantity < 0 && a.type === 'return' && saleHoldBlocksWithdrawal(a.itemId, a.warehouseId)) return;
    if (a.quantity < 0 && hasRecallWithdrawalConflict(a.itemId, a.warehouseId)) return;
    setAdjustments([a, ...adjustments]);
    setInventory(inventory.map(item => (item.id === a.itemId ? { ...item, currentStock: item.currentStock + a.quantity } : item)));
    setStockLevels(prevLevels => {
      let found = false;
      const next = prevLevels.map(sl => {
        if (sl.itemId === a.itemId && sl.warehouseId === a.warehouseId) {
          found = true;
          return { ...sl, quantity: Math.max(0, sl.quantity + a.quantity) };
        }
        return sl;
      });
      if (!found) {
        next.push({ itemId: a.itemId, warehouseId: a.warehouseId, quantity: Math.max(0, a.quantity) });
      }
      return next;
    });
    addAuditLog('Inventory Adjustment', 'InventoryAdjustment', a.id, `${a.type.toUpperCase()} of ${a.quantity} for item ${inventory.find(i => i.id === a.itemId)?.name}`);
  };

  const handleUpdateAdjustmentDisposition = (adjId: string, disposition: InventoryAdjustment['disposition']) => {
    if (!checkActionGate('updateDamageDisposition')) return;
    setAdjustments(prevAdjustments =>
      prevAdjustments.map(adj => {
        if (adj.id === adjId) {
          if (disposition === 'Repaired' && adj.disposition !== 'Repaired') {
            const restoreQty = Math.abs(adj.quantity);
            setInventory(prevInventory =>
              prevInventory.map(item => (item.id === adj.itemId ? { ...item, currentStock: item.currentStock + restoreQty } : item))
            );
            setStockLevels(prevLevels =>
              prevLevels.map(sl => {
                if (sl.itemId === adj.itemId && sl.warehouseId === adj.warehouseId) {
                  return { ...sl, quantity: sl.quantity + restoreQty };
                }
                return sl;
              })
            );
            addAuditLog('Restore Repaired Stock', 'InventoryAdjustment', adjId, `Repaired and restored ${restoreQty} units of ${inventory.find(i => i.id === adj.itemId)?.name} back to master stock.`);
          } else {
            addAuditLog('Update Damage Disposition', 'InventoryAdjustment', adjId, `Damage status changed as resolved under disposition: ${disposition}`);
          }
          return { ...adj, disposition };
        }
        return adj;
      })
    );
  };

  const handleAddBranchWarehouse = (w: Warehouse) => {
    if (!checkActionGate('createWarehouse')) return;
    setWarehouses([...warehouses, w]);
    setStockLevels(prev => {
      const next = [...prev];
      inventory.forEach(item => {
        next.push({ itemId: item.id, warehouseId: w.id, quantity: 0 });
      });
      return next;
    });
    setSyncStatuses(prev => [
      ...prev,
      {
        warehouseId: w.id,
        lastSyncedAt: 'Never Synced',
        syncStatus: 'pending_sync',
        unresolvedChangesCount: 0,
        latencyMs: 50
      }
    ]);
    addAuditLog('Add Warehouse', 'Warehouse', w.id, `Warehouse ${w.name} created at ${w.location}`);
  };

  const handleAddTransfer = (t: StockTransfer) => {
    if (!checkActionGate('createStockTransfer')) return;
    setTransfers([t, ...transfers]);
    addAuditLog(
      'Add Stock Transfer',
      'StockTransfer',
      t.id,
      `Stock transfer ${t.trackingNumber} initiated for ${t.quantity} items from ${warehouses.find(w => w.id === t.sourceWarehouseId)?.name} to ${warehouses.find(w => w.id === t.destWarehouseId)?.name}`
    );
  };

  const handleUpdateTransferStatus = (transferId: string, status: StockTransfer['status']) => {
    if (!checkActionGate('updateTransferStatus')) return;
    const transfer = transfers.find(row => row.id === transferId);
    if (transfer?.status === 'pending' && status === 'transit' &&
        (hasRecallWithdrawalConflict(transfer.itemId, transfer.sourceWarehouseId) ||
          saleHoldBlocksWithdrawal(transfer.itemId, transfer.sourceWarehouseId))) return;
    setTransfers(prevTransfers =>
      prevTransfers.map(trf => {
        if (trf.id === transferId) {
          const prevStatus = trf.status;

          if (status === 'transit' && prevStatus === 'pending') {
            setStockLevels(prevLevels =>
              prevLevels.map(sl => {
                if (sl.itemId === trf.itemId && sl.warehouseId === trf.sourceWarehouseId) {
                  return { ...sl, quantity: Math.max(0, sl.quantity - trf.quantity) };
                }
                return sl;
              })
            );
            addAuditLog('Stock Transfer Dispatched', 'StockTransfer', trf.id, `Dispatched shipment ${trf.trackingNumber} containing ${trf.quantity} units from ${warehouses.find(w => w.id === trf.sourceWarehouseId)?.name}.`);
          } else if (status === 'received' && prevStatus === 'transit') {
            setStockLevels(prevLevels =>
              prevLevels.map(sl => {
                if (sl.itemId === trf.itemId && sl.warehouseId === trf.destWarehouseId) {
                  return { ...sl, quantity: sl.quantity + trf.quantity };
                }
                return sl;
              })
            );
            addAuditLog('Stock Transfer Received', 'StockTransfer', trf.id, `Verified check-in of ${trf.quantity} units for shipment ${trf.trackingNumber} at ${warehouses.find(w => w.id === trf.destWarehouseId)?.name}.`);
          } else if (status === 'cancelled' && prevStatus === 'transit') {
            setStockLevels(prevLevels =>
              prevLevels.map(sl => {
                if (sl.itemId === trf.itemId && sl.warehouseId === trf.sourceWarehouseId) {
                  return { ...sl, quantity: sl.quantity + trf.quantity };
                }
                return sl;
              })
            );
            addAuditLog('Stock Transfer Aborted', 'StockTransfer', trf.id, `Aborted shipment ${trf.trackingNumber}; restored ${trf.quantity} units back to ${warehouses.find(w => w.id === trf.sourceWarehouseId)?.name}.`);
          } else if (status === 'cancelled' && prevStatus === 'pending') {
            addAuditLog('Stock Transfer Cancelled', 'StockTransfer', trf.id, `Cancelled pending transfer order ${trf.trackingNumber}.`);
          }
          return { ...trf, status };
        }
        return trf;
      })
    );
  };

  const handleSyncBranch = (whId: string) => {
    if (!checkActionGate('syncBranch')) return;
    setSyncStatuses(prev =>
      prev.map(s => {
        if (s.warehouseId === whId) {
          return {
            ...s,
            lastSyncedAt: AppClock.formatDateTime(),
            syncStatus: 'synced',
            unresolvedChangesCount: 0
          };
        }
        return s;
      })
    );
    addAuditLog('Branch Re-Sync', 'Warehouse', whId, `Manual parity synchronization triggered for branch ${warehouses.find(w => w.id === whId)?.name}`);
  };

  const handleSyncAllBranches = () => {
    if (!checkActionGate('syncAllBranches')) return;
    setSyncStatuses(prev =>
      prev.map(s => ({
        ...s,
        lastSyncedAt: AppClock.formatDateTime(),
        syncStatus: 'synced',
        unresolvedChangesCount: 0
      }))
    );
    addAuditLog('Global Branch Sync', 'Warehouse', 'ALL', 'Dispatched multi-branch sync requests to regional cloud buffers; all hubs report 100% database parity.');
  };

  const applyPersistedState = (data: PersistedStoreData, includeProtected: boolean) => {
    setInventory(data.inventory);
    setOrders(data.orders);
    setWarehouses(data.warehouses);
    setCategories(data.categories);
    setSuppliers(data.suppliers);
    setCustomers(data.customers);
    setInvoices(data.invoices);
    setPayments(data.payments);
    setPurchaseOrders(data.purchaseOrders);
    setSalesOrders(data.salesOrders);
    setAdjustments(data.adjustments);
    setBatches(data.batches);
    setAuditLogs(data.auditLogs);
    setApprovalWorkflow(data.approvalWorkflow);
    setPostingRecords(normalizePostingRecords(data));
    setSalesAllocation(data.salesAllocation);
    setEwayBills(data.ewayBills);
    setStockLevels(data.stockLevels);
    setTransfers(data.transfers);
    setSyncStatuses(data.syncStatuses);
    if (includeProtected) {
      setStaff(data.staff);
      setAdaptiveSettings(data.adaptiveSettings);
      setNotificationSettings(data.notificationSettings);
      setTaxSettings(data.taxSettings);
      setEwbSettings(data.ewbSettings);
      setUserNotificationStates(data.userNotificationStates);
    }
  };

  const handleDownloadBackup = (): DownloadBackupResult | null => {
    if (!checkActionGate('downloadBackup')) return null;
    const nowDate = AppClock.getCurrentDate();
    const datePart = AppClock.getCurrentDateString();
    const timePart = AppClock.formatDisplayTime(nowDate, {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false
    }).replace(/:/g, '');
    const filename = `invpredict-backup-${datePart}-${timePart}.json`;

    const snapshot = getCurrentSnapshot();
    const json = serializeSnapshot(snapshot);
    const countsSummary = [
      `items=${snapshot.data.inventory.length}`,
      `warehouses=${snapshot.data.warehouses.length}`,
      `customers=${snapshot.data.customers.length}`,
      `suppliers=${snapshot.data.suppliers.length}`,
      `POs=${snapshot.data.purchaseOrders.length}`,
      `SOs=${snapshot.data.salesOrders.length}`,
      `invoices=${snapshot.data.invoices.length}`,
      `payments=${snapshot.data.payments.length}`,
      `batches=${snapshot.data.batches.length}`
    ].join(', ');

    addAuditLog(
      'Backup downloaded',
      'System',
      filename,
      `Downloaded JSON backup snapshot (${countsSummary}; schema v${snapshot.schemaVersion}).`
    );

    return { snapshot, json, filename };
  };

  const publishCommittedSnapshot = (snapshot: BackupSnapshot, includeProtected: boolean) => {
    if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = null;
    pendingSaveRef.current = false;
    skipNextAutoSaveRef.current = true;
    revisionRef.current = snapshot.revision;
    setCurrentRevision(snapshot.revision);
    setLastSavedAt(snapshot.createdAt);
    setLastSavedBytes(estimateSnapshotBytes(snapshot));
    setStorageAvailable(true);
    lastSavedPayloadRef.current = JSON.stringify(snapshot.data);
    applyPersistedState(snapshot.data, includeProtected);
  };

  const getStockAllocationEvidence = (itemId: string, warehouseId?: string) => {
    if (!options?.salesStockEvidence || readOnlyWorkspace) return { status: 'unavailable' } as const;
    try {
      const snapshot = getCurrentSnapshot();
      const evidence = options.salesStockEvidence(snapshot);
      const item = evidence?.manifest.items.find(row => row.id === itemId);
      if (!evidence || !item) return { status: 'unavailable' } as const;
      verifySalesStockEvidence(snapshot.data, evidence, new Set([itemId]));
      const balances = readAllocationBalances(snapshot.data.salesAllocation?.history.events ?? []);
      const day = AppClock.getCurrentDateString();
      const { totals, conflicts } = warehouseId
        ? projectWarehouseAllocation(evidence, item, warehouseId, day, balances)
        : projectItemAllocation(evidence, item, day, balances);
      return { status: 'ready', totals, conflicts, policyKey: allocationPolicyKey(item) } as const;
    } catch {
      return { status: 'error' } as const;
    }
  };

  const handleSalesDraftCommand = async (command: SalesAllocationCommand, operationId: string): Promise<boolean> => {
    if (!checkActionGate('createSalesOrder') || !canPersistSalesDraft) return false;
    if (isSavingRef.current || multiTabConflict) {
      notify({ variant: 'warning', messageKey: 'backup.persistConflict' });
      return false;
    }
    const source = businessDataRef.current;
    workspaceWriteRef.current = true;
    try {
      if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
      const current = await storageRef.current.load('current');
      if ((current?.revision ?? 0) !== revisionRef.current ||
          ((!current || pendingSaveRef.current || JSON.stringify(source) !== lastSavedPayloadRef.current) &&
            !await persistCurrentState())) {
        notify({ variant: 'error', messageKey: 'backup.persistConflict' });
        return false;
      }
      if (businessDataRef.current !== source) return false;
      const result = await transactSalesAllocation(storageRef.current, {
        actorId: currentUser.id, operationId, command, expectedRevision: revisionRef.current
      }, options?.salesStockEvidence);
      if (result.ok === false) {
        if (result.error === 'stale') {
          postingReloadRef.current = true;
          setMultiTabConflict(true);
        }
        notify({ variant: 'error', messageKey: result.error === 'invoiceInvalid' ? 'toast.store.invoiceOutdatedGst'
          : result.error === 'allocationConflict' ? 'toast.store.saleStockReconcile'
          : result.error === 'stale' ? 'backup.persistConflict' : 'stockAllocation.draftFailed' });
        return false;
      }
      if (businessDataRef.current !== source) {
        postingReloadRef.current = true;
        setMultiTabConflict(true);
        notify({ variant: 'error', messageKey: 'backup.persistConflict' });
        return false;
      }
      publishCommittedSnapshot(result.snapshot, true);
      return true;
    } catch {
      notify({ variant: 'error', messageKey: 'stockAllocation.draftFailed' });
      return false;
    } finally {
      workspaceWriteRef.current = false;
      if (pendingSaveRef.current && !postingReloadRef.current) void persistCurrentState();
    }
  };

  const approvalPostEnabled = permitsFixturePosting();
  const executeApproval = async (command: ApprovalCommand) => {
    if (command.action === 'post' && !approvalPostEnabled) {
      throw new ApprovalError('unavailable', 'Live approval posting is disabled.');
    }
    if (workspaceWriteRef.current || isSavingRef.current || multiTabConflict || postingReloadRef.current || !currentUser?.id) {
      throw new ApprovalError('conflict', 'Wait for the workspace to finish saving or reload it before retrying.');
    }
    const source = businessDataRef.current;
    const actorId = currentUser.id;
    workspaceWriteRef.current = true;
    setApprovalBusy(true);
    try {
      const execute = createWorkspaceApprovalAdapter(storageRef.current, phase2Policies, {
        async begin() {
          if (saveTimerRef.current !== null) clearTimeout(saveTimerRef.current);
          saveTimerRef.current = null;
          const current = await storageRef.current.load('current');
          if ((current?.revision ?? 0) !== revisionRef.current) {
            postingReloadRef.current = true;
            setMultiTabConflict(true);
            throw new ApprovalError('stale', 'The workspace changed in another tab. Reload before proceeding.');
          }
          if (!current || pendingSaveRef.current || JSON.stringify(source) !== lastSavedPayloadRef.current) {
            if (!await persistCurrentState()) {
              pendingSaveRef.current = true;
              throw new ApprovalError('unavailable', 'Pending workspace changes could not be saved.');
            }
          }
          if (businessDataRef.current !== source) throw new ApprovalError('stale', 'Workspace edits changed during approval. Retry after saving.');
          return { actorId, revision: revisionRef.current };
        },
        publish(snapshot) {
          if (businessDataRef.current !== source) throw new ApprovalError('stale', 'Reload to reconcile committed approval and workspace edits.');
          publishCommittedSnapshot(snapshot, true);
        },
        end(result) {
          if (result === 'reload_required') {
            postingReloadRef.current = true;
            setMultiTabConflict(true);
          }
        }
      });
      const result = await execute(command);
      if (result.status !== 'ready') {
        throw new ApprovalError('stale', result.receipt ? 'Approval committed. Reload before making any further changes.' :
          'The workspace changed. Reload before approving or posting.');
      }
      return result.receipt;
    } finally {
      workspaceWriteRef.current = false;
      setApprovalBusy(false);
    }
  };

  const backupFailure = (reason: 'conflict' | 'storage_failed' | 'mirror_failed') => {
    if (reason === 'conflict') setMultiTabConflict(true);
    notify({ variant: 'error', messageKey: reason === 'conflict' ? 'backup.persistConflict' :
      reason === 'mirror_failed' ? 'backup.mirrorFailed' : 'backup.persistFailed' });
  };

  const handleMergeBackup = async (
    incomingSnapshot: BackupSnapshot,
    mergeOptions?: { confirmedWithoutUndo?: boolean }
  ): Promise<MergeBackupResult> => {
    if (!checkActionGate('mergeBackup')) return { ok: false, reason: 'denied' };
    if (isSavingRef.current || multiTabConflict) {
      notify({ variant: 'warning', messageKey: 'backup.persistConflict' });
      return { ok: false, reason: 'conflict' };
    }
    isSavingRef.current = true;
    workspaceWriteRef.current = true;
    try {
      const result = await commitBackupMerge(storageRef.current, getCurrentSnapshot(), incomingSnapshot, currentUser,
        mergeOptions?.confirmedWithoutUndo);
      if ('reason' in result) {
        if (result.reason === 'conflict' || result.reason === 'storage_failed') backupFailure(result.reason);
        return result;
      }
      publishCommittedSnapshot(result.snapshot, false);
      setHasPreviousSnapshot(result.hasPrevious);
      if (!writeBackupLocalStorage(result.snapshot.localStorage)) {
        backupFailure('mirror_failed');
        return { ok: false, reason: 'mirror_failed' };
      }
      return { ok: true, plan: result.plan, addedCount: result.addedCount };
    } finally {
      workspaceWriteRef.current = false;
      isSavingRef.current = false;
    }
  };

  const handleUndoMerge = async (): Promise<UndoMergeResult> => {
    if (!checkActionGate('undoMerge')) return { ok: false, reason: 'denied' };
    if (isSavingRef.current || multiTabConflict) {
      notify({ variant: 'warning', messageKey: 'backup.persistConflict' });
      return { ok: false, reason: 'conflict' };
    }
    isSavingRef.current = true;
    workspaceWriteRef.current = true;
    try {
      const result = await commitBackupUndo(storageRef.current, getCurrentSnapshot(), currentUser);
      if ('reason' in result) {
        if (result.reason === 'conflict' || result.reason === 'storage_failed') backupFailure(result.reason);
        if (result.reason === 'no_previous') setHasPreviousSnapshot(false);
        if (result.reason === 'allocation_history') {
          notify({ variant: 'error', messageKey: 'stockAllocation.historyProtected' });
          return { ok: false, reason: 'denied' };
        }
        if (result.reason === 'approval_history') {
          notify({ variant: 'error', messageKey: 'backup.undoApprovalUnavailable' });
          return { ok: false, reason: 'denied' };
        }
        return { ok: false, reason: result.reason };
      }
      publishCommittedSnapshot(result.snapshot, true);
      setHasPreviousSnapshot(false);
      if (!writeBackupLocalStorage(result.snapshot.localStorage)) {
        backupFailure('mirror_failed');
        return { ok: false, reason: 'mirror_failed' };
      }
      return { ok: true };
    } finally {
      workspaceWriteRef.current = false;
      isSavingRef.current = false;
    }
  };

  const handleClearSavedData = async (): Promise<ClearSavedDataResult> => {
    if (!checkActionGate('clearSavedData')) return { ok: false, reason: 'denied' };
    const persisted = await storageRef.current.load('current').catch(() => null);
    if (businessDataRef.current.salesAllocation?.history.receipts.length || persisted?.data.salesAllocation?.history.receipts.length) {
      notify({ variant: 'error', messageKey: 'stockAllocation.historyProtected' });
      return { ok: false, reason: 'denied' };
    }

    try {
      await clearRiskInboxReviews();
    } catch {
      notify({ variant: 'error', messageKey: 'backup.clearRiskReviewsFailed' });
      return { ok: false, reason: 'risk_reviews_unavailable' };
    }

    try {
      await storageRef.current.clearAll();
    } catch (error) {
      if (error instanceof SnapshotStorageError && error.code === 'protected_history') {
        notify({ variant: 'error', messageKey: 'stockAllocation.historyProtected' });
        return { ok: false, reason: 'denied' };
      }
      // Continue resetting in-memory state even if storage clear fails
    }

    clearBackupLocalStorage();

    const seed = createSeedData();
    const clearAuditEntry = createAuditEvent({
      action: 'Saved data cleared',
      entityType: 'System',
      entityId: 'browser-storage',
      details: 'Cleared browser-saved data and reset workspace to fresh sample data.',
      operatorName: currentUser?.name,
      operatorRole: currentUser?.role,
      operatorId: currentUser?.id
    });

    const freshData: PersistedStoreData = {
      inventory: seed.inventory,
      orders: seed.orders,
      warehouses: seed.warehouses,
      categories: seed.categories,
      suppliers: seed.suppliers,
      customers: seed.customers,
      invoices: seed.invoices,
      payments: seed.payments,
      purchaseOrders: seed.purchaseOrders,
      salesOrders: seed.salesOrders,
      adjustments: seed.adjustments,
      batches: seed.batches,
      staff: seed.staff,
      auditLogs: [clearAuditEntry, ...seed.auditLogs],
      ewayBills: seed.ewayBills,
      stockLevels: buildDefaultStockLevels(seed.inventory),
      transfers: seed.transfers,
      syncStatuses: seed.syncStatuses,
      adaptiveSettings: {},
      notificationSettings: DEFAULT_NOTIFICATION_SETTINGS,
      taxSettings: DEFAULT_TAX_SETTINGS,
      ewbSettings: DEFAULT_EWAY_BILL_SETTINGS,
      userNotificationStates: {}
    };

    skipNextAutoSaveRef.current = true;
    revisionRef.current = 0;
    setCurrentRevision(0);
    setHasPreviousSnapshot(false);
    setMultiTabConflict(false);
    setLastSavedAt(null);
    setLastSavedBytes(0);
    setCurrentStaffId(resolveDefaultAdminId(seed.staff));
    applyPersistedState(freshData, true);
    lastSavedPayloadRef.current = JSON.stringify(freshData);

    return { ok: true };
  };

  const remote = options?.categoryWriters;
  const categoryWriteQueueRef = useRef<Promise<void>>(Promise.resolve());
  const canManageCategories = canManageItemCategories(currentUser, remote ? currentUser.role : undefined);

  const catalogWrite = <T,>(write: () => Promise<T>): Promise<T> => {
    const operation = categoryWriteQueueRef.current.then(write);
    categoryWriteQueueRef.current = operation.then(() => undefined, () => undefined);
    return operation;
  };

  const catalogFailure = (error: unknown): CategorySaveResult => {
    const message = error instanceof Error ? error.message : '';
    switch (message) {
      case 'categories.stale':
      case 'categories.duplicate':
      case 'categories.invalidParent':
      case 'categories.invalidClassification':
      case 'categories.inactiveSelection':
      case 'categories.referenced':
      case 'categories.permissionDenied':
      case 'categories.invalidName':
      case 'categories.invalidDescription':
        return { ok: false, problem: message };
      default:
        return { ok: false, problem: 'categories.saveFailed' };
    }
  };

  const handleSaveItemCategory = async (draft: Category, editing: boolean): Promise<CategorySaveResult> => {
    if (!checkActionGate('manageItemCategories') || !canManageCategories) {
      return { ok: false, problem: 'categories.permissionDenied' };
    }
    const candidate = normalizeCategory(draft);
    const current = categories.find(row => row.id === candidate.id);
    if (editing ? !current || current.updatedAt !== candidate.updatedAt : Boolean(current)) {
      return { ok: false, problem: 'categories.stale' };
    }
    const problem = validateCategory(candidate, categories, inventory);
    if (problem) return { ok: false, problem };
    try {
      const saved = remote
        ? await catalogWrite(() => remote.saveCategory(candidate, editing))
        : { ...candidate, updatedAt: AppClock.getCurrentDate().toISOString() };
      setCategories(prev => editing ? prev.map(row => row.id === saved.id ? saved : row) : [...prev, saved]);
      if (!remote) addAuditLog('Save Item Category', 'Category', saved.id, saved.name);
      return { ok: true };
    } catch (error) {
      return catalogFailure(error);
    }
  };

  const handleClassifyItem = async (previous: InventoryItem, next: ItemClassification): Promise<CategorySaveResult> => {
    if (!checkActionGate('classifyItem') || !canManageCategories) {
      return { ok: false, problem: 'categories.permissionDenied' };
    }
    const current = inventory.find(item => item.id === previous.id);
    if (!current || !sameClassification(current, previous)) return { ok: false, problem: 'categories.stale' };
    if (sameClassification(current, next)) return { ok: true };
    const problem = validateItemClassification(next, categories, current);
    if (problem) return { ok: false, problem };
    try {
      if (remote) await catalogWrite(() => remote.classifyItem(current.id, current, next));
      setInventory(prev => prev.map(item => item.id === current.id ? {
        ...item, categoryId: next.categoryId, subcategoryId: next.subcategoryId
      } : item));
      if (!remote) addAuditLog('Classify Inventory Item', 'InventoryItem', current.id, current.name);
      return { ok: true };
    } catch (error) {
      return catalogFailure(error);
    }
  };

  return {
    // State
    inventory,
    orders,
    adaptiveSettings,
    setAdaptiveSettings,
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
    setStaff,
    currentStaffId,
    setCurrentStaffId,
    auditLogs: canSeeAudit ? auditLogs : [],
    reportAuditLogs,
    ewayBills,
    ewbSettings,
    taxSettings,
    activeTab: navigation.activeTab,
    setActiveTab,
    handleTabChange: navigation.handleTabChange,
    activeNavItem: navigation.activeNavItem,
    navigationGroups: navigation.groups,
    selectNavItem: navigation.selectNavItem,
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
    executeApproval,
    approvalPostEnabled,
    approvalBusy,
    preloadedPOItem,
    setPreloadedPOItem,
    searchQuery,
    setSearchQuery,
    invoiceReference,
    setInvoiceReference,
    // Persistence metadata
    persistence: {
      storageAvailable,
      storageKind: storageRef.current.kind,
      storageWarning,
      dismissStorageWarning,
      multiTabConflict,
      lastSavedAt,
      lastSavedBytes,
      hasPreviousSnapshot,
      revision: currentRevision,
      getCurrentSnapshot
    },
    // Derived
    now,
    reorderPredictions,
    varianceAnalysis,
    totalStats,
    // Handlers
    addAuditLog,
    checkPermission,
    checkActionGate,
    handleUpdateUserState,
    handleSaveNotificationSettings,
    handleNotificationActionNavigate,
    handleGenerateEwbForInvoice,
    handleGenerateEwbForTransfer,
    handleUpdateEwbVehicle,
    handleCancelEwb,
    handleAddPlannedOrder,
    handleApplyAdaptiveSettings,
    handleUpdateActuals,
    handleUpdateStock,
    handleAddItem,
    canManageCategories,
    handleSaveItemCategory,
    handleClassifyItem,
    handleBulkImport,
    handleBulkImportBatches,
    handleDeleteItem,
    handleGenerateIRN,
    handleAddWarehouse,
    handleUpdateWarehouse,
    handleAddAdjustment,
    handleAddBatch,
    handleRecallBatch,
    handleAddPO,
    handleCreatePlannerDrafts,
    handleCreateDraftPoFromAlert,
    handleAddSupplier,
    handleReceivePO,
    handleUpdateSOStatus,
    handleAddSO,
    savedSalesDraft,
    salesAllocation,
    getStockAllocationEvidence,
    canPersistSalesDraft,
    handleSalesDraftCommand,
    handleAddPayment,
    getWorkspaceInvoiceView,
    handleOpenPaymentReminder,
    handleAddCustomer,
    handleAddStaff,
    handleUpdateStaff,
    handleAddDeadStockAdjustment,
    handleUpdateAdjustmentDisposition,
    handleAddBranchWarehouse,
    handleAddTransfer,
    handleUpdateTransferStatus,
    handleSyncBranch,
    handleSyncAllBranches,
    handleDownloadBackup,
    handleMergeBackup,
    handleUndoMerge,
    handleClearSavedData
  };
}
