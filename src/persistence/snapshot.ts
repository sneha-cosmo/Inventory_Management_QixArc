import type {
  Warehouse,
  Supplier,
  Category,
  Batch,
  InventoryItem,
  StockLevel,
  PurchaseOrder,
  Customer,
  Invoice,
  Payment,
  SalesOrder,
  InventoryAdjustment,
  StockTransfer,
  BranchSyncStatus,
  AuditLog,
  ProductionOrder,
  EwayBill,
  EwayBillSettings,
  Staff
} from '../types';
import type { NotificationSettings, UserNotificationState } from '../utils/notificationCenter';
import type { TaxSettings } from '../rules/tax';
import { normalizeCategoryName, validateItemClassification } from '../rules/itemCategories';
import { matchesApprovalHistory, validateApprovalWorkflow, type ApprovalWorkflowState } from '../rules/approvalWorkflow';
import { matchesSalesAllocation, validateSalesAllocation, type SalesAllocationData } from '../rules/stockAllocation/salesDrafts';
import { matchesPostingRecords, normalizePostingRecords, validatePostingRecords, type PostingRecords } from './postingRecords';

export const BACKUP_FORMAT = 'invpredict-backup' as const;
export const CURRENT_SCHEMA_VERSION = 1;
export const APP_VERSION = '1.0.0';
export const MAX_SNAPSHOT_BYTES = 25 * 1024 * 1024;

export const BACKUP_LOCAL_STORAGE_KEYS = [
  'inventory_production_history',
  'inventory_reorder_history',
  'inventory_billing_tables'
] as const;

export type BackupLocalStorageKey = (typeof BACKUP_LOCAL_STORAGE_KEYS)[number];

export interface PersistedStoreData extends Partial<PostingRecords> {
  inventory: InventoryItem[];
  orders: ProductionOrder[];
  warehouses: Warehouse[];
  categories: Category[];
  suppliers: Supplier[];
  customers: Customer[];
  invoices: Invoice[];
  payments: Payment[];
  purchaseOrders: PurchaseOrder[];
  salesOrders: SalesOrder[];
  adjustments: InventoryAdjustment[];
  batches: Batch[];
  staff: Staff[];
  auditLogs: AuditLog[];
  approvalWorkflow?: ApprovalWorkflowState;
  salesAllocation?: SalesAllocationData;
  ewayBills: EwayBill[];
  stockLevels: StockLevel[];
  transfers: StockTransfer[];
  syncStatuses: BranchSyncStatus[];
  adaptiveSettings: Record<string, number>;
  notificationSettings: NotificationSettings;
  taxSettings: TaxSettings;
  ewbSettings: EwayBillSettings;
  userNotificationStates: Record<string, UserNotificationState>;
}

export interface BackupSnapshot {
  format: typeof BACKUP_FORMAT;
  schemaVersion: number;
  appVersion: string;
  createdAt: string;
  revision: number;
  data: PersistedStoreData;
  localStorage: Record<string, string>;
}

export type SnapshotValidationResult =
  | {
      valid: true;
      snapshot: BackupSnapshot;
      warnings: string[];
    }
  | {
      valid: false;
      errors: string[];
    };

export type MergeCollectionName =
  | 'categories'
  | 'warehouses'
  | 'suppliers'
  | 'customers'
  | 'inventory'
  | 'stockLevels'
  | 'batches'
  | 'purchaseOrders'
  | 'salesOrders'
  | 'invoices'
  | 'payments'
  | 'adjustments'
  | 'transfers'
  | 'orders'
  | 'ewayBills'
  | 'syncStatuses'
  | 'auditLogs';

export const MERGE_COLLECTION_ORDER: readonly MergeCollectionName[] = [
  'categories',
  'warehouses',
  'suppliers',
  'customers',
  'inventory',
  'stockLevels',
  'batches',
  'purchaseOrders',
  'salesOrders',
  'invoices',
  'payments',
  'adjustments',
  'transfers',
  'orders',
  'ewayBills',
  'syncStatuses',
  'auditLogs'
] as const;

export const SKIPPED_BY_DESIGN_KEYS = [
  'staff',
  'notificationSettings',
  'taxSettings',
  'ewbSettings',
  'adaptiveSettings',
  'userNotificationStates'
] as const;

export interface MergeConflict {
  collection: MergeCollectionName;
  incomingId: string;
  existingId?: string;
  reason: string;
  label?: string;
}

export interface MergeNaturalKeyMatch {
  collection: 'categories' | 'warehouses' | 'suppliers' | 'customers' | 'inventory';
  incomingId: string;
  existingId: string;
  matchedBy: string;
  label: string;
}

export interface MergeCascadeSkip {
  collection: MergeCollectionName;
  incomingId: string;
  parentCollection: MergeCollectionName;
  parentId: string;
  reason: string;
}

export interface MergeCollectionPlan<T> {
  toAdd: T[];
  identicalCount: number;
  matchedByNaturalKeyCount: number;
  conflicts: MergeConflict[];
  skippedCascade: MergeCascadeSkip[];
  keptCurrentCount: number;
}

export interface LocalStorageKeyPlan {
  key: BackupLocalStorageKey;
  mergedValue: string | null;
  addedCount: number;
  keptCurrentCount: number;
}

export interface MergePlan {
  collections: {
    categories: MergeCollectionPlan<Category>;
    warehouses: MergeCollectionPlan<Warehouse>;
    suppliers: MergeCollectionPlan<Supplier>;
    customers: MergeCollectionPlan<Customer>;
    inventory: MergeCollectionPlan<InventoryItem>;
    stockLevels: MergeCollectionPlan<StockLevel>;
    batches: MergeCollectionPlan<Batch>;
    purchaseOrders: MergeCollectionPlan<PurchaseOrder>;
    salesOrders: MergeCollectionPlan<SalesOrder>;
    invoices: MergeCollectionPlan<Invoice>;
    payments: MergeCollectionPlan<Payment>;
    adjustments: MergeCollectionPlan<InventoryAdjustment>;
    transfers: MergeCollectionPlan<StockTransfer>;
    orders: MergeCollectionPlan<ProductionOrder>;
    ewayBills: MergeCollectionPlan<EwayBill>;
    syncStatuses: MergeCollectionPlan<BranchSyncStatus>;
    auditLogs: MergeCollectionPlan<AuditLog>;
  };
  idRemaps: {
    categories: Record<string, string>;
    warehouses: Record<string, string>;
    suppliers: Record<string, string>;
    customers: Record<string, string>;
    inventory: Record<string, string>;
  };
  naturalKeyMatches: MergeNaturalKeyMatch[];
  conflicts: MergeConflict[];
  cascadeSkips: MergeCascadeSkip[];
  skippedByDesign: readonly string[];
  stockLevelsKeptCurrentCount: number;
  localStorage: Record<BackupLocalStorageKey, LocalStorageKeyPlan>;
  warnings: string[];
  blockingErrors: string[];
  totalToAdd: number;
  totalIdentical: number;
  totalMatchedByNaturalKey: number;
  totalConflicts: number;
  totalCascadeSkipped: number;
  totalLocalStorageAdded: number;
}

const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);

const REQUIRED_ARRAY_COLLECTIONS = [
  'inventory',
  'orders',
  'warehouses',
  'categories',
  'suppliers',
  'customers',
  'invoices',
  'payments',
  'purchaseOrders',
  'salesOrders',
  'adjustments',
  'batches',
  'staff',
  'auditLogs',
  'ewayBills',
  'stockLevels',
  'transfers',
  'syncStatuses'
] as const;

const ID_KEYED_COLLECTIONS = [
  'inventory',
  'orders',
  'warehouses',
  'categories',
  'suppliers',
  'customers',
  'invoices',
  'payments',
  'purchaseOrders',
  'salesOrders',
  'adjustments',
  'batches',
  'staff',
  'auditLogs',
  'ewayBills',
  'transfers'
] as const;

const REQUIRED_SETTINGS_OBJECTS = [
  'adaptiveSettings',
  'notificationSettings',
  'taxSettings',
  'ewbSettings',
  'userNotificationStates'
] as const;

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function deepClone<T>(value: T): T {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(item => deepClone(item)) as unknown as T;
  }
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>)) {
    if (DANGEROUS_KEYS.has(key)) continue;
    out[key] = deepClone((value as Record<string, unknown>)[key]);
  }
  return out as T;
}

function normalizeText(value: string | undefined | null): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : '';
}

function canonicalizeForCompare(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(item => canonicalizeForCompare(item));
  }
  const obj = value as Record<string, unknown>;
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(obj).sort()) {
    const val = obj[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeForCompare(val);
    }
  }
  return sorted;
}

function deepEqual(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonicalizeForCompare(a)) === JSON.stringify(canonicalizeForCompare(b));
}

function measureUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== 'undefined') {
    return new TextEncoder().encode(text).byteLength;
  }
  return text.length * 2;
}

function findDangerousKeys(value: unknown, currentPath: string, hits: string[]): void {
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      findDangerousKeys(value[i], `${currentPath}[${i}]`, hits);
      if (hits.length >= 10) return;
    }
    return;
  }
  for (const key of Object.getOwnPropertyNames(value)) {
    if (DANGEROUS_KEYS.has(key)) {
      hits.push(`${currentPath}.${key}`);
      if (hits.length >= 10) return;
    } else {
      findDangerousKeys((value as Record<string, unknown>)[key], `${currentPath}.${key}`, hits);
      if (hits.length >= 10) return;
    }
  }
}

function findNonFiniteNumbers(value: unknown, currentPath: string, hits: string[]): void {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      hits.push(`${currentPath} is not a finite number`);
    }
    return;
  }
  if (value === null || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      findNonFiniteNumbers(value[i], `${currentPath}[${i}]`, hits);
      if (hits.length >= 10) return;
    }
    return;
  }
  for (const key of Object.keys(value as Record<string, unknown>)) {
    findNonFiniteNumbers((value as Record<string, unknown>)[key], `${currentPath}.${key}`, hits);
    if (hits.length >= 10) return;
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function buildDefaultStockLevels(inventory: InventoryItem[]): StockLevel[] {
  const initial: StockLevel[] = [];
  for (const item of inventory) {
    const q1 = Math.round(item.currentStock * 0.6);
    const q2 = item.currentStock - q1;
    initial.push({ itemId: item.id, warehouseId: 'wh-1', quantity: q1 });
    initial.push({ itemId: item.id, warehouseId: 'wh-2', quantity: q2 });
  }
  return initial;
}

export function buildSnapshot(params: {
  data: PersistedStoreData;
  createdAt: string;
  revision: number;
  appVersion?: string;
  localStorage?: Record<string, string>;
}): BackupSnapshot {
  const safeLocalStorage: Record<string, string> = {};
  if (params.localStorage) {
    for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
      const value = params.localStorage[key];
      if (typeof value === 'string') {
        safeLocalStorage[key] = value;
      }
    }
  }

  return {
    format: BACKUP_FORMAT,
    schemaVersion: CURRENT_SCHEMA_VERSION,
    appVersion: params.appVersion ?? APP_VERSION,
    createdAt: params.createdAt,
    revision: Number.isInteger(params.revision) && params.revision >= 0 ? params.revision : 0,
    data: deepClone({ ...params.data, ...normalizePostingRecords(params.data) }),
    localStorage: safeLocalStorage
  };
}

export function serializeSnapshot(snapshot: BackupSnapshot): string {
  return JSON.stringify(snapshot, null, 2);
}

export function estimateSnapshotBytes(snapshot: BackupSnapshot): number {
  return measureUtf8Bytes(JSON.stringify(snapshot));
}

export function migrateSnapshot(raw: unknown): unknown {
  if (!isPlainObject(raw)) return raw;
  if (raw.schemaVersion === CURRENT_SCHEMA_VERSION) {
    return raw;
  }
  return raw;
}

export function validateSnapshot(input: unknown): SnapshotValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!isPlainObject(input)) {
    return { valid: false, errors: ['Backup root must be a JSON object.'] };
  }

  const dangerousHits: string[] = [];
  findDangerousKeys(input, '$', dangerousHits);
  if (dangerousHits.length > 0) {
    return {
      valid: false,
      errors: [`Backup contains forbidden property key(s): ${dangerousHits.join(', ')}`]
    };
  }

  if (input.format !== BACKUP_FORMAT) {
    errors.push(`Invalid backup format. Expected "${BACKUP_FORMAT}".`);
  }

  if (
    typeof input.schemaVersion !== 'number' ||
    !Number.isInteger(input.schemaVersion) ||
    input.schemaVersion < 1
  ) {
    errors.push('Backup schemaVersion must be a positive integer.');
  } else if (input.schemaVersion > CURRENT_SCHEMA_VERSION) {
    errors.push(
      `Backup uses newer schemaVersion ${input.schemaVersion} (this app supports up to v${CURRENT_SCHEMA_VERSION}).`
    );
  }

  if (!isNonEmptyString(input.appVersion)) {
    errors.push('Backup appVersion must be a non-empty string.');
  }

  if (!isNonEmptyString(input.createdAt)) {
    errors.push('Backup createdAt must be a non-empty string.');
  }

  if (
    typeof input.revision !== 'number' ||
    !Number.isInteger(input.revision) ||
    input.revision < 0
  ) {
    errors.push('Backup revision must be a non-negative integer.');
  }

  if (!isPlainObject(input.data)) {
    errors.push('Backup data container must be a plain object.');
  } else {
    const dataObj = input.data;

    for (const col of REQUIRED_ARRAY_COLLECTIONS) {
      const value = dataObj[col];
      if (!Array.isArray(value)) {
        errors.push(`Backup data.${col} must be an array.`);
        continue;
      }
      for (let i = 0; i < value.length; i++) {
        if (!isPlainObject(value[i])) {
          errors.push(`Backup data.${col}[${i}] must be a plain object.`);
          break;
        }
      }
    }

    for (const settingKey of REQUIRED_SETTINGS_OBJECTS) {
      if (!isPlainObject(dataObj[settingKey])) {
        errors.push(`Backup data.${settingKey} must be a plain object.`);
      }
    }

    // Unique non-empty string IDs for ID-keyed collections
    for (const col of ID_KEYED_COLLECTIONS) {
      const arr = dataObj[col];
      if (!Array.isArray(arr)) continue;
      const seen = new Set<string>();
      for (let i = 0; i < arr.length; i++) {
        const rec = arr[i];
        if (!isPlainObject(rec)) continue;
        if (!isNonEmptyString(rec.id)) {
          errors.push(`Backup data.${col}[${i}] is missing a non-empty string id.`);
          break;
        }
        if (seen.has(rec.id)) {
          errors.push(`Backup data.${col} contains duplicate id "${rec.id}".`);
          break;
        }
        seen.add(rec.id);
      }
    }

    // The taxonomy fields are optional in older backups.
    if (Array.isArray(dataObj.categories)) {
      const entries = dataObj.categories.filter(isPlainObject);
      const byId = new Map(entries.map(row => [row.id, row]));
      const siblingNames = new Set<string>();
      for (const category of entries) {
        if (category.active !== undefined && typeof category.active !== 'boolean') {
          errors.push('Backup category status must be a boolean.');
        }
        if (category.description !== undefined && typeof category.description !== 'string') {
          errors.push('Backup category description must be a string.');
        }
        if (category.parentId === undefined) continue;
        const parent = byId.get(category.parentId);
        if (!isNonEmptyString(category.parentId) || !parent || parent.parentId !== undefined || category.id === category.parentId) {
          errors.push('Backup subcategory must reference a top-level category.');
        }
        if (!isNonEmptyString(category.name)) {
          errors.push('Backup subcategory must have a name.');
        } else {
          const key = JSON.stringify([category.parentId, normalizeCategoryName(category.name)]);
          if (siblingNames.has(key)) errors.push('Backup contains duplicate subcategory names under the same parent.');
          siblingNames.add(key);
        }
      }
      if (Array.isArray(dataObj.inventory)) {
        for (const item of dataObj.inventory.filter(isPlainObject)) {
          const root = byId.get(String(item.categoryId ?? ''));
          if (root?.parentId !== undefined) errors.push('Backup item category must be a top-level category.');
          if (item.subcategoryId === undefined) continue;
          const child = byId.get(item.subcategoryId);
          if (!isNonEmptyString(item.subcategoryId) || !root || !child ||
              child.parentId !== String(item.categoryId ?? '')) {
            errors.push('Backup item subcategory must belong to its category.');
          }
        }
      }
    }

    // StockLevels key uniqueness & numeric validation
    if (Array.isArray(dataObj.stockLevels)) {
      const seenPairs = new Set<string>();
      for (let i = 0; i < dataObj.stockLevels.length; i++) {
        const sl = dataObj.stockLevels[i];
        if (!isPlainObject(sl)) continue;
        if (!isNonEmptyString(sl.itemId) || !isNonEmptyString(sl.warehouseId)) {
          errors.push(`Backup data.stockLevels[${i}] must have non-empty itemId and warehouseId.`);
          break;
        }
        const pairKey = `${sl.itemId}::${sl.warehouseId}`;
        if (seenPairs.has(pairKey)) {
          errors.push(`Backup data.stockLevels contains duplicate pair (${sl.itemId}, ${sl.warehouseId}).`);
          break;
        }
        seenPairs.add(pairKey);
        if (!isFiniteNumber(sl.quantity)) {
          errors.push(`Backup data.stockLevels[${i}].quantity must be a finite number.`);
          break;
        }
      }
    }

    // SyncStatuses uniqueness
    if (Array.isArray(dataObj.syncStatuses)) {
      const seenWh = new Set<string>();
      for (let i = 0; i < dataObj.syncStatuses.length; i++) {
        const ss = dataObj.syncStatuses[i];
        if (!isPlainObject(ss)) continue;
        if (!isNonEmptyString(ss.warehouseId)) {
          errors.push(`Backup data.syncStatuses[${i}] must have a non-empty warehouseId.`);
          break;
        }
        if (seenWh.has(ss.warehouseId)) {
          errors.push(`Backup data.syncStatuses contains duplicate warehouseId "${ss.warehouseId}".`);
          break;
        }
        seenWh.add(ss.warehouseId);
      }
    }

    // Explicit finite-number checks for core domain quantities and money fields
    if (Array.isArray(dataObj.inventory)) {
      for (let i = 0; i < dataObj.inventory.length; i++) {
        const it = dataObj.inventory[i];
        if (!isPlainObject(it)) continue;
        if (
          !isFiniteNumber(it.currentStock) ||
          !isFiniteNumber(it.minStock) ||
          !isFiniteNumber(it.dailyConsumption) ||
          !isFiniteNumber(it.leadTime) ||
          !isFiniteNumber(it.safetyStock)
        ) {
          errors.push(`Backup data.inventory[${i}] has invalid numeric stock/reorder fields.`);
          break;
        }
      }
    }

    if (Array.isArray(dataObj.batches)) {
      for (let i = 0; i < dataObj.batches.length; i++) {
        const b = dataObj.batches[i];
        if (isPlainObject(b) && !isFiniteNumber(b.quantity)) {
          errors.push(`Backup data.batches[${i}].quantity must be a finite number.`);
          break;
        }
      }
    }

    if (Array.isArray(dataObj.invoices)) {
      for (let i = 0; i < dataObj.invoices.length; i++) {
        const inv = dataObj.invoices[i];
        if (
          isPlainObject(inv) &&
          (!isFiniteNumber(inv.totalAmount) || !isFiniteNumber(inv.paidAmount))
        ) {
          errors.push(`Backup data.invoices[${i}] has non-finite totalAmount or paidAmount.`);
          break;
        }
      }
    }

    if (Array.isArray(dataObj.payments)) {
      for (let i = 0; i < dataObj.payments.length; i++) {
        const p = dataObj.payments[i];
        if (isPlainObject(p) && !isFiniteNumber(p.amount)) {
          errors.push(`Backup data.payments[${i}].amount must be a finite number.`);
          break;
        }
      }
    }

    if (Array.isArray(dataObj.purchaseOrders)) {
      for (let i = 0; i < dataObj.purchaseOrders.length; i++) {
        const po = dataObj.purchaseOrders[i];
        if (isPlainObject(po) && !isFiniteNumber(po.totalAmount)) {
          errors.push(`Backup data.purchaseOrders[${i}].totalAmount must be a finite number.`);
          break;
        }
      }
    }

    if (Array.isArray(dataObj.salesOrders)) {
      for (let i = 0; i < dataObj.salesOrders.length; i++) {
        const so = dataObj.salesOrders[i];
        if (isPlainObject(so) && !isFiniteNumber(so.totalAmount)) {
          errors.push(`Backup data.salesOrders[${i}].totalAmount must be a finite number.`);
          break;
        }
      }
    }

    if (Array.isArray(dataObj.adjustments)) {
      for (let i = 0; i < dataObj.adjustments.length; i++) {
        const adj = dataObj.adjustments[i];
        if (isPlainObject(adj) && !isFiniteNumber(adj.quantity)) {
          errors.push(`Backup data.adjustments[${i}].quantity must be a finite number.`);
          break;
        }
      }
    }

    if (Array.isArray(dataObj.transfers)) {
      for (let i = 0; i < dataObj.transfers.length; i++) {
        const trf = dataObj.transfers[i];
        if (isPlainObject(trf) && !isFiniteNumber(trf.quantity)) {
          errors.push(`Backup data.transfers[${i}].quantity must be a finite number.`);
          break;
        }
      }
    }

    const allocationError = validateSalesAllocation(dataObj.salesAllocation);
    if (allocationError) errors.push(allocationError);
    else if (isPlainObject(dataObj.salesAllocation) && Array.isArray(dataObj.salesOrders)) {
      const sales = dataObj.salesOrders;
      const drafts = (dataObj.salesAllocation as unknown as SalesAllocationData).drafts;
      if (drafts.some(draft => draft.postedOrderId && !sales.some(row => isPlainObject(row) && row.id === draft.postedOrderId))) {
        errors.push('Backup stock allocation history refers to a missing posted sale.');
      }
    }
    const approvalError = validateApprovalWorkflow(dataObj.approvalWorkflow);
    if (approvalError) errors.push(approvalError);
    else {
      const postingError = validatePostingRecords(dataObj, dataObj.approvalWorkflow as ApprovalWorkflowState | undefined);
      if (postingError) errors.push(postingError);
    }

    const nonFiniteHits: string[] = [];
    findNonFiniteNumbers(dataObj, 'data', nonFiniteHits);
    if (nonFiniteHits.length > 0) {
      errors.push(...nonFiniteHits);
    }
  }

  if (input.localStorage !== undefined) {
    if (!isPlainObject(input.localStorage)) {
      errors.push('Backup localStorage field must be a plain object of string values.');
    } else {
      for (const [k, v] of Object.entries(input.localStorage)) {
        if (typeof v !== 'string') {
          errors.push(`Backup localStorage["${k}"] must be a string.`);
          break;
        }
      }
    }
  }

  if (errors.length > 0) {
    return { valid: false, errors };
  }

  const normalizedLocalStorage: Record<string, string> = {};
  if (isPlainObject(input.localStorage)) {
    for (const [k, v] of Object.entries(input.localStorage)) {
      if (typeof v === 'string') {
        normalizedLocalStorage[k] = v;
      }
    }
  }

  const snapshot: BackupSnapshot = {
    format: BACKUP_FORMAT,
    schemaVersion: input.schemaVersion as number,
    appVersion: input.appVersion as string,
    createdAt: input.createdAt as string,
    revision: input.revision as number,
    data: deepClone({ ...(input.data as PersistedStoreData), ...normalizePostingRecords(input.data as Partial<PostingRecords>) }),
    localStorage: normalizedLocalStorage
  };

  return { valid: true, snapshot, warnings };
}

export function parseSnapshot(rawText: string): SnapshotValidationResult {
  if (typeof rawText !== 'string') {
    return { valid: false, errors: ['Backup file is empty.'] };
  }

  const byteSize = measureUtf8Bytes(rawText);
  if (byteSize > MAX_SNAPSHOT_BYTES) {
    return {
      valid: false,
      errors: [
        `Backup file exceeds the 25 MB size limit (${(byteSize / (1024 * 1024)).toFixed(1)} MB).`
      ]
    };
  }

  if (rawText.trim().length === 0) {
    return { valid: false, errors: ['Backup file is empty.'] };
  }

  const dangerousInJson: string[] = [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText, (key, value: unknown) => {
      if (DANGEROUS_KEYS.has(key)) {
        dangerousInJson.push(key);
      }
      return value;
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Invalid JSON syntax';
    return { valid: false, errors: [`Could not parse backup JSON: ${message}`] };
  }

  if (dangerousInJson.length > 0) {
    return {
      valid: false,
      errors: [
        `Backup JSON contains forbidden key(s): ${Array.from(new Set(dangerousInJson)).join(', ')}`
      ]
    };
  }

  const migrated = migrateSnapshot(parsed);
  return validateSnapshot(migrated);
}

function emptyPlan<T>(): MergeCollectionPlan<T> {
  return {
    toAdd: [],
    identicalCount: 0,
    matchedByNaturalKeyCount: 0,
    conflicts: [],
    skippedCascade: [],
    keptCurrentCount: 0
  };
}

function compareTimestampDesc(a: string, b: string): number {
  const normA = (a || '').trim().replace(' ', 'T');
  const normB = (b || '').trim().replace(' ', 'T');
  if (normA === normB) return 0;
  return normB > normA ? 1 : -1;
}

function remapId(map: Record<string, string>, id: string): string {
  return Object.prototype.hasOwnProperty.call(map, id) ? map[id] : id;
}

function remapOptionalId(map: Record<string, string>, id: string | undefined): string | undefined {
  if (!id) return id;
  return remapId(map, id);
}

function findPartyNaturalMatch<T extends { id: string; name: string; gstin?: string }>(
  incoming: T,
  currentList: T[],
  byGstin: Map<string, T>,
  byName: Map<string, T>
): { match: T; matchedBy: string } | null {
  const incGstin = normalizeText(incoming.gstin);
  if (incGstin) {
    const gstinMatch = byGstin.get(incGstin);
    if (gstinMatch) {
      return { match: gstinMatch, matchedBy: `GSTIN (${incoming.gstin?.trim()})` };
    }
    // If incoming has a GSTIN, only fall back to name if existing record has NO GSTIN
    const nameMatch = byName.get(normalizeText(incoming.name));
    if (nameMatch && !normalizeText(nameMatch.gstin)) {
      return { match: nameMatch, matchedBy: `name (${incoming.name.trim()})` };
    }
    return null;
  }

  const incName = normalizeText(incoming.name);
  if (incName) {
    const nameMatch = byName.get(incName);
    if (nameMatch) {
      return { match: nameMatch, matchedBy: `name (${incoming.name.trim()})` };
    }
    const fallback = currentList.find(c => normalizeText(c.name) === incName);
    if (fallback) {
      return { match: fallback, matchedBy: `name (${incoming.name.trim()})` };
    }
  }
  return null;
}

function planLocalStorageMerge(
  currentLs: Record<string, string>,
  incomingLs: Record<string, string>,
  itemIdMap: Record<string, string>,
  customerIdMap: Record<string, string>,
  warnings: string[]
): Record<BackupLocalStorageKey, LocalStorageKeyPlan> {
  const result = {} as Record<BackupLocalStorageKey, LocalStorageKeyPlan>;

  for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
    const currentRaw = currentLs[key];
    const incomingRaw = incomingLs[key];

    if (!incomingRaw) {
      result[key] = { key, mergedValue: null, addedCount: 0, keptCurrentCount: 0 };
      continue;
    }

    let incomingParsed: unknown;
    try {
      incomingParsed = JSON.parse(incomingRaw);
    } catch {
      warnings.push(`Skipped backup localStorage key "${key}" because its JSON could not be parsed.`);
      result[key] = { key, mergedValue: null, addedCount: 0, keptCurrentCount: 0 };
      continue;
    }

    if (!Array.isArray(incomingParsed)) {
      warnings.push(`Skipped backup localStorage key "${key}" because its value is not an array.`);
      result[key] = { key, mergedValue: null, addedCount: 0, keptCurrentCount: 0 };
      continue;
    }

    let currentArr: Array<Record<string, unknown>> = [];
    if (currentRaw) {
      try {
        const parsedCurrent: unknown = JSON.parse(currentRaw);
        if (Array.isArray(parsedCurrent)) {
          currentArr = parsedCurrent.filter(isPlainObject).map(rec => deepClone(rec));
        }
      } catch {
        currentArr = [];
      }
    }

    const existingIds = new Set<string>();
    for (const rec of currentArr) {
      if (isNonEmptyString(rec.id)) {
        existingIds.add(rec.id);
      }
    }

    const toAdd: Array<Record<string, unknown>> = [];
    let keptCurrentCount = 0;

    for (const rawEntry of incomingParsed) {
      if (!isPlainObject(rawEntry) || !isNonEmptyString(rawEntry.id)) continue;
      if (existingIds.has(rawEntry.id)) {
        keptCurrentCount += 1;
        continue;
      }

      const cloned = deepClone(rawEntry);
      if (isNonEmptyString(cloned.itemId)) {
        cloned.itemId = remapId(itemIdMap, cloned.itemId);
      }
      if (isNonEmptyString(cloned.customerId)) {
        cloned.customerId = remapId(customerIdMap, cloned.customerId);
      }
      if (Array.isArray(cloned.items)) {
        cloned.items = cloned.items.map(line => {
          if (isPlainObject(line) && isNonEmptyString(line.itemId)) {
            return { ...line, itemId: remapId(itemIdMap, line.itemId) };
          }
          return line;
        });
      }

      existingIds.add(rawEntry.id);
      toAdd.push(cloned);
    }

    if (toAdd.length === 0) {
      result[key] = { key, mergedValue: null, addedCount: 0, keptCurrentCount };
    } else {
      const merged = [...currentArr, ...toAdd];
      result[key] = {
        key,
        mergedValue: JSON.stringify(merged),
        addedCount: toAdd.length,
        keptCurrentCount
      };
    }
  }

  return result;
}

export function planMerge(current: BackupSnapshot, incoming: BackupSnapshot): MergePlan {
  const cur = current.data;
  const inc = incoming.data;

  const collections: MergePlan['collections'] = {
    categories: emptyPlan<Category>(),
    warehouses: emptyPlan<Warehouse>(),
    suppliers: emptyPlan<Supplier>(),
    customers: emptyPlan<Customer>(),
    inventory: emptyPlan<InventoryItem>(),
    stockLevels: emptyPlan<StockLevel>(),
    batches: emptyPlan<Batch>(),
    purchaseOrders: emptyPlan<PurchaseOrder>(),
    salesOrders: emptyPlan<SalesOrder>(),
    invoices: emptyPlan<Invoice>(),
    payments: emptyPlan<Payment>(),
    adjustments: emptyPlan<InventoryAdjustment>(),
    transfers: emptyPlan<StockTransfer>(),
    orders: emptyPlan<ProductionOrder>(),
    ewayBills: emptyPlan<EwayBill>(),
    syncStatuses: emptyPlan<BranchSyncStatus>(),
    auditLogs: emptyPlan<AuditLog>()
  };

  const idRemaps: MergePlan['idRemaps'] = {
    categories: {},
    warehouses: {},
    suppliers: {},
    customers: {},
    inventory: {}
  };

  const naturalKeyMatches: MergeNaturalKeyMatch[] = [];
  const conflicts: MergeConflict[] = [];
  const cascadeSkips: MergeCascadeSkip[] = [];
  const warnings: string[] = [];
  const blockingErrors: string[] = [];
  if (!matchesSalesAllocation(cur.salesAllocation, inc.salesAllocation)) {
    blockingErrors.push('Backup sales draft or allocation history differs. A merge would separate it from its stock or sales records.');
  }
  if (!matchesPostingRecords(cur, inc)) {
    blockingErrors.push('Backup posting records differ. Adding records could split a financial or stock posting from its history.');
  }
  if (!matchesApprovalHistory(cur.approvalWorkflow, inc.approvalWorkflow)) {
    blockingErrors.push('Backup approval histories differ. Adding records could separate a posting from its approval receipt.');
  }

  const conflictedCategoryIds = new Set<string>();
  const conflictedWarehouseIds = new Set<string>();
  const conflictedSupplierIds = new Set<string>();
  const conflictedCustomerIds = new Set<string>();
  const conflictedItemIds = new Set<string>();
  const conflictedPurchaseOrderIds = new Set<string>();
  const conflictedSalesOrderIds = new Set<string>();
  const conflictedInvoiceIds = new Set<string>();
  const conflictedTransferIds = new Set<string>();

  const pushConflict = <T>(plan: MergeCollectionPlan<T>, conflict: MergeConflict) => {
    plan.conflicts.push(conflict);
    conflicts.push(conflict);
  };

  const pushCascade = <T>(plan: MergeCollectionPlan<T>, skip: MergeCascadeSkip) => {
    plan.skippedCascade.push(skip);
    cascadeSkips.push(skip);
  };

  // 1a. Categories (natural key: resolved parent and name). Merge roots before children.
  {
    const categoryKey = (category: Category) => JSON.stringify([category.parentId ?? '', normalizeText(category.name)]);
    const curById = new Map(cur.categories.map(c => [c.id, c]));
    const curByName = new Map(cur.categories.map(c => [categoryKey(c), c]));
    const roots = inc.categories.filter(category => !category.parentId);
    const children = inc.categories.filter(category => category.parentId);
    for (const rawCat of [...roots, ...children]) {
      const cat = deepClone(rawCat);
      if (cat.parentId) {
        const previousParentId = cat.parentId;
        cat.parentId = remapId(idRemaps.categories, previousParentId);
        const parent = curById.get(cat.parentId);
        if (conflictedCategoryIds.has(previousParentId) || !parent || parent.parentId || cat.id === cat.parentId) {
          conflictedCategoryIds.add(cat.id);
          pushConflict(collections.categories, {
            collection: 'categories',
            incomingId: cat.id,
            existingId: cat.parentId,
            label: cat.name,
            reason: 'The incoming subcategory does not have an available top-level parent.'
          });
          continue;
        }
      }
      const natMatch = curByName.get(categoryKey(cat));
      if (natMatch) {
        if (cat.id === natMatch.id && deepEqual(cat, natMatch)) {
          collections.categories.identicalCount += 1;
        } else {
          collections.categories.matchedByNaturalKeyCount += 1;
          idRemaps.categories[cat.id] = natMatch.id;
          naturalKeyMatches.push({
            collection: 'categories',
            incomingId: cat.id,
            existingId: natMatch.id,
            matchedBy: `name (${cat.name.trim()})`,
            label: cat.name
          });
        }
        continue;
      }

      const existingSameId = curById.get(cat.id);
      if (existingSameId) {
        conflictedCategoryIds.add(cat.id);
        pushConflict(collections.categories, {
          collection: 'categories',
          incomingId: cat.id,
          existingId: existingSameId.id,
          label: cat.name,
          reason: `Category ID "${cat.id}" already exists as "${existingSameId.name}" (backup has "${cat.name}").`
        });
        continue;
      }

      collections.categories.toAdd.push(cat);
      curByName.set(categoryKey(cat), cat);
      curById.set(cat.id, cat);
    }
  }

  // 1b. Warehouses (natural key: name)
  {
    const curById = new Map(cur.warehouses.map(w => [w.id, w]));
    const curByName = new Map(cur.warehouses.map(w => [normalizeText(w.name), w]));
    for (const rawWh of inc.warehouses) {
      const wh = deepClone(rawWh);
      const natMatch = curByName.get(normalizeText(wh.name));
      if (natMatch) {
        if (wh.id === natMatch.id && deepEqual(wh, natMatch)) {
          collections.warehouses.identicalCount += 1;
        } else {
          collections.warehouses.matchedByNaturalKeyCount += 1;
          idRemaps.warehouses[wh.id] = natMatch.id;
          naturalKeyMatches.push({
            collection: 'warehouses',
            incomingId: wh.id,
            existingId: natMatch.id,
            matchedBy: `name (${wh.name.trim()})`,
            label: wh.name
          });
        }
        continue;
      }

      const existingSameId = curById.get(wh.id);
      if (existingSameId) {
        conflictedWarehouseIds.add(wh.id);
        pushConflict(collections.warehouses, {
          collection: 'warehouses',
          incomingId: wh.id,
          existingId: existingSameId.id,
          label: wh.name,
          reason: `Warehouse ID "${wh.id}" already exists as "${existingSameId.name}" (backup has "${wh.name}").`
        });
        continue;
      }

      collections.warehouses.toAdd.push(wh);
      curByName.set(normalizeText(wh.name), wh);
      curById.set(wh.id, wh);
    }
  }

  // 1c. Suppliers (natural key: GSTIN else name)
  {
    const curById = new Map(cur.suppliers.map(s => [s.id, s]));
    const curByGstin = new Map<string, Supplier>();
    const curByName = new Map<string, Supplier>();
    for (const s of cur.suppliers) {
      const g = normalizeText(s.gstin);
      if (g) curByGstin.set(g, s);
      const n = normalizeText(s.name);
      if (n && !curByName.has(n)) curByName.set(n, s);
    }

    for (const rawSup of inc.suppliers) {
      const sup = deepClone(rawSup);
      const found = findPartyNaturalMatch(sup, cur.suppliers, curByGstin, curByName);
      if (found) {
        if (sup.id === found.match.id && deepEqual(sup, found.match)) {
          collections.suppliers.identicalCount += 1;
        } else {
          collections.suppliers.matchedByNaturalKeyCount += 1;
          idRemaps.suppliers[sup.id] = found.match.id;
          naturalKeyMatches.push({
            collection: 'suppliers',
            incomingId: sup.id,
            existingId: found.match.id,
            matchedBy: found.matchedBy,
            label: sup.name
          });
        }
        continue;
      }

      const existingSameId = curById.get(sup.id);
      if (existingSameId) {
        conflictedSupplierIds.add(sup.id);
        pushConflict(collections.suppliers, {
          collection: 'suppliers',
          incomingId: sup.id,
          existingId: existingSameId.id,
          label: sup.name,
          reason: `Supplier ID "${sup.id}" already exists as "${existingSameId.name}" (backup has "${sup.name}").`
        });
        continue;
      }

      collections.suppliers.toAdd.push(sup);
      const g = normalizeText(sup.gstin);
      if (g) curByGstin.set(g, sup);
      const n = normalizeText(sup.name);
      if (n && !curByName.has(n)) curByName.set(n, sup);
      curById.set(sup.id, sup);
    }
  }

  // 1d. Customers (natural key: GSTIN else name)
  {
    const curById = new Map(cur.customers.map(c => [c.id, c]));
    const curByGstin = new Map<string, Customer>();
    const curByName = new Map<string, Customer>();
    for (const c of cur.customers) {
      const g = normalizeText(c.gstin);
      if (g) curByGstin.set(g, c);
      const n = normalizeText(c.name);
      if (n && !curByName.has(n)) curByName.set(n, c);
    }

    for (const rawCust of inc.customers) {
      const cust = deepClone(rawCust);
      const found = findPartyNaturalMatch(cust, cur.customers, curByGstin, curByName);
      if (found) {
        if (cust.id === found.match.id && deepEqual(cust, found.match)) {
          collections.customers.identicalCount += 1;
        } else {
          collections.customers.matchedByNaturalKeyCount += 1;
          idRemaps.customers[cust.id] = found.match.id;
          naturalKeyMatches.push({
            collection: 'customers',
            incomingId: cust.id,
            existingId: found.match.id,
            matchedBy: found.matchedBy,
            label: cust.name
          });
        }
        continue;
      }

      const existingSameId = curById.get(cust.id);
      if (existingSameId) {
        conflictedCustomerIds.add(cust.id);
        pushConflict(collections.customers, {
          collection: 'customers',
          incomingId: cust.id,
          existingId: existingSameId.id,
          label: cust.name,
          reason: `Customer ID "${cust.id}" already exists as "${existingSameId.name}" (backup has "${cust.name}").`
        });
        continue;
      }

      collections.customers.toAdd.push(cust);
      const g = normalizeText(cust.gstin);
      if (g) curByGstin.set(g, cust);
      const n = normalizeText(cust.name);
      if (n && !curByName.has(n)) curByName.set(n, cust);
      curById.set(cust.id, cust);
    }
  }

  // 1e. Inventory Items (natural key: SKU)
  {
    const curById = new Map(cur.inventory.map(i => [i.id, i]));
    const curBySku = new Map(cur.inventory.map(i => [normalizeText(i.sku), i]));
    const mergedCategories = [...cur.categories, ...collections.categories.toAdd];
    for (const rawItem of inc.inventory) {
      const item = deepClone(rawItem);
      const conflictingCategoryId = [item.categoryId, item.subcategoryId].find(
        id => id && conflictedCategoryIds.has(id)
      );
      if (conflictingCategoryId) {
        conflictedItemIds.add(item.id);
        pushCascade(collections.inventory, {
          collection: 'inventory',
          incomingId: item.id,
          parentCollection: 'categories',
          parentId: conflictingCategoryId,
          reason: `Skipped item "${item.name}" because its classification "${conflictingCategoryId}" conflicted.`
        });
        continue;
      }

      item.categoryId = remapId(idRemaps.categories, item.categoryId);
      if (item.subcategoryId) {
        item.subcategoryId = remapId(idRemaps.categories, item.subcategoryId);
        if (validateItemClassification(item, mergedCategories, item)) {
          conflictedItemIds.add(item.id);
          pushCascade(collections.inventory, {
            collection: 'inventory',
            incomingId: item.id,
            parentCollection: 'categories',
            parentId: item.subcategoryId,
            reason: 'The item subcategory does not belong to its category after backup remapping.'
          });
          continue;
        }
      }

      const natMatch = curBySku.get(normalizeText(item.sku));
      if (natMatch) {
        if (item.id === natMatch.id && deepEqual(item, natMatch)) {
          collections.inventory.identicalCount += 1;
        } else {
          collections.inventory.matchedByNaturalKeyCount += 1;
          idRemaps.inventory[item.id] = natMatch.id;
          naturalKeyMatches.push({
            collection: 'inventory',
            incomingId: item.id,
            existingId: natMatch.id,
            matchedBy: `SKU (${item.sku.trim()})`,
            label: item.name
          });
        }
        continue;
      }

      const existingSameId = curById.get(item.id);
      if (existingSameId) {
        conflictedItemIds.add(item.id);
        pushConflict(collections.inventory, {
          collection: 'inventory',
          incomingId: item.id,
          existingId: existingSameId.id,
          label: `${item.name} (${item.sku})`,
          reason: `Item ID "${item.id}" already exists with SKU "${existingSameId.sku}" (backup has SKU "${item.sku}").`
        });
        continue;
      }

      collections.inventory.toAdd.push(item);
      curBySku.set(normalizeText(item.sku), item);
      curById.set(item.id, item);
    }
  }

  // 2a. Stock Levels (Rule 4: keep current quantity for existing (item, warehouse), add missing pairs)
  {
    const existingPairs = new Set(cur.stockLevels.map(sl => `${sl.itemId}::${sl.warehouseId}`));
    const addedPairs = new Set<string>();
    for (const rawSl of inc.stockLevels) {
      if (conflictedItemIds.has(rawSl.itemId)) {
        pushCascade(collections.stockLevels, {
          collection: 'stockLevels',
          incomingId: `${rawSl.itemId}@${rawSl.warehouseId}`,
          parentCollection: 'inventory',
          parentId: rawSl.itemId,
          reason: `Skipped stock level because item "${rawSl.itemId}" conflicted.`
        });
        continue;
      }
      if (conflictedWarehouseIds.has(rawSl.warehouseId)) {
        pushCascade(collections.stockLevels, {
          collection: 'stockLevels',
          incomingId: `${rawSl.itemId}@${rawSl.warehouseId}`,
          parentCollection: 'warehouses',
          parentId: rawSl.warehouseId,
          reason: `Skipped stock level because warehouse "${rawSl.warehouseId}" conflicted.`
        });
        continue;
      }

      const sl: StockLevel = {
        itemId: remapId(idRemaps.inventory, rawSl.itemId),
        warehouseId: remapId(idRemaps.warehouses, rawSl.warehouseId),
        quantity: rawSl.quantity
      };
      const pairKey = `${sl.itemId}::${sl.warehouseId}`;
      if (existingPairs.has(pairKey)) {
        collections.stockLevels.keptCurrentCount += 1;
        continue;
      }
      if (addedPairs.has(pairKey)) {
        collections.stockLevels.keptCurrentCount += 1;
        continue;
      }

      addedPairs.add(pairKey);
      collections.stockLevels.toAdd.push(sl);
    }
  }

  // 2b. Purchase Orders (doc number: id)
  {
    const curById = new Map(cur.purchaseOrders.map(po => [po.id, po]));
    const curByDocNo = new Map(cur.purchaseOrders.map(po => [normalizeText(po.id), po]));
    for (const rawPo of inc.purchaseOrders) {
      if (conflictedSupplierIds.has(rawPo.supplierId)) {
        conflictedPurchaseOrderIds.add(rawPo.id);
        pushCascade(collections.purchaseOrders, {
          collection: 'purchaseOrders',
          incomingId: rawPo.id,
          parentCollection: 'suppliers',
          parentId: rawPo.supplierId,
          reason: `Skipped PO "${rawPo.id}" because supplier "${rawPo.supplierId}" conflicted.`
        });
        continue;
      }
      if (rawPo.destinationWarehouseId && conflictedWarehouseIds.has(rawPo.destinationWarehouseId)) {
        conflictedPurchaseOrderIds.add(rawPo.id);
        pushCascade(collections.purchaseOrders, {
          collection: 'purchaseOrders',
          incomingId: rawPo.id,
          parentCollection: 'warehouses',
          parentId: rawPo.destinationWarehouseId,
          reason: `Skipped PO "${rawPo.id}" because destination warehouse "${rawPo.destinationWarehouseId}" conflicted.`
        });
        continue;
      }
      const badLine = rawPo.items.find(line => conflictedItemIds.has(line.itemId));
      if (badLine) {
        conflictedPurchaseOrderIds.add(rawPo.id);
        pushCascade(collections.purchaseOrders, {
          collection: 'purchaseOrders',
          incomingId: rawPo.id,
          parentCollection: 'inventory',
          parentId: badLine.itemId,
          reason: `Skipped PO "${rawPo.id}" because item "${badLine.itemId}" conflicted.`
        });
        continue;
      }

      const po: PurchaseOrder = {
        ...deepClone(rawPo),
        supplierId: remapId(idRemaps.suppliers, rawPo.supplierId),
        destinationWarehouseId: remapOptionalId(idRemaps.warehouses, rawPo.destinationWarehouseId),
        items: rawPo.items.map(line => ({
          ...deepClone(line),
          itemId: remapId(idRemaps.inventory, line.itemId)
        }))
      };

      const existing = curById.get(po.id) || curByDocNo.get(normalizeText(po.id));
      if (existing) {
        if (deepEqual(po, existing)) {
          collections.purchaseOrders.identicalCount += 1;
        } else {
          conflictedPurchaseOrderIds.add(rawPo.id);
          pushConflict(collections.purchaseOrders, {
            collection: 'purchaseOrders',
            incomingId: po.id,
            existingId: existing.id,
            label: po.id,
            reason: `Purchase Order "${po.id}" collides with existing PO "${existing.id}" with different contents.`
          });
        }
        continue;
      }

      collections.purchaseOrders.toAdd.push(po);
      curById.set(po.id, po);
      curByDocNo.set(normalizeText(po.id), po);
    }
  }

  // 2c. Sales Orders (doc number: id)
  {
    const curById = new Map(cur.salesOrders.map(so => [so.id, so]));
    const curByDocNo = new Map(cur.salesOrders.map(so => [normalizeText(so.id), so]));
    for (const rawSo of inc.salesOrders) {
      if (conflictedCustomerIds.has(rawSo.customerId)) {
        conflictedSalesOrderIds.add(rawSo.id);
        pushCascade(collections.salesOrders, {
          collection: 'salesOrders',
          incomingId: rawSo.id,
          parentCollection: 'customers',
          parentId: rawSo.customerId,
          reason: `Skipped Sales Order "${rawSo.id}" because customer "${rawSo.customerId}" conflicted.`
        });
        continue;
      }
      const badLine = rawSo.items.find(line => conflictedItemIds.has(line.itemId));
      if (badLine) {
        conflictedSalesOrderIds.add(rawSo.id);
        pushCascade(collections.salesOrders, {
          collection: 'salesOrders',
          incomingId: rawSo.id,
          parentCollection: 'inventory',
          parentId: badLine.itemId,
          reason: `Skipped Sales Order "${rawSo.id}" because item "${badLine.itemId}" conflicted.`
        });
        continue;
      }

      const so: SalesOrder = {
        ...deepClone(rawSo),
        customerId: remapId(idRemaps.customers, rawSo.customerId),
        items: rawSo.items.map(line => ({
          ...deepClone(line),
          itemId: remapId(idRemaps.inventory, line.itemId)
        }))
      };

      const existing = curById.get(so.id) || curByDocNo.get(normalizeText(so.id));
      if (existing) {
        if (deepEqual(so, existing)) {
          collections.salesOrders.identicalCount += 1;
        } else {
          conflictedSalesOrderIds.add(rawSo.id);
          pushConflict(collections.salesOrders, {
            collection: 'salesOrders',
            incomingId: so.id,
            existingId: existing.id,
            label: so.id,
            reason: `Sales Order "${so.id}" collides with existing SO "${existing.id}" with different contents.`
          });
        }
        continue;
      }

      collections.salesOrders.toAdd.push(so);
      curById.set(so.id, so);
      curByDocNo.set(normalizeText(so.id), so);
    }
  }

  // 2d. Invoices (doc number: id; parent: SalesOrder or PurchaseOrder; lines[].itemId)
  {
    const curById = new Map(cur.invoices.map(inv => [inv.id, inv]));
    const curByDocNo = new Map(cur.invoices.map(inv => [normalizeText(inv.id), inv]));
    for (const rawInv of inc.invoices) {
      if (rawInv.orderType === 'sales' && conflictedSalesOrderIds.has(rawInv.orderId)) {
        conflictedInvoiceIds.add(rawInv.id);
        pushCascade(collections.invoices, {
          collection: 'invoices',
          incomingId: rawInv.id,
          parentCollection: 'salesOrders',
          parentId: rawInv.orderId,
          reason: `Skipped Invoice "${rawInv.id}" because sales order "${rawInv.orderId}" conflicted.`
        });
        continue;
      }
      if (rawInv.orderType === 'purchase' && conflictedPurchaseOrderIds.has(rawInv.orderId)) {
        conflictedInvoiceIds.add(rawInv.id);
        pushCascade(collections.invoices, {
          collection: 'invoices',
          incomingId: rawInv.id,
          parentCollection: 'purchaseOrders',
          parentId: rawInv.orderId,
          reason: `Skipped Invoice "${rawInv.id}" because purchase order "${rawInv.orderId}" conflicted.`
        });
        continue;
      }
      const badLine = rawInv.lines?.find(line => conflictedItemIds.has(line.itemId));
      if (badLine) {
        conflictedInvoiceIds.add(rawInv.id);
        pushCascade(collections.invoices, {
          collection: 'invoices',
          incomingId: rawInv.id,
          parentCollection: 'inventory',
          parentId: badLine.itemId,
          reason: `Skipped Invoice "${rawInv.id}" because line item "${badLine.itemId}" conflicted.`
        });
        continue;
      }

      const inv: Invoice = {
        ...deepClone(rawInv),
        lines: rawInv.lines
          ? rawInv.lines.map(line => ({
              ...deepClone(line),
              itemId: remapId(idRemaps.inventory, line.itemId)
            }))
          : undefined
      };

      const existing = curById.get(inv.id) || curByDocNo.get(normalizeText(inv.id));
      if (existing) {
        if (deepEqual(inv, existing)) {
          collections.invoices.identicalCount += 1;
        } else {
          conflictedInvoiceIds.add(rawInv.id);
          pushConflict(collections.invoices, {
            collection: 'invoices',
            incomingId: inv.id,
            existingId: existing.id,
            label: inv.id,
            reason: `Invoice "${inv.id}" collides with existing invoice "${existing.id}" with different contents (invoices are never renumbered).`
          });
        }
        continue;
      }

      collections.invoices.toAdd.push(inv);
      curById.set(inv.id, inv);
      curByDocNo.set(normalizeText(inv.id), inv);
    }
  }

  // 2e. Payments (parent: Invoice)
  {
    const curById = new Map(cur.payments.map(p => [p.id, p]));
    for (const rawPay of inc.payments) {
      if (conflictedInvoiceIds.has(rawPay.invoiceId)) {
        pushCascade(collections.payments, {
          collection: 'payments',
          incomingId: rawPay.id,
          parentCollection: 'invoices',
          parentId: rawPay.invoiceId,
          reason: `Skipped Payment "${rawPay.id}" because invoice "${rawPay.invoiceId}" conflicted.`
        });
        continue;
      }

      const pay = deepClone(rawPay);
      const existing = curById.get(pay.id);
      if (existing) {
        if (deepEqual(pay, existing)) {
          collections.payments.identicalCount += 1;
        } else {
          pushConflict(collections.payments, {
            collection: 'payments',
            incomingId: pay.id,
            existingId: existing.id,
            label: pay.id,
            reason: `Payment "${pay.id}" already exists with different contents.`
          });
        }
        continue;
      }

      collections.payments.toAdd.push(pay);
      curById.set(pay.id, pay);
    }
  }

  // 2f. Batches (match by id OR (itemId, warehouseId, batchNumber))
  {
    const batchTupleKey = (b: Batch) =>
      `${b.itemId}::${b.warehouseId}::${normalizeText(b.batchNumber)}`;
    const curById = new Map(cur.batches.map(b => [b.id, b]));
    const curByTuple = new Map(cur.batches.map(b => [batchTupleKey(b), b]));

    for (const rawBatch of inc.batches) {
      if (conflictedItemIds.has(rawBatch.itemId)) {
        pushCascade(collections.batches, {
          collection: 'batches',
          incomingId: rawBatch.id,
          parentCollection: 'inventory',
          parentId: rawBatch.itemId,
          reason: `Skipped Batch "${rawBatch.batchNumber}" because item "${rawBatch.itemId}" conflicted.`
        });
        continue;
      }
      if (conflictedWarehouseIds.has(rawBatch.warehouseId)) {
        pushCascade(collections.batches, {
          collection: 'batches',
          incomingId: rawBatch.id,
          parentCollection: 'warehouses',
          parentId: rawBatch.warehouseId,
          reason: `Skipped Batch "${rawBatch.batchNumber}" because warehouse "${rawBatch.warehouseId}" conflicted.`
        });
        continue;
      }

      const batch: Batch = {
        ...deepClone(rawBatch),
        itemId: remapId(idRemaps.inventory, rawBatch.itemId),
        warehouseId: remapId(idRemaps.warehouses, rawBatch.warehouseId)
      };

      const existingById = curById.get(batch.id);
      const existingByTuple = curByTuple.get(batchTupleKey(batch));
      const existing = existingById || existingByTuple;

      if (existing) {
        const sameBusinessFields =
          existing.itemId === batch.itemId &&
          existing.warehouseId === batch.warehouseId &&
          normalizeText(existing.batchNumber) === normalizeText(batch.batchNumber) &&
          existing.manufactureDate === batch.manufactureDate &&
          existing.expiryDate === batch.expiryDate &&
          existing.quantity === batch.quantity &&
          Boolean(existing.recalled) === Boolean(batch.recalled);

        if (deepEqual(batch, existing) || (!existingById && sameBusinessFields)) {
          collections.batches.identicalCount += 1;
        } else {
          pushConflict(collections.batches, {
            collection: 'batches',
            incomingId: batch.id,
            existingId: existing.id,
            label: batch.batchNumber,
            reason: existingById
              ? `Batch ID "${batch.id}" already exists with different contents.`
              : `Batch (${batch.itemId}, ${batch.warehouseId}, "${batch.batchNumber}") collides with existing batch "${existing.id}".`
          });
        }
        continue;
      }

      collections.batches.toAdd.push(batch);
      curById.set(batch.id, batch);
      curByTuple.set(batchTupleKey(batch), batch);
    }
  }

  // 2g. Adjustments
  {
    const curById = new Map(cur.adjustments.map(a => [a.id, a]));
    for (const rawAdj of inc.adjustments) {
      if (conflictedItemIds.has(rawAdj.itemId)) {
        pushCascade(collections.adjustments, {
          collection: 'adjustments',
          incomingId: rawAdj.id,
          parentCollection: 'inventory',
          parentId: rawAdj.itemId,
          reason: `Skipped Adjustment "${rawAdj.id}" because item "${rawAdj.itemId}" conflicted.`
        });
        continue;
      }
      if (conflictedWarehouseIds.has(rawAdj.warehouseId)) {
        pushCascade(collections.adjustments, {
          collection: 'adjustments',
          incomingId: rawAdj.id,
          parentCollection: 'warehouses',
          parentId: rawAdj.warehouseId,
          reason: `Skipped Adjustment "${rawAdj.id}" because warehouse "${rawAdj.warehouseId}" conflicted.`
        });
        continue;
      }

      const adj: InventoryAdjustment = {
        ...deepClone(rawAdj),
        itemId: remapId(idRemaps.inventory, rawAdj.itemId),
        warehouseId: remapId(idRemaps.warehouses, rawAdj.warehouseId)
      };

      const existing = curById.get(adj.id);
      if (existing) {
        if (deepEqual(adj, existing)) {
          collections.adjustments.identicalCount += 1;
        } else {
          pushConflict(collections.adjustments, {
            collection: 'adjustments',
            incomingId: adj.id,
            existingId: existing.id,
            label: adj.id,
            reason: `Adjustment "${adj.id}" already exists with different contents.`
          });
        }
        continue;
      }

      collections.adjustments.toAdd.push(adj);
      curById.set(adj.id, adj);
    }
  }

  // 2h. Stock Transfers (doc numbers: id, trackingNumber)
  {
    const curById = new Map(cur.transfers.map(t => [t.id, t]));
    const curByTracking = new Map<string, StockTransfer>();
    for (const t of cur.transfers) {
      const tk = normalizeText(t.trackingNumber);
      if (tk) curByTracking.set(tk, t);
    }

    for (const rawTrf of inc.transfers) {
      if (conflictedItemIds.has(rawTrf.itemId)) {
        conflictedTransferIds.add(rawTrf.id);
        pushCascade(collections.transfers, {
          collection: 'transfers',
          incomingId: rawTrf.id,
          parentCollection: 'inventory',
          parentId: rawTrf.itemId,
          reason: `Skipped Transfer "${rawTrf.id}" because item "${rawTrf.itemId}" conflicted.`
        });
        continue;
      }
      if (
        conflictedWarehouseIds.has(rawTrf.sourceWarehouseId) ||
        conflictedWarehouseIds.has(rawTrf.destWarehouseId)
      ) {
        const badWh = conflictedWarehouseIds.has(rawTrf.sourceWarehouseId)
          ? rawTrf.sourceWarehouseId
          : rawTrf.destWarehouseId;
        conflictedTransferIds.add(rawTrf.id);
        pushCascade(collections.transfers, {
          collection: 'transfers',
          incomingId: rawTrf.id,
          parentCollection: 'warehouses',
          parentId: badWh,
          reason: `Skipped Transfer "${rawTrf.id}" because warehouse "${badWh}" conflicted.`
        });
        continue;
      }

      const trf: StockTransfer = {
        ...deepClone(rawTrf),
        itemId: remapId(idRemaps.inventory, rawTrf.itemId),
        sourceWarehouseId: remapId(idRemaps.warehouses, rawTrf.sourceWarehouseId),
        destWarehouseId: remapId(idRemaps.warehouses, rawTrf.destWarehouseId)
      };

      const existing =
        curById.get(trf.id) ||
        (normalizeText(trf.trackingNumber) ? curByTracking.get(normalizeText(trf.trackingNumber)) : undefined);

      if (existing) {
        if (deepEqual(trf, existing)) {
          collections.transfers.identicalCount += 1;
        } else {
          conflictedTransferIds.add(rawTrf.id);
          pushConflict(collections.transfers, {
            collection: 'transfers',
            incomingId: trf.id,
            existingId: existing.id,
            label: trf.trackingNumber || trf.id,
            reason: `Transfer "${trf.id}" (${trf.trackingNumber}) collides with existing transfer "${existing.id}".`
          });
        }
        continue;
      }

      collections.transfers.toAdd.push(trf);
      curById.set(trf.id, trf);
      const tk = normalizeText(trf.trackingNumber);
      if (tk) curByTracking.set(tk, trf);
    }
  }

  // 2i. Production Orders (doc number: id)
  {
    const curById = new Map(cur.orders.map(o => [o.id, o]));
    const curByDocNo = new Map(cur.orders.map(o => [normalizeText(o.id), o]));

    for (const rawOrd of inc.orders) {
      const badLine = rawOrd.items.find(line => conflictedItemIds.has(line.itemId));
      if (badLine) {
        pushCascade(collections.orders, {
          collection: 'orders',
          incomingId: rawOrd.id,
          parentCollection: 'inventory',
          parentId: badLine.itemId,
          reason: `Skipped Production Order "${rawOrd.id}" because item "${badLine.itemId}" conflicted.`
        });
        continue;
      }

      const ord: ProductionOrder = {
        ...deepClone(rawOrd),
        items: rawOrd.items.map(line => ({
          ...deepClone(line),
          itemId: remapId(idRemaps.inventory, line.itemId)
        }))
      };

      const existing = curById.get(ord.id) || curByDocNo.get(normalizeText(ord.id));
      if (existing) {
        if (deepEqual(ord, existing)) {
          collections.orders.identicalCount += 1;
        } else {
          pushConflict(collections.orders, {
            collection: 'orders',
            incomingId: ord.id,
            existingId: existing.id,
            label: ord.id,
            reason: `Production Order "${ord.id}" collides with existing order "${existing.id}" with different contents.`
          });
        }
        continue;
      }

      collections.orders.toAdd.push(ord);
      curById.set(ord.id, ord);
      curByDocNo.set(normalizeText(ord.id), ord);
    }
  }

  // 2j. E-Way Bills (doc numbers: id, ewbNo; parent: invoice or transfer)
  {
    const curById = new Map(cur.ewayBills.map(e => [e.id, e]));
    const curByEwbNo = new Map(cur.ewayBills.map(e => [normalizeText(e.ewbNo), e]));

    for (const rawEwb of inc.ewayBills) {
      if (rawEwb.documentRefType === 'invoice' && conflictedInvoiceIds.has(rawEwb.documentRefId)) {
        pushCascade(collections.ewayBills, {
          collection: 'ewayBills',
          incomingId: rawEwb.id,
          parentCollection: 'invoices',
          parentId: rawEwb.documentRefId,
          reason: `Skipped E-Way Bill "${rawEwb.ewbNo}" because invoice "${rawEwb.documentRefId}" conflicted.`
        });
        continue;
      }
      if (rawEwb.documentRefType === 'transfer' && conflictedTransferIds.has(rawEwb.documentRefId)) {
        pushCascade(collections.ewayBills, {
          collection: 'ewayBills',
          incomingId: rawEwb.id,
          parentCollection: 'transfers',
          parentId: rawEwb.documentRefId,
          reason: `Skipped E-Way Bill "${rawEwb.ewbNo}" because transfer "${rawEwb.documentRefId}" conflicted.`
        });
        continue;
      }
      if (rawEwb.fromWarehouseId && conflictedWarehouseIds.has(rawEwb.fromWarehouseId)) {
        pushCascade(collections.ewayBills, {
          collection: 'ewayBills',
          incomingId: rawEwb.id,
          parentCollection: 'warehouses',
          parentId: rawEwb.fromWarehouseId,
          reason: `Skipped E-Way Bill "${rawEwb.ewbNo}" because source warehouse "${rawEwb.fromWarehouseId}" conflicted.`
        });
        continue;
      }
      if (rawEwb.toWarehouseId && conflictedWarehouseIds.has(rawEwb.toWarehouseId)) {
        pushCascade(collections.ewayBills, {
          collection: 'ewayBills',
          incomingId: rawEwb.id,
          parentCollection: 'warehouses',
          parentId: rawEwb.toWarehouseId,
          reason: `Skipped E-Way Bill "${rawEwb.ewbNo}" because destination warehouse "${rawEwb.toWarehouseId}" conflicted.`
        });
        continue;
      }
      if (rawEwb.toCustomerId && conflictedCustomerIds.has(rawEwb.toCustomerId)) {
        pushCascade(collections.ewayBills, {
          collection: 'ewayBills',
          incomingId: rawEwb.id,
          parentCollection: 'customers',
          parentId: rawEwb.toCustomerId,
          reason: `Skipped E-Way Bill "${rawEwb.ewbNo}" because customer "${rawEwb.toCustomerId}" conflicted.`
        });
        continue;
      }
      const badEwbItem = rawEwb.items.find(
        it => it.productId && conflictedItemIds.has(it.productId)
      );
      if (badEwbItem && badEwbItem.productId) {
        pushCascade(collections.ewayBills, {
          collection: 'ewayBills',
          incomingId: rawEwb.id,
          parentCollection: 'inventory',
          parentId: badEwbItem.productId,
          reason: `Skipped E-Way Bill "${rawEwb.ewbNo}" because item "${badEwbItem.productId}" conflicted.`
        });
        continue;
      }

      const ewb: EwayBill = {
        ...deepClone(rawEwb),
        fromWarehouseId: remapOptionalId(idRemaps.warehouses, rawEwb.fromWarehouseId),
        toWarehouseId: remapOptionalId(idRemaps.warehouses, rawEwb.toWarehouseId),
        toCustomerId: remapOptionalId(idRemaps.customers, rawEwb.toCustomerId),
        items: rawEwb.items.map(it => ({
          ...deepClone(it),
          productId: remapOptionalId(idRemaps.inventory, it.productId)
        }))
      };

      const existing = curById.get(ewb.id) || curByEwbNo.get(normalizeText(ewb.ewbNo));
      if (existing) {
        if (deepEqual(ewb, existing)) {
          collections.ewayBills.identicalCount += 1;
        } else {
          pushConflict(collections.ewayBills, {
            collection: 'ewayBills',
            incomingId: ewb.id,
            existingId: existing.id,
            label: ewb.ewbNo,
            reason: `E-Way Bill "${ewb.ewbNo}" collides with existing E-Way Bill "${existing.ewbNo}" (E-Way Bills are never renumbered).`
          });
        }
        continue;
      }

      collections.ewayBills.toAdd.push(ewb);
      curById.set(ewb.id, ewb);
      curByEwbNo.set(normalizeText(ewb.ewbNo), ewb);
    }
  }

  // 2k. Branch Sync Statuses (keyed by warehouseId)
  {
    const curWhIds = new Set(cur.syncStatuses.map(s => s.warehouseId));
    const addedWhIds = new Set<string>();
    for (const rawSs of inc.syncStatuses) {
      if (conflictedWarehouseIds.has(rawSs.warehouseId)) {
        pushCascade(collections.syncStatuses, {
          collection: 'syncStatuses',
          incomingId: rawSs.warehouseId,
          parentCollection: 'warehouses',
          parentId: rawSs.warehouseId,
          reason: `Skipped branch sync status because warehouse "${rawSs.warehouseId}" conflicted.`
        });
        continue;
      }
      const ss: BranchSyncStatus = {
        ...deepClone(rawSs),
        warehouseId: remapId(idRemaps.warehouses, rawSs.warehouseId)
      };
      if (curWhIds.has(ss.warehouseId) || addedWhIds.has(ss.warehouseId)) {
        collections.syncStatuses.identicalCount += 1;
        continue;
      }
      addedWhIds.add(ss.warehouseId);
      collections.syncStatuses.toAdd.push(ss);
    }
  }

  // 2l. Audit Logs (Rule 6: add missing IDs, skip existing)
  {
    const curLogIds = new Set(cur.auditLogs.map(l => l.id));
    for (const rawLog of inc.auditLogs) {
      if (curLogIds.has(rawLog.id)) {
        collections.auditLogs.identicalCount += 1;
        continue;
      }
      curLogIds.add(rawLog.id);
      collections.auditLogs.toAdd.push(deepClone(rawLog));
    }
  }

  // Rule 8: Referential integrity check across every record to be ADDED
  const validCategoryIds = new Set([
    ...cur.categories.map(c => c.id),
    ...collections.categories.toAdd.map(c => c.id)
  ]);
  const validWarehouseIds = new Set([
    ...cur.warehouses.map(w => w.id),
    ...collections.warehouses.toAdd.map(w => w.id)
  ]);
  const validSupplierIds = new Set([
    ...cur.suppliers.map(s => s.id),
    ...collections.suppliers.toAdd.map(s => s.id)
  ]);
  const validCustomerIds = new Set([
    ...cur.customers.map(c => c.id),
    ...collections.customers.toAdd.map(c => c.id)
  ]);
  const validItemIds = new Set([
    ...cur.inventory.map(i => i.id),
    ...collections.inventory.toAdd.map(i => i.id)
  ]);
  const validPurchaseOrderIds = new Set([
    ...cur.purchaseOrders.map(po => po.id),
    ...collections.purchaseOrders.toAdd.map(po => po.id)
  ]);
  const validSalesOrderIds = new Set([
    ...cur.salesOrders.map(so => so.id),
    ...collections.salesOrders.toAdd.map(so => so.id)
  ]);
  const validInvoiceIds = new Set([
    ...cur.invoices.map(inv => inv.id),
    ...collections.invoices.toAdd.map(inv => inv.id)
  ]);
  const validTransferIds = new Set([
    ...cur.transfers.map(trf => trf.id),
    ...collections.transfers.toAdd.map(trf => trf.id)
  ]);

  for (const item of collections.inventory.toAdd) {
    if (item.categoryId && !validCategoryIds.has(item.categoryId)) {
      blockingErrors.push(
        `Item "${item.name}" (${item.id}) references missing category "${item.categoryId}".`
      );
    }
  }
  for (const sl of collections.stockLevels.toAdd) {
    if (!validItemIds.has(sl.itemId)) {
      blockingErrors.push(`Stock level references missing item "${sl.itemId}".`);
    }
    if (!validWarehouseIds.has(sl.warehouseId)) {
      blockingErrors.push(`Stock level references missing warehouse "${sl.warehouseId}".`);
    }
  }
  for (const batch of collections.batches.toAdd) {
    if (!validItemIds.has(batch.itemId)) {
      blockingErrors.push(`Batch "${batch.batchNumber}" (${batch.id}) references missing item "${batch.itemId}".`);
    }
    if (!validWarehouseIds.has(batch.warehouseId)) {
      blockingErrors.push(`Batch "${batch.batchNumber}" (${batch.id}) references missing warehouse "${batch.warehouseId}".`);
    }
  }
  for (const po of collections.purchaseOrders.toAdd) {
    if (!validSupplierIds.has(po.supplierId)) {
      blockingErrors.push(`Purchase Order "${po.id}" references missing supplier "${po.supplierId}".`);
    }
    if (po.destinationWarehouseId && !validWarehouseIds.has(po.destinationWarehouseId)) {
      blockingErrors.push(`Purchase Order "${po.id}" references missing warehouse "${po.destinationWarehouseId}".`);
    }
    for (const line of po.items) {
      if (!validItemIds.has(line.itemId)) {
        blockingErrors.push(`Purchase Order "${po.id}" references missing item "${line.itemId}".`);
      }
    }
  }
  for (const so of collections.salesOrders.toAdd) {
    if (!validCustomerIds.has(so.customerId)) {
      blockingErrors.push(`Sales Order "${so.id}" references missing customer "${so.customerId}".`);
    }
    for (const line of so.items) {
      if (!validItemIds.has(line.itemId)) {
        blockingErrors.push(`Sales Order "${so.id}" references missing item "${line.itemId}".`);
      }
    }
  }
  for (const inv of collections.invoices.toAdd) {
    if (inv.orderType === 'sales' && !validSalesOrderIds.has(inv.orderId)) {
      blockingErrors.push(`Invoice "${inv.id}" references missing sales order "${inv.orderId}".`);
    }
    if (inv.orderType === 'purchase' && !validPurchaseOrderIds.has(inv.orderId)) {
      blockingErrors.push(`Invoice "${inv.id}" references missing purchase order "${inv.orderId}".`);
    }
    if (inv.lines) {
      for (const line of inv.lines) {
        if (!validItemIds.has(line.itemId)) {
          blockingErrors.push(`Invoice "${inv.id}" line references missing item "${line.itemId}".`);
        }
      }
    }
  }
  for (const pay of collections.payments.toAdd) {
    if (!validInvoiceIds.has(pay.invoiceId)) {
      blockingErrors.push(`Payment "${pay.id}" references missing invoice "${pay.invoiceId}".`);
    }
  }
  for (const adj of collections.adjustments.toAdd) {
    if (!validItemIds.has(adj.itemId)) {
      blockingErrors.push(`Adjustment "${adj.id}" references missing item "${adj.itemId}".`);
    }
    if (!validWarehouseIds.has(adj.warehouseId)) {
      blockingErrors.push(`Adjustment "${adj.id}" references missing warehouse "${adj.warehouseId}".`);
    }
  }
  for (const trf of collections.transfers.toAdd) {
    if (!validItemIds.has(trf.itemId)) {
      blockingErrors.push(`Stock Transfer "${trf.id}" references missing item "${trf.itemId}".`);
    }
    if (!validWarehouseIds.has(trf.sourceWarehouseId)) {
      blockingErrors.push(`Stock Transfer "${trf.id}" references missing source warehouse "${trf.sourceWarehouseId}".`);
    }
    if (!validWarehouseIds.has(trf.destWarehouseId)) {
      blockingErrors.push(`Stock Transfer "${trf.id}" references missing destination warehouse "${trf.destWarehouseId}".`);
    }
  }
  for (const ord of collections.orders.toAdd) {
    for (const line of ord.items) {
      if (!validItemIds.has(line.itemId)) {
        blockingErrors.push(`Production Order "${ord.id}" references missing item "${line.itemId}".`);
      }
    }
  }
  for (const ewb of collections.ewayBills.toAdd) {
    if (ewb.documentRefType === 'invoice' && !validInvoiceIds.has(ewb.documentRefId)) {
      blockingErrors.push(`E-Way Bill "${ewb.ewbNo}" references missing invoice "${ewb.documentRefId}".`);
    }
    if (ewb.documentRefType === 'transfer' && !validTransferIds.has(ewb.documentRefId)) {
      blockingErrors.push(`E-Way Bill "${ewb.ewbNo}" references missing transfer "${ewb.documentRefId}".`);
    }
    if (ewb.fromWarehouseId && !validWarehouseIds.has(ewb.fromWarehouseId)) {
      blockingErrors.push(`E-Way Bill "${ewb.ewbNo}" references missing source warehouse "${ewb.fromWarehouseId}".`);
    }
    if (ewb.toWarehouseId && !validWarehouseIds.has(ewb.toWarehouseId)) {
      blockingErrors.push(`E-Way Bill "${ewb.ewbNo}" references missing destination warehouse "${ewb.toWarehouseId}".`);
    }
    if (ewb.toCustomerId && !validCustomerIds.has(ewb.toCustomerId)) {
      blockingErrors.push(`E-Way Bill "${ewb.ewbNo}" references missing customer "${ewb.toCustomerId}".`);
    }
    for (const line of ewb.items) {
      if (line.productId && !validItemIds.has(line.productId)) {
        blockingErrors.push(`E-Way Bill "${ewb.ewbNo}" references missing item "${line.productId}".`);
      }
    }
  }
  for (const ss of collections.syncStatuses.toAdd) {
    if (!validWarehouseIds.has(ss.warehouseId)) {
      blockingErrors.push(`Branch sync status references missing warehouse "${ss.warehouseId}".`);
    }
  }

  // Rule 4 warning: added batches vs resulting stock levels reconciliation (non-blocking)
  if (collections.batches.toAdd.length > 0) {
    const mergedStockLevels = [...cur.stockLevels, ...collections.stockLevels.toAdd];
    const mergedBatches = [...cur.batches, ...collections.batches.toAdd];
    const allItemsById = new Map<string, InventoryItem>();
    for (const it of cur.inventory) allItemsById.set(it.id, it);
    for (const it of collections.inventory.toAdd) allItemsById.set(it.id, it);

    const affectedItemIds = new Set(collections.batches.toAdd.map(b => b.itemId));
    for (const itemId of affectedItemIds) {
      const stockLevelSum = mergedStockLevels
        .filter(sl => sl.itemId === itemId)
        .reduce((sum, sl) => sum + sl.quantity, 0);
      const activeBatchSum = mergedBatches
        .filter(b => b.itemId === itemId && !b.recalled)
        .reduce((sum, b) => sum + b.quantity, 0);

      if (stockLevelSum !== activeBatchSum) {
        const itemLabel = allItemsById.get(itemId)?.name || itemId;
        warnings.push(
          `Batch reconciliation notice for "${itemLabel}": active batches total ${activeBatchSum} while warehouse stock levels total ${stockLevelSum}.`
        );
      }
    }
  }

  // Rule 7: LocalStorage 3 keys merge plan
  const localStoragePlan = planLocalStorageMerge(
    current.localStorage,
    incoming.localStorage,
    idRemaps.inventory,
    idRemaps.customers,
    warnings
  );

  let totalToAdd = 0;
  let totalIdentical = 0;
  let totalMatchedByNaturalKey = 0;
  for (const name of MERGE_COLLECTION_ORDER) {
    const cPlan = collections[name];
    totalToAdd += cPlan.toAdd.length;
    totalIdentical += cPlan.identicalCount;
    totalMatchedByNaturalKey += cPlan.matchedByNaturalKeyCount;
  }

  let totalLocalStorageAdded = 0;
  for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
    totalLocalStorageAdded += localStoragePlan[key].addedCount;
  }

  return {
    collections,
    idRemaps,
    naturalKeyMatches,
    conflicts,
    cascadeSkips,
    skippedByDesign: SKIPPED_BY_DESIGN_KEYS,
    stockLevelsKeptCurrentCount: collections.stockLevels.keptCurrentCount,
    localStorage: localStoragePlan,
    warnings,
    blockingErrors,
    totalToAdd,
    totalIdentical,
    totalMatchedByNaturalKey,
    totalConflicts: conflicts.length,
    totalCascadeSkipped: cascadeSkips.length,
    totalLocalStorageAdded
  };
}

export function applyMergePlan(current: BackupSnapshot, plan: MergePlan): BackupSnapshot {
  const next = deepClone(current);

  if (plan.blockingErrors.length > 0) {
    return next;
  }

  if (plan.totalToAdd === 0 && plan.totalLocalStorageAdded === 0) {
    return next;
  }

  const d = next.data;
  const c = plan.collections;

  d.categories = [...d.categories, ...deepClone(c.categories.toAdd)];
  d.warehouses = [...d.warehouses, ...deepClone(c.warehouses.toAdd)];
  d.suppliers = [...d.suppliers, ...deepClone(c.suppliers.toAdd)];
  d.customers = [...d.customers, ...deepClone(c.customers.toAdd)];
  d.inventory = [...d.inventory, ...deepClone(c.inventory.toAdd)];
  d.stockLevels = [...d.stockLevels, ...deepClone(c.stockLevels.toAdd)];
  d.batches = [...deepClone(c.batches.toAdd), ...d.batches];
  d.purchaseOrders = [...deepClone(c.purchaseOrders.toAdd), ...d.purchaseOrders];
  d.salesOrders = [...deepClone(c.salesOrders.toAdd), ...d.salesOrders];
  d.invoices = [...deepClone(c.invoices.toAdd), ...d.invoices];
  d.payments = [...deepClone(c.payments.toAdd), ...d.payments];
  d.adjustments = [...deepClone(c.adjustments.toAdd), ...d.adjustments];
  d.transfers = [...deepClone(c.transfers.toAdd), ...d.transfers];
  d.orders = [...deepClone(c.orders.toAdd), ...d.orders];
  d.ewayBills = [...deepClone(c.ewayBills.toAdd), ...d.ewayBills];
  d.syncStatuses = [...d.syncStatuses, ...deepClone(c.syncStatuses.toAdd)];

  // Rule 4: recompute item.currentStock as sum of its stockLevels when stock levels or items were added
  if (c.stockLevels.toAdd.length > 0 || c.inventory.toAdd.length > 0) {
    const stockSumByItem = new Map<string, number>();
    const hasStockLevel = new Set<string>();
    for (const sl of d.stockLevels) {
      hasStockLevel.add(sl.itemId);
      stockSumByItem.set(sl.itemId, (stockSumByItem.get(sl.itemId) || 0) + sl.quantity);
    }
    d.inventory = d.inventory.map(item => {
      if (hasStockLevel.has(item.id)) {
        return { ...item, currentStock: stockSumByItem.get(item.id) || 0 };
      }
      return item;
    });
  }

  // Rule 6: merge audit logs and order newest first
  if (c.auditLogs.toAdd.length > 0) {
    d.auditLogs = [...d.auditLogs, ...deepClone(c.auditLogs.toAdd)].sort((a, b) =>
      compareTimestampDesc(a.timestamp, b.timestamp)
    );
  }

  // Rule 7: apply merged localStorage keys
  for (const key of BACKUP_LOCAL_STORAGE_KEYS) {
    const lsPlan = plan.localStorage[key];
    if (lsPlan.mergedValue !== null) {
      next.localStorage[key] = lsPlan.mergedValue;
    }
  }

  next.revision = current.revision + 1;
  return next;
}

/**
 * Rule 9: Generate a non-colliding ID above the highest existing numeric suffix for a prefix.
 */
export function nextSequenceId(
  prefix: string,
  existingIds: Iterable<string>,
  minSeed?: number
): string {
  const existingSet = new Set<string>();
  let maxNum = 0;
  let maxDigits = 3;

  for (const rawId of existingIds) {
    existingSet.add(rawId);
    if (rawId.startsWith(prefix)) {
      const rest = rawId.slice(prefix.length);
      if (/^\d+$/.test(rest)) {
        const parsed = Number(rest);
        if (Number.isSafeInteger(parsed) && parsed > maxNum) {
          maxNum = parsed;
        }
        if (rest.length > maxDigits && rest.length <= 6) {
          maxDigits = rest.length;
        }
      }
    }
  }

  let candidateNum = Math.max(maxNum + 1, minSeed !== undefined ? Math.floor(minSeed) : 1);
  let candidate =
    minSeed !== undefined && candidateNum >= 1_000_000
      ? `${prefix}${candidateNum}`
      : `${prefix}${String(candidateNum).padStart(maxDigits, '0')}`;

  while (existingSet.has(candidate)) {
    candidateNum += 1;
    candidate =
      minSeed !== undefined && candidateNum >= 1_000_000
        ? `${prefix}${candidateNum}`
        : `${prefix}${String(candidateNum).padStart(maxDigits, '0')}`;
  }

  return candidate;
}

export function ensureUniqueId(
  candidate: string,
  existingIds: Iterable<string>,
  prefix: string,
  minSeed?: number
): string {
  const existingSet = new Set<string>(existingIds);
  if (candidate && !existingSet.has(candidate)) {
    return candidate;
  }
  return nextSequenceId(prefix, existingSet, minSeed);
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function formatMergeReportCsv(
  plan: MergePlan,
  incomingMeta: { createdAt: string; appVersion: string; schemaVersion: number }
): string {
  const rows: string[][] = [
    ['Section', 'Collection', 'Incoming ID', 'Existing ID', 'Detail'],
    [
      'Metadata',
      'backup',
      incomingMeta.createdAt,
      `schema v${incomingMeta.schemaVersion}`,
      `appVersion ${incomingMeta.appVersion}`
    ]
  ];

  for (const err of plan.blockingErrors) {
    rows.push(['Blocking Error', 'integrity', '', '', err]);
  }
  for (const warn of plan.warnings) {
    rows.push(['Warning', 'reconciliation', '', '', warn]);
  }
  for (const conflict of plan.conflicts) {
    rows.push([
      'Conflict (Skipped)',
      conflict.collection,
      conflict.incomingId,
      conflict.existingId || '',
      conflict.reason
    ]);
  }
  for (const skip of plan.cascadeSkips) {
    rows.push([
      'Cascade Skip',
      skip.collection,
      skip.incomingId,
      `${skip.parentCollection}:${skip.parentId}`,
      skip.reason
    ]);
  }
  for (const match of plan.naturalKeyMatches) {
    rows.push([
      'Matched by Natural Key',
      match.collection,
      match.incomingId,
      match.existingId,
      `Matched by ${match.matchedBy} (${match.label})`
    ]);
  }

  return rows.map(r => r.map(escapeCsvCell).join(',')).join('\n');
}
