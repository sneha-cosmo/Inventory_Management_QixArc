/**
 * Pure Domain Rules: Role-Based Access Control (RBAC) Permissions Matrix
 * Single source of truth for authorization across all application modules.
 */

export type StaffRole =
  | 'admin'
  | 'inventory_manager'
  | 'billing_clerk'
  | 'production_supervisor'
  | 'viewer'
  | 'staff_viewer'; // legacy alias for viewer

export const ROLE_DISPLAY_NAMES: Record<string, string> = {
  admin: 'Super Admin',
  inventory_manager: 'Inventory Manager',
  billing_clerk: 'Billing Clerk',
  production_supervisor: 'Production Supervisor',
  viewer: 'Staff Viewer',
  staff_viewer: 'Staff Viewer'
};

export type PermissionKey =
  | 'editInventory'
  | 'manageWarehouses'
  | 'manageSuppliers'
  | 'manageCustomers'
  | 'createPO'
  | 'receivePO'
  | 'createSO'
  | 'shipOrder'
  | 'recordPayment'
  | 'generateInvoices'
  | 'makeAdjustments'
  | 'manageBatches'
  | 'recallBatch'
  | 'executeRecall'
  | 'transferStock'
  | 'syncBranches'
  | 'manageProduction'
  | 'recordConsumption'
  | 'viewFinancials'
  | 'viewReports'
  | 'manageStaff'
  | 'manageStaffRoles'
  | 'manageAuditLogs'
  | 'manageTallyGst'
  | 'syncTally'
  | 'fileGst'
  | 'resetData'
  | 'generateEwayBill'
  | 'cancelEwayBill'
  | 'configureSettings';

export interface UserLike {
  readOnlyWorkspace?: boolean;
  id?: string;
  name?: string;
  role: string;
  permissions?: Record<string, boolean>;
}

/**
 * Standard default permissions granted by role alone.
 */
export const ROLE_PERMISSIONS: Record<string, PermissionKey[]> = {
  admin: [
    'editInventory',
    'manageWarehouses',
    'manageSuppliers',
    'manageCustomers',
    'createPO',
    'receivePO',
    'createSO',
    'shipOrder',
    'recordPayment',
    'generateInvoices',
    'makeAdjustments',
    'manageBatches',
    'recallBatch',
    'executeRecall',
    'transferStock',
    'syncBranches',
    'manageProduction',
    'recordConsumption',
    'viewFinancials',
    'viewReports',
    'manageStaff',
    'manageStaffRoles',
    'manageAuditLogs',
    'manageTallyGst',
    'syncTally',
    'fileGst',
    'resetData',
    'generateEwayBill',
    'cancelEwayBill',
    'configureSettings'
  ],
  inventory_manager: [
    'editInventory',
    'manageWarehouses',
    'manageSuppliers',
    'createPO',
    'receivePO',
    'makeAdjustments',
    'manageBatches',
    'recallBatch',
    'executeRecall',
    'transferStock',
    'syncBranches',
    'manageProduction',
    'recordConsumption',
    'viewFinancials',
    'viewReports',
    'generateEwayBill',
    'configureSettings'
  ],
  billing_clerk: [
    'createSO',
    'shipOrder',
    'generateInvoices',
    'recordPayment',
    'manageCustomers',
    'viewFinancials',
    'viewReports',
    'manageTallyGst',
    'syncTally',
    'fileGst',
    'generateEwayBill'
  ],
  production_supervisor: [
    'manageProduction',
    'recordConsumption',
    'viewFinancials',
    'viewReports'
  ],
  viewer: [
    'viewFinancials',
    'viewReports'
  ],
  staff_viewer: [
    'viewFinancials',
    'viewReports'
  ]
};

export const CANONICAL_ROLES = [
  'admin',
  'inventory_manager',
  'billing_clerk',
  'production_supervisor',
  'viewer'
] as const;

/**
 * Mapping of the 9 fine-grained matrix switches to the underlying permission keys they control.
 * Switches act as per-user overrides on top of role defaults.
 */
export const SWITCH_TO_PERMISSIONS_MAP: Record<string, PermissionKey[]> = {
  createOrders: ['createPO', 'receivePO', 'createSO', 'shipOrder'],
  editInventory: ['editInventory'],
  makeAdjustments: ['makeAdjustments'],
  manageBatches: ['manageBatches', 'recallBatch', 'executeRecall'],
  manageWarehouses: ['manageWarehouses', 'transferStock', 'syncBranches'],
  viewFinancials: ['viewFinancials'],
  manageStaff: ['manageStaff', 'manageStaffRoles'],
  generateReports: ['viewReports'],
  deleteAuditLogs: ['manageAuditLogs'],
  // Legacy / UI aliases
  recordPayments: ['recordPayment'],
  manageSuppliers: ['manageSuppliers'],
  executeRecall: ['executeRecall', 'recallBatch'],
  viewReports: ['viewReports']
};

/**
 * Normalizes a role string to one of the 5 canonical role IDs.
 */
export function normalizeRole(role: string): string {
  const cleaned = (role || '').toLowerCase().trim();
  if (cleaned === 'staff_viewer') return 'viewer';
  return cleaned;
}

/**
 * Single source of truth permission evaluator.
 * Evaluates whether a user has permission based on role defaults and per-user switch overrides.
 */
export function can(
  user: UserLike | null | undefined,
  permission: PermissionKey
): boolean {
  if (!user || !user.role) return false;
  if (user.readOnlyWorkspace && permission !== 'viewReports' && permission !== 'viewFinancials' && permission !== 'manageAuditLogs') return false;
  const role = normalizeRole(user.role);

  // Admin always has full clearance across all operations
  if (role === 'admin') return true;

  // HARD BOUNDARIES that can NEVER be granted by switches to certain roles:
  // 1. Staff Viewer is strictly read-only and never gets write/mutate/admin permissions
  if (role === 'viewer') {
    if (
      permission === 'createPO' ||
      permission === 'receivePO' ||
      permission === 'createSO' ||
      permission === 'shipOrder' ||
      permission === 'editInventory' ||
      permission === 'manageWarehouses' ||
      permission === 'manageSuppliers' ||
      permission === 'manageCustomers' ||
      permission === 'recordPayment' ||
      permission === 'generateInvoices' ||
      permission === 'makeAdjustments' ||
      permission === 'manageBatches' ||
      permission === 'recallBatch' ||
      permission === 'executeRecall' ||
      permission === 'transferStock' ||
      permission === 'syncBranches' ||
      permission === 'manageProduction' ||
      permission === 'recordConsumption' ||
      permission === 'manageStaff' ||
      permission === 'manageStaffRoles' ||
      permission === 'manageAuditLogs' ||
      permission === 'manageTallyGst' ||
      permission === 'syncTally' ||
      permission === 'fileGst' ||
      permission === 'resetData' ||
      permission === 'generateEwayBill' ||
      permission === 'cancelEwayBill' ||
      permission === 'configureSettings'
    ) {
      return false;
    }
  }

  // 2. Billing Clerk never gets createPO or receivePO
  if (role === 'billing_clerk') {
    if (permission === 'createPO' || permission === 'receivePO') {
      return false;
    }
  }

  // 3. Inventory Manager never gets sales orders (createSO, shipOrder)
  if (role === 'inventory_manager') {
    if (permission === 'createSO' || permission === 'shipOrder') {
      return false;
    }
  }

  // 4. Production Supervisor never gets POs or SOs
  if (role === 'production_supervisor') {
    if (
      permission === 'createPO' ||
      permission === 'receivePO' ||
      permission === 'createSO' ||
      permission === 'shipOrder'
    ) {
      return false;
    }
  }

  // 5. Non-Admin never gets manageAuditLogs, manageStaff, manageStaffRoles, cancelEwayBill, or resetData
  if (
    permission === 'manageAuditLogs' ||
    permission === 'manageStaff' ||
    permission === 'manageStaffRoles' ||
    permission === 'cancelEwayBill' ||
    permission === 'resetData'
  ) {
    return false;
  }

  // Check per-user explicit switch overrides if present
  if (user.permissions) {
    // 1. Direct permission override
    if (typeof user.permissions[permission] === 'boolean') {
      return user.permissions[permission];
    }

    // 2. Check if one of the 9 UI switches controls this permission
    for (const [switchKey, controlledKeys] of Object.entries(SWITCH_TO_PERMISSIONS_MAP)) {
      if (controlledKeys.includes(permission)) {
        const switchVal = user.permissions[switchKey];
        if (typeof switchVal === 'boolean') {
          return switchVal;
        }
      }
    }
  }

  // Fallback to role defaults
  const rolePerms = ROLE_PERMISSIONS[role] || [];
  return rolePerms.includes(permission);
}

/**
 * Accesses a staff member's switch state safely without direct external .permissions[ reads.
 */
export function getUserPermissionSwitch(user: UserLike | null | undefined, switchKey: string): boolean {
  if (!user || !user.permissions) {
    if (!user || !user.role) return false;
    const defaults = getRoleDefaultSwitches(user.role);
    return !!defaults[switchKey];
  }
  const val = user.permissions[switchKey];
  if (typeof val === 'boolean') return val;
  const defaults = getRoleDefaultSwitches(user.role);
  return !!defaults[switchKey];
}

/**
 * Updates a switch value on a staff object.
 */
export function setUserPermissionSwitch<T extends UserLike>(user: T, switchKey: string, value: boolean): T {
  return {
    ...user,
    permissions: {
      ...user.permissions,
      [switchKey]: value
    }
  };
}

/**
 * Toggles a switch value on a staff object.
 */
export function toggleUserPermissionSwitch<T extends UserLike>(user: T, switchKey: string): T {
  const current = getUserPermissionSwitch(user, switchKey);
  return setUserPermissionSwitch(user, switchKey, !current);
}

/**
 * Standard default switch states for each role.
 */
export function getRoleDefaultSwitches(role: string): Record<string, boolean> {
  const normalized = normalizeRole(role);
  switch (normalized) {
    case 'admin':
      return {
        createOrders: true,
        editInventory: true,
        makeAdjustments: true,
        manageBatches: true,
        manageWarehouses: true,
        viewFinancials: true,
        manageStaff: true,
        generateReports: true,
        deleteAuditLogs: true,
        executeRecall: true,
        manageSuppliers: true,
        recordPayments: true,
        viewReports: true
      };
    case 'inventory_manager':
      return {
        createOrders: true,
        editInventory: true,
        makeAdjustments: true,
        manageBatches: true,
        manageWarehouses: true,
        viewFinancials: true,
        manageStaff: false,
        generateReports: true,
        deleteAuditLogs: false,
        executeRecall: true,
        manageSuppliers: true,
        recordPayments: false,
        viewReports: true
      };
    case 'billing_clerk':
      return {
        createOrders: true,
        editInventory: false,
        makeAdjustments: false,
        manageBatches: false,
        manageWarehouses: false,
        viewFinancials: true,
        manageStaff: false,
        generateReports: true,
        deleteAuditLogs: false,
        executeRecall: false,
        manageSuppliers: false,
        recordPayments: true,
        viewReports: true
      };
    case 'production_supervisor':
      return {
        createOrders: false,
        editInventory: false,
        makeAdjustments: false,
        manageBatches: false,
        manageWarehouses: false,
        viewFinancials: true,
        manageStaff: false,
        generateReports: false,
        deleteAuditLogs: false,
        executeRecall: false,
        manageSuppliers: false,
        recordPayments: false,
        viewReports: false
      };
    case 'viewer':
    default:
      return {
        createOrders: false,
        editInventory: false,
        makeAdjustments: false,
        manageBatches: false,
        manageWarehouses: false,
        viewFinancials: true,
        manageStaff: false,
        generateReports: true,
        deleteAuditLogs: false,
        executeRecall: false,
        manageSuppliers: false,
        recordPayments: false,
        viewReports: true
      };
  }
}

/**
 * Legacy role-only evaluator kept for backward compatibility with pure functions.
 */
export function hasPermission(role: string, permission: PermissionKey): boolean {
  return can({ role }, permission);
}

/**
 * Standard denial explanation tooltip generator.
 */
export function getPermissionDeniedTooltip(permission: PermissionKey, language: string = 'en'): string {
  if (language === 'ta') {
    return 'இந்த செயலைச் செய்ய உங்கள் பயனர் சுயவிவரத்திற்கு அனுமதி இல்லை.';
  }
  switch (permission) {
    case 'editInventory':
      return 'Only Admin and Inventory Manager can create, edit, or delete items.';
    case 'manageWarehouses':
      return 'Only Admin and Inventory Manager can manage warehouse locations.';
    case 'manageSuppliers':
      return 'Only Admin and Inventory Manager can manage suppliers.';
    case 'manageCustomers':
      return 'Only Admin and Billing Clerk can manage customers.';
    case 'createPO':
      return 'Only Admin and Inventory Manager can generate purchase orders.';
    case 'receivePO':
      return 'Only Admin and Inventory Manager can receive goods on purchase orders.';
    case 'createSO':
      return 'Only Admin and Billing Clerk can create sales orders.';
    case 'shipOrder':
      return 'Only Admin and Billing Clerk can dispatch and ship sales orders.';
    case 'recordPayment':
      return 'Only Admin and Billing Clerk can record payments.';
    case 'generateInvoices':
      return 'Only Admin and Billing Clerk can generate invoices and register IRNs.';
    case 'makeAdjustments':
      return 'Only Admin and Inventory Manager can record stock adjustments.';
    case 'manageBatches':
      return 'Only Admin and Inventory Manager can manage batch lots.';
    case 'recallBatch':
    case 'executeRecall':
      return 'Only Admin and Inventory Manager can initiate product recalls.';
    case 'transferStock':
      return 'Only Admin and Inventory Manager can initiate or process stock transfers.';
    case 'syncBranches':
      return 'Only Admin and Inventory Manager can trigger branch data synchronization.';
    case 'manageProduction':
      return 'Only Admin, Inventory Manager, and Production Supervisor can manage production planning and history.';
    case 'recordConsumption':
      return 'Only Admin, Inventory Manager, and Production Supervisor can record material consumption.';
    case 'manageStaff':
    case 'manageStaffRoles':
      return 'Only Super Admin can manage employee credentials, roles, and permission matrices.';
    case 'manageAuditLogs':
      return 'Only Super Admin can delete or reset system audit logs.';
    case 'resetData':
      return 'Only Super Admin can clear or factory-reset operational logs.';
    case 'syncTally':
      return 'Only Admin and Billing Clerk can synchronize Tally vouchers or configure Tally settings.';
    case 'fileGst':
      return 'Only Admin and Billing Clerk can run GST filing simulations.';
    case 'manageTallyGst':
      return 'Only Admin and Billing Clerk can perform Tally sync or file GST returns.';
    case 'generateEwayBill':
      return 'Only Admin, Inventory Manager, and Billing Clerk can manage e-way bills.';
    case 'cancelEwayBill':
      return 'Only Super Admin can cancel an e-way bill.';
    case 'configureSettings':
      return 'Only Admin and Inventory Manager can modify shared notification settings.';
    default:
      return 'Access restricted: Your current active profile lacks the required permission.';
  }
}

export interface ActionDefinition {
  permissions: PermissionKey[];
  label: string;
}

/**
 * Single source of truth mapping every mutating application action to its required
 * permission key(s) and human-readable audit label. Both UI controls (via useActionGate)
 * and state/panel handlers (via guardAction) read from this registry.
 */
export const ACTION_PERMISSION_MAP = {
  generateEwayBill: { permissions: ['generateEwayBill'], label: 'Generate E-Way Bill' },
  updateEwayBillVehicle: { permissions: ['generateEwayBill'], label: 'Update E-Way Bill Vehicle' },
  cancelEwayBill: { permissions: ['cancelEwayBill'], label: 'Cancel E-Way Bill' },
  createProductionPlan: { permissions: ['manageProduction'], label: 'Create Production Plan' },
  logProductionRun: { permissions: ['manageProduction'], label: 'Log Production Run' },
  deleteProductionRecord: { permissions: ['manageProduction'], label: 'Delete Production Record' },
  logReorderFeedback: { permissions: ['manageProduction'], label: 'Log Reorder Feedback' },
  deleteReorderRecord: { permissions: ['manageProduction'], label: 'Delete Reorder Record' },
  toggleAdaptiveMultipliers: { permissions: ['manageProduction'], label: 'Toggle Adaptive Multipliers' },
  resetProductionLogs: { permissions: ['resetData'], label: 'Factory Reset Production & Reorder Logs' },
  recordConsumption: { permissions: ['recordConsumption'], label: 'Record Consumption Actuals' },
  updateStock: { permissions: ['editInventory'], label: 'Update Stock' },
  createItem: { permissions: ['editInventory'], label: 'Create Item' },
  manageItemCategories: { permissions: ['editInventory'], label: 'Manage Categories' },
  classifyItem: { permissions: ['editInventory'], label: 'Edit Item Classification' },
  bulkImportItems: { permissions: ['editInventory'], label: 'Bulk Import Items' },
  deleteItem: { permissions: ['editInventory'], label: 'Delete Item' },
  createWarehouse: { permissions: ['manageWarehouses'], label: 'Create Warehouse' },
  updateWarehouse: { permissions: ['manageWarehouses'], label: 'Update Warehouse Details' },
  recordStockAdjustment: { permissions: ['makeAdjustments'], label: 'Record Stock Adjustment' },
  updateDamageDisposition: { permissions: ['makeAdjustments'], label: 'Update Damage Disposition' },
  createBatch: { permissions: ['manageBatches'], label: 'Add Batch' },
  bulkImportBatches: { permissions: ['manageBatches'], label: 'Bulk Import Batches' },
  initiateBatchRecall: { permissions: ['executeRecall'], label: 'Initiate Batch Recall' },
  createPurchaseOrder: { permissions: ['createPO'], label: 'Generate Purchase Order' },
  createDraftPoFromAlert: { permissions: ['createPO'], label: 'Create Draft PO from Reorder Alert' },
  createSupplier: { permissions: ['manageSuppliers'], label: 'Create Supplier' },
  receivePurchaseOrder: { permissions: ['receivePO'], label: 'Receive Goods on PO' },
  createSalesOrder: { permissions: ['createSO'], label: 'Create Sales Order' },
  scanToSell: { permissions: ['createSO'], label: 'Scan to Sell' },
  shipSalesOrder: { permissions: ['shipOrder'], label: 'Ship / Dispatch Sales Order' },
  generateIrn: { permissions: ['generateInvoices'], label: 'Generate E-Invoice & IRN' },
  recordPayment: { permissions: ['recordPayment'], label: 'Record Payment' },
  openPaymentReminder: { permissions: ['recordPayment'], label: 'Open Payment Reminder (WhatsApp)' },
  createCustomer: { permissions: ['manageCustomers'], label: 'Create Customer' },
  manageTableOrder: { permissions: ['createSO'], label: 'Manage Table Billing Order' },
  cashOutTableBill: { permissions: ['createSO', 'recordPayment'], label: 'Cash Out Table Bill & Record Payment' },
  addStaff: { permissions: ['manageStaff'], label: 'Onboard Staff Member' },
  updateStaff: { permissions: ['manageStaff'], label: 'Update Staff Role & Permissions' },
  removeStaff: { permissions: ['manageStaff'], label: 'Decommission Staff Profile' },
  createStockTransfer: { permissions: ['transferStock'], label: 'Create Stock Transfer' },
  updateTransferStatus: { permissions: ['transferStock'], label: 'Update Transfer Status' },
  syncBranch: { permissions: ['syncBranches'], label: 'Synchronize Branch Data' },
  syncAllBranches: { permissions: ['syncBranches'], label: 'Synchronize All Branches' },
  syncTally: { permissions: ['syncTally'], label: 'Synchronize Tally Vouchers' },
  configureTally: { permissions: ['syncTally'], label: 'Configure Tally Ledger Mappings & Gateway' },
  clearTallyLogs: { permissions: ['resetData'], label: 'Clear Tally Sync Logs' },
  simulateGstFiling: { permissions: ['fileGst'], label: 'Simulate GST Filing' },
  saveNotificationSettings: { permissions: ['configureSettings'], label: 'Update Shared Notification Settings' },
  downloadBackup: { permissions: ['resetData'], label: 'Download Backup Snapshot' },
  mergeBackup: { permissions: ['resetData'], label: 'Add Data From Backup' },
  undoMerge: { permissions: ['resetData'], label: 'Undo Last Backup Merge' },
  clearSavedData: { permissions: ['resetData'], label: 'Clear Saved Data & Reset to Sample' },
  exportBarcodeLabels: { permissions: ['editInventory'], label: 'Export & Print Barcode Labels' }
} as const satisfies Record<string, ActionDefinition>;

export type ActionName = keyof typeof ACTION_PERMISSION_MAP;

export interface ActionGateResult {
  allowed: boolean;
  reason: string;
  action: ActionName;
  label: string;
  permissions: readonly PermissionKey[];
  missingPermissions: PermissionKey[];
}

/**
 * Pure unified gate evaluator used by both UI controls (via useActionGate)
 * and action handlers (via guardAction).
 */
export function evaluateActionGate(
  user: UserLike | null | undefined,
  action: ActionName,
  language: string = 'en'
): ActionGateResult {
  const def = ACTION_PERMISSION_MAP[action];
  const missingPermissions = def.permissions.filter(perm => !can(user, perm));
  const allowed = missingPermissions.length === 0;
  const reason = allowed
    ? ''
    : getPermissionDeniedTooltip(missingPermissions[0], language);

  return {
    allowed,
    reason,
    action,
    label: def.label,
    permissions: def.permissions,
    missingPermissions
  };
}

export type AuditLogWriter = (
  action: string,
  entityType: string,
  entityId: string,
  details: string
) => void;

/**
 * Handler-side enforcement using the exact same evaluateActionGate() logic as UI controls.
 * When denied, emits a "Permission denied" audit event recording user, role, action, and
 * required permission(s), and returns false so the caller aborts without state mutation.
 */
export function guardAction(params: {
  user: UserLike | null | undefined;
  action: ActionName;
  addAuditLog?: AuditLogWriter;
  language?: string;
}): boolean {
  const { user, action, addAuditLog, language = 'en' } = params;
  const gate = evaluateActionGate(user, action, language);
  if (!gate.allowed) {
    const userName = user?.name || 'Unknown User';
    const userRole = user?.role || 'unknown';
    const missing = gate.missingPermissions.join(', ');
    addAuditLog?.(
      'Permission denied',
      'Security',
      gate.label,
      `Permission denied: User '${userName}' with role '${userRole}' attempted unauthorized action '${gate.label}' (${action}) requiring '${missing}'.`
    );
    return false;
  }
  return true;
}

/**
 * Explicit allowlist of store handlers that are intentionally ungated, with one-line reasons.
 * Enforced by tests/actionGate.test.ts so no mutating store handler can silently bypass RBAC.
 */
export const UNGATED_STORE_HANDLERS: Record<string, string> = {
  handleTabChange: 'UI tab navigation only; mutates no business data.',
  handleUpdateUserState: 'Updates per-user notification read/dismiss state for the active user only.',
  handleNotificationActionNavigate: 'UI navigation helper jumping from a notification card to its target screen and search filter.'
};

