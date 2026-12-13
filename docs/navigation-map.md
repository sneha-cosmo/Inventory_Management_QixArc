# InvPredict navigation map

Stage A organized the existing pages under seven disclosure groups. Stage B connects the six Billing leaves to individual views. The current group stays expanded. Opening another group leaves the page and any open mobile drawer in place. The sidebar resolves both individual leaf selections and the legacy tab IDs used by workspace actions.

## Sidebar destinations

“Existing page gates” means the leaf follows the previous sidebar visibility. Read, edit, and transaction permissions still come from the corresponding page and its action handlers. Billing's six original internal tabs were visible when Billing was available. The action gates inside those views remain in force.

| Original sidebar location | Legacy tab | Existing component | New group and leaf | Visibility | Current destination |
| --- | --- | --- | --- | --- | --- |
| Main / Dashboard | overview | Dashboard | Main / Dashboard | Existing page gates | Dashboard |
| Main / Analytics | reports | Analytics, FinancialReportsPage | Main / Analytics | Existing report-level gates | Financial reports and analytics |
| Main / Customer Intelligence | customer_intelligence | CustomerIntelligence | Main / Customer Intelligence | viewReports and viewFinancials | Customer intelligence, segments and customer detail |
| Inventory / Item Master | inventory_mgmt | ItemMaster | Inventory / Item Master | Existing page gates | Item list, search, barcode tools and item workflows |
| Inventory / Warehouses | warehouses | Warehouses | Inventory / Warehouses | Existing page gates | Warehouse records and balances |
| Inventory / Branch Sync & Transfer | branch_sync | BranchSync, BranchSyncTransferPage | Inventory / Branch Sync & Transfer | Existing transfer and sync gates | Existing branch views |
| Inventory / Adjustments | adjustments | Adjustments, Phase3Workspace | Inventory / Adjustments | Existing adjustment and workflow gates | Adjustments and Stock Take & Variance |
| Inventory / Batch Tracking | batches | Batches | Inventory / Batch Tracking | Existing batch and recall gates | Batch and expiry tracking |
| Inventory / Dead & Damaged Stock | dead_damaged | DeadStock, DeadStockDamagedPage, Phase3Workspace | Inventory / Dead & Damaged Stock | Existing stock and quarantine gates | Dead stock, damaged stock and quarantined returns |
| Orders / Purchase (PO) | purchase | Purchase, Phase3Workspace | Purchases / Purchase (PO) | Existing purchase, supplier and workflow gates | Purchase Orders and its existing subviews |
| Orders / Sales Orders | sales | Sales | Sales / Sales Orders | Existing sales and shipment gates | Sales Orders and its existing record workflows |
| Financials / Billing & Payments | billing | Billing, Phase3Workspace | Sales / Customers, Invoices, Payments Received and Split / Merge Billing. Financials / GST Portal & Reports and Tally ERP Sync | Existing Billing view and action gates | Stage A shared the combined page. Stage B renders the selected Billing view. Legacy billing actions open Invoices. |
| Production / Planning | planning | Planning | Production / Planning | Existing production gates | Planning |
| Production / Consumption | consumption | Consumption | Production / Consumption | Existing consumption gates | Actual consumption |
| System / Staff Permissions | staff | Staff, RoleStaffManagementPanel | System / Staff Permissions | Existing staff management gates | Staff and permission views |
| System / Audit Logs | audit | AuditLogs, Phase3Workspace | System / Audit Logs | Existing audit and approval gates | Audit logs and Approval Workflow |
| System / Risk Inbox | risk_inbox | RiskInbox | System / Risk Inbox | viewReports and viewFinancials. Review also requires manageAuditLogs. | Risk Inbox |
| System / Data Backup | data_backup | DataBackup | System / Data Backup | Admin | Backup and restore workflows |
| System / Rules Self-Test | self_test | SelfTest, SelfTestPage | System / Rules Self-Test | Admin leaf. Direct URL retains the page's access-denied screen. | Rules diagnostics through the existing path and hash forms |

### Billing view mapping

Stage B passes the selected sidebar view ID to Billing and uses the localized sidebar label as the page title. Each workspace destination renders its own content and relevant actions. The sidebar replaces the top-level Billing tabs in workspace mode. GST and Tally retain their nested tabs. The standalone Billing component can still render its original tab controls when called without a selected view.

| Original internal tab | Source ID | Component | New destination | Existing action gates | Stage B status |
| --- | --- | --- | --- | --- | --- |
| Customers | customers | Billing and CustomerHistoryDialog | Sales / Customers | createCustomer for adding customers | Connected |
| Invoices | invoices | Billing, ViewInvoiceDialog and Phase3Workspace | Sales / Invoices | Existing invoice, payment, return and refund actions | Connected |
| Payment History | payments | Billing | Sales / Payments Received | recordPayment for recording payments | Connected |
| Split / Merge | split_merge | SplitMergePanel | Sales / Split / Merge Billing | manageTableOrder and cashOutTableBill | Connected |
| GST Portal & Reports | gst | EasyTaxFilingPanel | Financials / GST Portal & Reports | simulateGstFiling for filing simulation | Connected |
| Tally ERP Sync | tally_sync | TallySyncPanel | Financials / Tally ERP Sync | syncTally, configureTally and clearTallyLogs | Connected |

### Internal views kept in their existing destinations

The entries below remain reachable through their existing workflow controls and authorization. IDs in code are listed where the view selector defines them.

| Destination | Component | Existing internal views and workflows | Additional visibility or authorization |
| --- | --- | --- | --- |
| Main / Analytics | FinancialReportsPage | pnl, margins, customers, variance, production_history, valuation, forecasting, categories, cash_flow | Cash flow requires viewFinancials and viewReports |
| Analytics / Production History | ProductionReorderHistoryPanel | production, predictions, adaptive | Existing optimizer handler |
| Analytics / Forecasting | SalesForecastingPanel | chart, material_planning, statistics | Existing read and report behavior |
| Inventory / Item Master | ItemMaster, BulkImportModal | Item creation and editing, local search and filters, barcode and label workflows, and the multi-step import wizard | Existing inventory edit and import gates |
| Inventory / Warehouses | Warehouses | Warehouse register, creation and editing, GSTIN validation | Existing warehouse management gate |
| Inventory / Branch Sync & Transfer | BranchSyncTransferPage | transfers, matrix, sync. Transfer and e-way bill dialogs remain inside the branch workflow. | Existing transfer, branch-sync and e-way bill gates |
| Inventory / Adjustments | Adjustments, StockTakePanel | Adjustment history and entry, count drafts, evidence, submission, review and posting | Existing adjustment and approval gates |
| Inventory / Batch Tracking | Batches, BatchImportModal | Batch register, expiry filters, add and import workflows, recall simulation | Existing batch, import and recall gates |
| Inventory / Dead & Damaged Stock | DeadStockDamagedPage, SalesReturnQuarantinePanel | dead and damaged, related disposition workflows and quarantined customer returns | Existing stock and return workflow gates |
| Purchases / Purchase (PO) | Purchase, SupplierPerformance, ThreeWayMatching, ReplenishmentPlanner, PurchaseReturnsPanel | Purchase order list, creation and receipt, supplier management, supplier performance, matching, planner, purchase returns and supplier settlements | Existing capability checks for performance and matching, createPO for planner drafts, and separate receipt, supplier and return gates |
| Sales / Sales Orders | Sales | Filtered order register, create and open order workflows, shipment and related order actions | Existing sales order, shipment and invoice gates |
| Sales / Customers | CustomerHistoryDialog | timeline, invoices, products, payments_ledger | Existing customer detail workflows |
| Sales / Invoices | SalesReturnsPanel | Sales returns, credit notes and customer refunds | Existing return and refund workflow gates |
| Financials / GST Portal & Reports | EasyTaxFilingPanel | summary, b2b, b2c, hsn, itc | Existing filing simulation gate |
| Financials / Tally ERP Sync | TallySyncPanel | vouchers, mapping, settings | Existing sync and settings gates |
| System / Staff Permissions | RoleStaffManagementPanel | roster, matrix, emulator, templates | Existing staff and role management gates |
| System / Audit Logs | AuditLogs, Phase3Workspace | Audit register, approval status filters, selected evidence, decision history and posting controls | Existing audit, approver, maker and posting gates |
| System / Risk Inbox | RiskInbox | Severity, category and review-status filters and selected risk actions | Existing read and review gates |
| System / Data Backup | DataBackup | Download, import preview, merge, undo and clear-saved-data workflows | Admin and existing backup confirmation flows |
| Global notification center | NotificationCenterPanel | all, stock, expiry, finance. Notifications navigate through the existing action handlers. | Existing role-specific notification categories |

## Navigation contracts and verification

- Dashboard search and Finder still open Item Master. Dashboard activity still opens Audit Logs. Invoice notifications select Invoices and show the referenced record in the invoice register. Clearing the reference restores the previous invoice-status filter. Other notifications retain their existing search and draft payloads, including the purchase order ID after draft PO confirmation.
- Billing stays mounted when switching between its sidebar leaves. The invoice status filter remains in Billing, and nested panels retain their existing mount behavior. Sales Returns & Credit Notes stays mounted within Billing and is shown only on Invoices. Navigation across legacy pages retains the existing unsaved-form behavior.
- Existing action handlers, session management, stock operations and persistence own their prior responsibilities. The sidebar adds no persistence keys or navigation-triggered transactions.
- The navigation tests cover legacy IDs, labels, role-based visibility, defaults, the selected leaf, disclosure behavior and Self-Test URLs. Browser smoke tests in the sample workspace reached all 19 legacy pages and all six Billing leaves. They also exercised invoice notification navigation, draft purchase order navigation, desktop and mobile disclosure behavior, both locales, and the viewer's Self-Test access-denied screen. The nested workflows above were mapped from source. The browser smoke tests did not submit each workflow.
- Stage B browser smoke tests verified the six distinct views and titles, the GST B2B and Tally ledger mapping tabs, customer history, and a notification jump from GST to the referenced invoice. The invoice-status filter returned after clearing the reference. Rapid sidebar changes made zero write requests in the sample workspace. Role restrictions, Tamil titles, and the tablet and phone drawer also passed.
