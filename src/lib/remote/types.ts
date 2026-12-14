import type {
  AuditLog,
  Batch,
  Category,
  Customer,
  InventoryAdjustment,
  InventoryItem,
  Invoice,
  Payment,
  PurchaseOrder,
  SalesOrder,
  StockLevel,
  Supplier,
  Warehouse
} from '../../types';

import type { ItemClassification } from '../../rules/itemCategories';

/** The slice of application state that lives in Supabase. Everything else stays local. */
export interface RemoteBusinessData {
  inventory: InventoryItem[];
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
  stockLevels: StockLevel[];
  auditLogs: AuditLog[];
}

export interface RemoteCategoryWriters {
  saveCategory(category: Category, editing: boolean): Promise<Category>;
  classifyItem(itemId: string, previous: ItemClassification, next: ItemClassification): Promise<void>;
}
