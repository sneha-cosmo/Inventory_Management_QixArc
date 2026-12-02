# Permissions & RBAC Enforcement Audit

This document records the unified RBAC enforcement architecture and action-by-action parity audit across InvPredict.

## Unified Gate Architecture

Every mutating action is mapped in `ACTION_PERMISSION_MAP` inside `src/rules/permissions.ts` and evaluated through one shared gate:

- **UI Controls (`useActionGate(user, action, language)`)**: Exported from `src/hooks/useInventoryStore.ts` and backed directly by `evaluateActionGate(user, action, language)`. Returns `{ allowed, reason, action, label, permissions, missingPermissions }`. Controls disable themselves when `!allowed` and surface `reason` as their tooltip.
- **State & Panel Handlers (`guardAction({ user, action, addAuditLog, language })`)**: Uses the exact same `evaluateActionGate()` evaluator. When denied, the handler aborts without mutating state and writes a `"Permission denied"` audit event recording the user's name, role, attempted action, and missing permission key(s).
- **Hard Boundaries**: `viewer` is strictly read-only across all mutating/admin permissions; non-admins are hard-blocked from `manageStaff`, `manageStaffRoles`, `manageAuditLogs`, `cancelEwayBill`, and `resetData` even if custom permission overrides exist on a staff record.

---

## Shared Notification Settings Policy Decision

- **Decision**: Modifying shared workspace notification rules (low-stock warning thresholds, expiry alert windows, overdue invoice reminder cadence) requires `configureSettings`, granted by default to **Super Admin (`admin`)** and **Inventory Manager (`inventory_manager`)**.
- **Rationale**: Notification thresholds govern operational inventory alerts across the entire team, whereas individual alert read/dismiss state is per-user UI state.
- **Per-user read state**: Marking notifications read or dismissed for the currently active user remains ungated (`handleUpdateUserState`) and is recorded in the explicit `UNGATED_STORE_HANDLERS` allowlist below.

---

## Explicit Ungated Store Handlers Allowlist (`UNGATED_STORE_HANDLERS`)

Verified automatically by `tests/actionGate.test.ts` so no new `handle*` store handler can bypass RBAC silently:

| Store Handler | Reason Allowed Ungated |
|---|---|
| `handleTabChange` | UI tab navigation only; mutates no business data. |
| `handleUpdateUserState` | Updates per-user notification read/dismiss state for the active user only. |
| `handleNotificationActionNavigate` | UI navigation helper jumping from a notification card to its target screen and search filter. |

---

## Role × Permission Matrix (Defaults)

| Permission | Admin | Inventory Manager | Billing Clerk | Production Supervisor | Viewer |
|---|---|---|---|---|---|
| `viewInventory` / `viewReports` / `viewAnalytics` / `viewFinancials` | ✅ | ✅ | ✅ | ✅ | ✅ |
| `editInventory` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `manageWarehouses` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `manageSuppliers` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `createPO` / `receivePO` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `makeAdjustments` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `manageBatches` / `executeRecall` / `recallBatch` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `transferStock` / `syncBranches` | ✅ | ✅ | ❌ | ❌ | ❌ |
| `configureSettings` (shared notification settings) | ✅ | ✅ | ❌ | ❌ | ❌ |
| `manageProduction` / `recordConsumption` | ✅ | ✅ | ❌ | ✅ | ❌ |
| `manageCustomers` | ✅ | ❌ | ✅ | ❌ | ❌ |
| `createSO` / `shipOrder` | ✅ | ❌ | ✅ | ❌ | ❌ |
| `generateInvoices` / `recordPayment` | ✅ | ❌ | ✅ | ❌ | ❌ |
| `syncTally` | ✅ | ❌ | ✅ | ❌ | ❌ |
| `fileGst` | ✅ | ❌ | ✅ | ❌ | ❌ |
| `generateEwayBill` | ✅ | ✅ | ✅ | ❌ | ❌ |
| `cancelEwayBill` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `manageStaff` / `manageStaffRoles` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `manageAuditLogs` | ✅ | ❌ | ❌ | ❌ | ❌ |
| `resetData` (Factory Reset / Clear Logs) | ✅ | ❌ | ❌ | ❌ | ❌ |

---

## Action Parity Audit Table

| Action (`ACTION_PERMISSION_MAP`) | Control Location | Permission | Roles Allowed | Gated in Control | Gated in Handler |
|---|---|---|---|---|---|
| `createItem` | `ItemMasterPage` → `AddItemDialog` | `editInventory` | Admin, Inventory Manager | ✅ (`useActionGate` / `can`) | ✅ (`checkActionGate`) |
| `updateStock` | `ItemMasterPage` → `UpdateStockDialog` | `editInventory` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate`) |
| `deleteItem` | `ItemMasterPage` → Row Trash button | `editInventory` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate`) |
| `bulkImportItems` | `ItemMasterPage` → Import button & modal | `editInventory` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate`) |
| `createWarehouse` | `WarehousesPage` & `BranchSyncTransferPage` | `manageWarehouses` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate` + `guardAction`) |
| `updateWarehouse` | `WarehousesPage` → Complete Details modal | `manageWarehouses` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate`) |
| `createSupplier` | `PurchasePage` → Add Supplier dialog | `manageSuppliers` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `createPurchaseOrder` | `PurchasePage` → Create PO dialog | `createPO` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `receivePurchaseOrder` | `PurchasePage` → Receive Goods dialog | `receivePO` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `createSalesOrder` | `SalesPage` → Create Sales Order dialog | `createSO` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `scanToSell` | `SalesPage` → Scan to Sell button & scanner | `createSO` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `shipSalesOrder` | `SalesPage` → Mark Shipped button | `shipOrder` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `generateIrn` | `ViewInvoiceDialog` → Register E-Invoice button | `generateInvoices` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `recordPayment` | `BillingPage` → Record Payment dialog | `recordPayment` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `createCustomer` | `BillingPage` → Add Customer dialog | `manageCustomers` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `manageTableOrder` | `SplitMergePanel` → Occupy, Clear, Add/Remove Item, Split, Merge | `createSO` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `cashOutTableBill` | `SplitMergePanel` → Cash Out & Generate Paid Invoice | `createSO` + `recordPayment` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `recordStockAdjustment` | `AdjustmentsPage` & `DeadStockDamagedPage` | `makeAdjustments` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `updateDamageDisposition` | `DeadStockDamagedPage` → Quarantine disposition select | `makeAdjustments` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `createBatch` | `BatchesPage` → Add Batch dialog | `manageBatches` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate`) |
| `bulkImportBatches` | `BatchesPage` → Import Batches button | `manageBatches` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate`) |
| `initiateBatchRecall` | `BatchesPage` → Recall Batch dialog | `executeRecall` | Admin, Inventory Manager | ✅ | ✅ (`checkActionGate`) |
| `createStockTransfer` | `BranchSyncTransferPage` → Create Stock Transfer | `transferStock` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `updateTransferStatus` | `BranchSyncTransferPage` → Dispatch, Cancel, Confirm Receipt | `transferStock` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `syncBranch` | `BranchSyncTransferPage` → Node Reconcile button | `syncBranches` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `syncAllBranches` | `BranchSyncTransferPage` → Sync Nodes button | `syncBranches` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `createProductionPlan` | `PlanningPage` → Add to Plan button | `manageProduction` | Admin, Inventory Manager, Production Supervisor | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `logProductionRun` | `ProductionReorderHistoryPanel` → Log Production & Save | `manageProduction` | Admin, Inventory Manager, Production Supervisor | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `deleteProductionRecord` | `ProductionReorderHistoryPanel` → Row delete button | `manageProduction` | Admin, Inventory Manager, Production Supervisor | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `logReorderFeedback` | `ProductionReorderHistoryPanel` → Log Feedback & Save | `manageProduction` | Admin, Inventory Manager, Production Supervisor | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `deleteReorderRecord` | `ProductionReorderHistoryPanel` → Row delete button | `manageProduction` | Admin, Inventory Manager, Production Supervisor | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `toggleAdaptiveMultipliers` | `ProductionReorderHistoryPanel` → Apply/Disable Multipliers | `manageProduction` | Admin, Inventory Manager, Production Supervisor | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `resetProductionLogs` | `ProductionReorderHistoryPanel` → Factory Reset Logs | `resetData` | Admin | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `recordConsumption` | `ConsumptionPage` → Record Consumption button | `recordConsumption` | Admin, Inventory Manager, Production Supervisor | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `addStaff` | `RoleStaffManagementPanel` → Onboard Staff Member | `manageStaff` | Admin | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `updateStaff` | `RoleStaffManagementPanel` → Role select, Matrix toggles, Cohort Reset | `manageStaff` | Admin | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `removeStaff` | `RoleStaffManagementPanel` → Decommission Trash button | `manageStaff` | Admin | ✅ (`useActionGate`) | ✅ (`guardAction` + `checkActionGate`) |
| `syncTally` | `TallySyncPanel` → Bulk Sync to Tally & Simulate Sync | `syncTally` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `configureTally` | `TallySyncPanel` → Ledger Mappings & Gateway Settings | `syncTally` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `clearTallyLogs` | `TallySyncPanel` → Clear logs button | `resetData` | Admin | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `simulateGstFiling` | `EasyTaxFilingPanel` → Simulate Filing Log button | `fileGst` | Admin, Billing Clerk | ✅ (`useActionGate`) | ✅ (`guardAction`) |
| `generateEwayBill` | `EwayBillPanel` → Generate E-Way Bill button | `generateEwayBill` | Admin, Inventory Manager, Billing Clerk | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `updateEwayBillVehicle` | `EwayBillPanel` → Update Vehicle (Part-B) button & submit | `generateEwayBill` | Admin, Inventory Manager, Billing Clerk | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `cancelEwayBill` | `EwayBillPanel` → Cancel E-Way Bill button | `cancelEwayBill` | Admin | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
| `saveNotificationSettings` | `NotificationSettingsModal` → Save Changes button | `configureSettings` | Admin, Inventory Manager | ✅ (`useActionGate`) | ✅ (`checkActionGate`) |
