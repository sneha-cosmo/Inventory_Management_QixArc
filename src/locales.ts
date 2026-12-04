export type Language = 'en' | 'ta';

export const LOCALES = {
  en: {
    // Navigation
    dashboard: "Dashboard",
    analytics: "Analytics",
    itemMaster: "Item Master",
    warehouses: "Warehouses",
    branchSync: "Branch Sync & Transfer",
    adjustments: "Adjustments",
    batchTracking: "Batch Tracking",
    deadDamagedStock: "Dead & Damaged Stock",
    purchasePo: "Purchase (PO)",
    salesOrders: "Sales Orders",
    billingPayments: "Billing & Payments",
    planning: "Planning",
    consumption: "Consumption",
    staffPermissions: "Staff Permissions",
    auditLogs: "Audit Logs",
    systemStatus: "System Status",
    liveMonitoring: "Live Monitoring",

    // Headers
    dashboardOverview: "Dashboard Overview",
    productPlanning: "Product Planning",
    actualConsumption: "Actual Consumption",
    itemMasterList: "Item Master List",
    analyticsReports: "Analytics & Reports",
    warehouseManagement: "Warehouse Management",
    inventoryAdjustments: "Inventory Adjustments",
    batchExpiryTracking: "Batch & Expiry Tracking",
    purchaseOrders: "Purchase Orders (PO)",
    staffRolePermissions: "Staff & Role Permissions",
    systemAuditLogs: "System Audit Logs",
    deadStockDamagedGoods: "Dead Stock & Damaged Goods Tracking",

    // Descriptions
    realTimeMonitoring: "Real-time monitoring of stock and production costs.",
    enterPlannedItems: "Enter planned items and rates for production orders.",
    recordActualQuantities: "Record actual quantities and rates for planned orders.",
    manageYourItem: "Manage your item master, SKUs, and categories.",
    detailedBreakdownOfCost: "Detailed breakdown of cost variances and performance.",
    trackStockAcross: "Track stock across multiple locations and warehouses.",
    recordStockCorrections: "Record stock corrections, damages, and returns.",
    monitorBatchNumbers: "Monitor batch numbers and product expiry dates.",
    manageSuppliers: "Manage suppliers and track purchase orders.",
    trackSalesOrders: "Track sales orders, invoices, and delivery status.",
    manageInvoices: "Manage invoices, payments, and customer accounts.",
    configurePermissions: "Configure permissions, assign security clearance levels, and administer staff.",
    reviewAllSystem: "Review all system changes and user actions.",
    agedObsoleteStock: "Aged obsolete stock auditing, monthly carry costs, and damaged quarantine logs.",

    // Dashboard Cards
    totalPlannedCost: "Total Planned Cost",
    totalActualCost: "Total Actual Cost",
    totalVariance: "Total Variance",
    manufacturingEfficiency: "Mfg Efficiency",
    totalSalesRevenue: "Total Sales Revenue",
    materialsSourced: "Materials Sourced",
    netOperatingProfit: "Net Operating Profit",
    operatingMargin: "Operating Margin",
    costSavingsOpportunities: "Cost Savings & Optimization Opportunities",
    aiForecastingHighlight: "AI Forecasting Highlight:",
    optimizedRunRateRecommendation: "Optimized production run rates are recommended.",
    activeItemsLowStock: "Active items with low stock warning thresholds.",
    reorderAlerts: "Reorder Alerts",
    safetyBreaches: "Safety Breaches",
    urgentActionItems: "Urgent Action Items",
    varianceDivergence: "Variance & Cost Divergence",
    overallProductionVariance: "Overall Production Variance",
    profitAndLossSummary: "Profit & Loss Account Ledger Balance Summary",
    costVarianceByProduct: "Cost Variance by Product Family",
    quickActions: "Quick Workspace Actions",
    triggerSmartSync: "Trigger Multi-Branch Sync",
    simulateStaffAudit: "Simulate Staff Login & Audit Activity",
    generateGstEWay: "Generate GST E-Way Bill Voucher",
    recalculateFifoValues: "Recalculate FIFO Inventory Asset Value",

    // Buttons / Status
    viewDetails: "View Details",
    statusLive: "LIVE",
    roleLabel: "Clearance Level",
    languageToggle: "Language (மொழி)",
    activeTabLabel: "Active Department",
    backToDashboard: "Back to Dashboard",
    exportData: "Export Report Data",
    
    // Bulk Import
    bulkImport: "Bulk Import",
    import: "Import",
    bulkImportTitle: "Bulk Import Inventory Items",
    bulkImportDesc: "Upload a CSV or Excel file to add or update inventory items in bulk.",
    stepUpload: "1. Upload File",
    stepMap: "2. Map Columns",
    stepReview: "3. Review & Validate",
    stepDone: "4. Import Summary",
    dragAndDrop: "Drag and drop your CSV or Excel file here, or click to browse",
    fileLimits: "Supported formats: .csv, .xlsx, .xls (Max 5,000 rows & 5 MB)",
    downloadTemplate: "Download CSV Template",
    duplicatePolicy: "Duplicate Policy",
    skipDuplicates: "Skip duplicates (Default)",
    updateExisting: "Update existing items",
    rejectFile: "Reject whole file",
    createMissing: "Create missing categories & warehouses automatically",
    importMode: "Import Mode",
    importValidOnly: "Import valid rows only",
    allOrNothing: "All or nothing (Strict)",
    downloadErrorsCsv: "Download Errors CSV",
    permissionDeniedImport: "Only Admin and Inventory Manager clearance can access Bulk Import.",

    // Batch Import
    importBatches: "Import Batches",
    bulkImportBatchesTitle: "Bulk Import Batches & Expiry Dates",
    bulkImportBatchesDesc: "Upload a CSV or Excel file to register multiple product batches and expiry dates.",
    addQuantityExisting: "Add quantity to existing batch",
    stockReconciliation: "Stock Reconciliation & Parity",
    reconciliationDesc: "Verify item stock vs total batch quantities to prevent variance.",
    existingBatchesQty: "Existing Batches",
    importedBatchesQty: "Imported Batches",
    resultingBatchesQty: "Resulting Batches",
    resultingItemStock: "Resulting Item Stock",
    permissionDeniedBatchImport: "Only Admin and Inventory Manager clearance can access Batch Import.",

    // Notification Center
    notifications: "Notifications",
    notificationCenter: "Notification Center",
    notificationSettings: "Notification Settings",
    markAllAsRead: "Mark all as read",
    markAsRead: "Mark as read",
    markAsUnread: "Mark as unread",
    dismiss: "Dismiss",
    snooze: "Snooze",
    snooze1Day: "Snooze 1 Day",
    snooze7Days: "Snooze 7 Days",
    noNotifications: "No notifications need attention",
    allCaughtUp: "All systems healthy! No pending low-stock, expiry, or invoice issues.",
    tabAll: "All",
    tabStock: "Stock",
    tabExpiry: "Expiry",
    tabFinance: "Finance",
    reorderNow: "Reorder Now",
    viewItem: "View Item",
    viewBatch: "View Batch",
    viewInvoice: "View Invoice",
    trackTransfer: "Track Transfer",
    nearExpiryDaysLabel: "Near Expiry Alert Threshold (Days)",
    criticalExpiryDaysLabel: "Critical Expiry Alert Threshold (Days)",
    stuckTransferDaysLabel: "Stuck in Transit Alert Threshold (Days)",
    enableAlertTypes: "Enabled Alert Channels",
    saveSettings: "Save Preferences",
    settingsUpdatedAudit: "Notification parameters updated",
    permissionDeniedSettings: "Only Admin and Inventory Manager can modify notification parameters.",
    cancel: "Cancel",

    // GST & Accounting Disclaimers
    gstr1Structure: "GSTR-1 STRUCTURE",
    notCertifiedNotice: "Self-calculation tool - not certified for official filing",
    tallyXmlExportSimulated: "TALLY XML EXPORT (SIMULATED)",
    einvoiceSimulatedBadge: "SIMULATED IRN (LOCAL SHA-256)",
    einvoiceNotSignedLabel: "SIMULATED — NOT NIC SIGNED",
    einvoiceReadinessTitle: "E-Invoice (IRN) Readiness — Simulation",
    simulateEinvoiceIrn: "Simulate E-Invoice IRN",
    downloadNicJsonDraft: "Download NIC v1.1 JSON (Draft)",

    // Document Actions & Export Controls
    downloadPdf: "Download PDF",
    generatingPdf: "Generating PDF...",
    printDocument: "Print",
    moreActions: "More actions",
    openPrintablePage: "Open printable page",
    exportDraft: "Export draft",
    simulationSidecar: "Simulation Sidecar",
    printUnavailableInPreview: "Printing is unavailable in this embedded preview",
    printBlockedToast: "Printing is blocked in this embedded preview.",
    draftInvoiceShortDisclaimer: "Draft invoice. Self-calculation tool, not certified for filing.",
    draftChallanShortDisclaimer: "Draft challan. Self-calculation tool, not certified for filing.",
    sandboxEwbShortDisclaimer: "Sandbox E-Way Bill. Simulated preview, not certified for filing.",
    customerStatementShortDisclaimer: "Customer statement preview. Not a certified statutory ledger.",
    downloadStatementTxt: "Download statement (.txt)",
    closeDialog: "Close",

    // Draft PO from Reorder Alert
    draftPoButton: "Create draft PO",
    draftPoTitle: "Create Draft Purchase Order",
    draftPoDescription: "Review suggested supplier, cover days, quantity, and rate before saving a draft PO.",
    draftPoSupplier: "Supplier",
    draftPoChooseSupplier: "-- Choose a supplier --",
    draftPoCoverDays: "Extra days of cover",
    draftPoQuantity: "Quantity",
    draftPoRate: "Rate (₹)",
    draftPoCreate: "Create draft PO",
    draftPoCurrentStock: "Current stock",
    draftPoReorderLevel: "Reorder level",
    draftPoOnOrder: "On-order quantity",
    draftPoEstimatedTotal: "Estimated total",
    draftPoBlockedDraftExists: "A draft PO already exists for this item.",
    draftPoBlockedCoveredByOpenPo: "Open purchase orders already cover the reorder need.",
    draftPoBlockedNotBelowReorder: "Item stock is currently above its reorder level.",
    draftPoCreated: "Draft PO created",

    // Shared Toast System
    'toast.badge.simulation': "Simulation",
    'toast.dismiss': "Dismiss notification",
    'toast.draftPo.created': "Draft PO created: {poId}",

    // Split & Merge Table POS Toasts
    'toast.splitMerge.occupyFirst': "Occupy the table with a customer first before adding items to the bill.",
    'toast.splitMerge.invalidQtyRate': "Enter valid positive quantities and pricing rates.",
    'toast.splitMerge.chooseDistinctTables': "Choose both a source table and a destination table to combine.",
    'toast.splitMerge.sameTable': "Source and destination tables must be different.",
    'toast.splitMerge.noActiveLines': "Source table has no active order lines to combine.",
    'toast.splitMerge.invalidSplitCount': "Split count must be between 2 and 10 shares.",
    'toast.splitMerge.equalSplitSuccess': "Split bill into {count} equal unpaid invoices in the Billing ledger.",
    'toast.splitMerge.noItemsAllocated': "Select more than 0 items to move into the split bill.",
    'toast.splitMerge.noFreeTable': "Splitting items requires at least one free table to hold the new split bill. Release or check out another table first.",
    'toast.splitMerge.itemizedSplitSuccess': "Split items moved from {source} to {target}.",
    'toast.splitMerge.noItemsToCheckout': "Selected table has no items to check out.",
    'toast.splitMerge.checkoutSuccess': "Created paid POS invoice {invoiceId} for {customerName} and cleared the table.",

    // Branch Sync & Stock Transfer Toasts
    'toast.branchSync.syncAllComplete': "In-memory multi-branch sync recorded in this browser session (no remote server call).",
    'toast.branchSync.syncSingleComplete': "In-memory branch sync recorded for {warehouseName} in this browser session (no external API call).",
    'toast.branchSync.warehouseAdded': "Warehouse node added to this local browser session.",
    'toast.branchSync.invalidTransferDetails': "Choose an item, source and destination warehouses, and a positive quantity.",
    'toast.branchSync.sameBranch': "Source and destination branches must be different.",
    'toast.branchSync.insufficientStock': "Insufficient stock: {itemName} has {available} {unit} available at {warehouseName}; cannot transfer {requested}.",
    'toast.branchSync.transferInitiated': "Stock transfer {trackingNumber} created in Pending status. Select Dispatch to release cargo.",
    'toast.branchSync.statutoryEwbWarning': "Statutory Transit Warning: Transfer {trackingNumber} requires an active E-Way Bill under Rule 138, but none has been generated. Dispatch is proceeding.",

    // Dead Stock & Damaged Goods Toasts
    'toast.deadStock.scrapped': "Dead stock written off: {qty} {unit} of {itemName} deducted via adjustment and item stock updated.",
    'toast.deadStock.returnedToSupplier': "Supplier return recorded: {qty} {unit} deducted (estimated value ₹{amount}). No credit note is issued automatically.",
    'toast.deadStock.clearanceLogged': "Clearance discount note logged for {itemName} in adjustments. Stock quantity stays unchanged until a sales order is created.",
    'toast.deadStock.dispositionUpdated': "Damage disposition updated to {disposition}.",
    'toast.deadStock.dispositionFallback': "Selected disposition {disposition}, but no update handler is connected so no record was changed.",
    'toast.deadStock.exceedsStock': "Blocked: Damaged quantity ({qty}) exceeds available stock ({available} {unit}) in Item Master.",
    'toast.deadStock.damageRecorded': "Damage report recorded for {qty} {unit} ({disposition}); stock level adjusted.",

    // Production Consumption Toasts
    'toast.consumption.orderNotFound': "Order ID not found. Please check and try again.",
    'toast.consumption.alreadyCompleted': "This order is already completed.",
    'toast.consumption.itemNotFound': "Item \"{itemName}\" not found in Order {orderId}.",
    'toast.consumption.recorded': "Consumption recorded and order completed.",

    // E-Way Bill Toasts
    'toast.ewayBill.notReady': "Cannot generate E-Way Bill:",
    'toast.ewayBill.generateFailed': "E-Way Bill generation failed: {reason}",
    'toast.ewayBill.vehicleUpdateFailed': "Vehicle update failed: {reason}",
    'toast.ewayBill.cancelFailed': "E-Way Bill cancellation failed: {reason}",

    // Inventory Store Validation Toasts
    'toast.store.adjustmentReasonRequired': "A reason is required for an inventory adjustment.",
    'toast.store.adjustmentNegativeStock': "Adjustment rejected: stock cannot go negative. Current stock is {currentStock}; cannot reduce by {reduction}.",
    'toast.store.saleExceedsStock': "Cannot complete sale: {error} for {itemName}. Stock cannot go negative.",
    'toast.store.invoiceOutdatedGst': "Cannot create invoice: review and update outdated item GST rates first.",

    // Staff & Role Management Toasts
    'toast.staff.bulkResetComplete': "Reset default permission templates for all {role} staff profiles.",
    'toast.staff.cannotDecommissionAdmin': "Cannot decommission the primary Master Administrator profile.",
    'toast.staff.simulationUserSwitched': "Workspace role preview switched to {staffName}. Switch tabs to inspect allowed actions.",

    // Sales Order Toasts
    'toast.sales.saleBlocked': "Sale blocked: {error} (Available: {available} {unit}). Stock cannot go negative.",
    'toast.sales.statutoryEwbWarning': "Statutory Dispatch Warning: Consignment value (₹{amount}) requires an active E-Way Bill under Rule 138, but none has been generated. Marking order as Shipped.",

    // Production Planning Toasts
    'toast.planning.itemNameRequired': "Please enter an item name.",
    'toast.planning.planCreated': "Production plan created successfully.",

    // Production & Reorder History Toasts
    'toast.productionHistory.invalidQuantitiesRates': "Enter valid positive numbers for quantities and rates.",
    'toast.productionHistory.invalidNumericalValues': "Enter valid non-negative numerical values (reorder level must be greater than 0).",

    // Purchase Order Toasts
    'toast.purchase.invalidReceiveQty': "Enter a valid received quantity greater than 0.",

    // Batch Tracking Toasts
    'toast.batches.permissionDenied': "Only Admin and Inventory Manager can manage batch lots.",

    // Tally Sync Toasts
    'toast.tally.bulkSyncComplete': "Simulated bulk sync recorded for {count} voucher(s) in this local session (no live Tally server call). Use XML download for offline import."
  },
  ta: {
    // Navigation
    dashboard: "டாஷ்போர்டு",
    analytics: "பகுப்பாய்வு",
    itemMaster: "பொருள் விவரம்",
    warehouses: "கிடங்கு மேலாண்மை",
    branchSync: "கிளை ஒத்திசைவு & பரிமாற்றம்",
    adjustments: "சரக்கு சரிசெய்தல்",
    batchTracking: "தொகுதி கண்காணிப்பு",
    deadDamagedStock: "பயன்படாத & சேதமடைந்த சரக்கு",
    purchasePo: "கொள்முதல் ஆணை (PO)",
    salesOrders: "விற்பனை ஆணைகள்",
    billingPayments: "கட்டணங்கள் & செலுத்துகைகள்",
    planning: "திட்டமிடல்",
    consumption: "பயன்பாட்டு அளவு",
    staffPermissions: "ஊழியர் அனுமதிகள்",
    auditLogs: "தணிக்கை பதிவுகள்",
    systemStatus: "கணினி நிலை",
    liveMonitoring: "நேரடி கண்காணிப்பு",

    // Headers
    dashboardOverview: "டாஷ்போர்டு மேலோட்டம்",
    productPlanning: "தயாரிப்பு திட்டமிடல்",
    actualConsumption: "உண்மையான பயன்பாட்டு விபரம்",
    itemMasterList: "முதன்மை பொருள் பட்டியல்",
    analyticsReports: "பகுப்பாய்வு & அறிக்கைகள்",
    warehouseManagement: "கிடங்கு மேலாண்மை",
    inventoryAdjustments: "சரக்கு சரிசெய்தல்கள்",
    batchExpiryTracking: "தொகுதி & காலாவதி கண்காணிப்பு",
    purchaseOrders: "கொள்முதல் ஆணைகள் (PO)",
    staffRolePermissions: "ஊழியர் மற்றும் பாத்திர அனுமதிகள்",
    systemAuditLogs: "கணினி தணிக்கை பதிவுகள்",
    deadStockDamagedGoods: "பயன்படாத சரக்கு & சேதமடைந்த பொருட்கள் கண்காணிப்பு",

    // Descriptions
    realTimeMonitoring: "பங்கு மற்றும் உற்பத்திச் செலவுகளின் நிகழ்நேர கண்காணிப்பு.",
    enterPlannedItems: "தயாரிப்பு ஆணைகளுக்கான திட்டமிடப்பட்ட பொருட்கள் மற்றும் விலைகளை உள்ளிடவும்.",
    recordActualQuantities: "திட்டமிடப்பட்ட ஆர்டர்களுக்கான உண்மையான அளவுகள் மற்றும் விகிதங்களை பதிவு செய்யவும்.",
    manageYourItem: "உங்கள் முதன்மை பொருட்கள், பார்கோடுகள் மற்றும் வகைகளை நிர்வகிக்கவும்.",
    detailedBreakdownOfCost: "செலவு வேறுபாடுகள் மற்றும் செயல்திறனின் விரிவான பகுப்பாய்வு.",
    trackStockAcross: "பல இடங்கள் மற்றும் கிடங்குகளில் பங்கை கண்காணிக்கவும்.",
    recordStockCorrections: "சரக்கு திருத்தங்கள், சேதங்கள் மற்றும் வருவாய்களை பதிவு செய்யவும்.",
    monitorBatchNumbers: "தொகுதி எண்கள் மற்றும் தயாரிப்பு காலாவதி தேதிகளை கண்காணிக்கவும்.",
    manageSuppliers: "வழங்குநர்களை நிர்வகிக்கவும் மற்றும் கொள்முதல் ஆர்டர்களைக் கண்காணிக்கவும்.",
    trackSalesOrders: "விற்பனை ஆணைகள், விலைப்பட்டியல்கள் மற்றும் விநியோக நிலையை கண்காணிக்கவும்.",
    manageInvoices: "விலைப்பட்டியல்கள், செலுத்துகைகள் மற்றும் வாடிக்கையாளர் கணக்குகளை நிர்வகிக்கவும்.",
    configurePermissions: "அனுமதிகளை உள்ளமைக்கவும், பாதுகாப்பு அனுமதிகளை ஒதுக்கவும் மற்றும் ஊழியர்களை நிர்வகிக்கவும்.",
    reviewAllSystem: "அனைத்து கணினி மாற்றங்களையும் பயனர் செயல்களையும் மதிப்பாய்வு செய்யவும்.",
    agedObsoleteStock: "பழைய காலாவதியான பங்கு தணிக்கை, மாதாந்திர பராமரிப்பு செலவுகள் மற்றும் சேதமடைந்த பொருட்கள் பதிவுகள்.",

    // Dashboard Cards
    totalPlannedCost: "மொத்த திட்டமிடப்பட்ட செலவு",
    totalActualCost: "மொத்த உண்மையான செலவு",
    totalVariance: "மொத்த செலவு வேறுபாடு",
    manufacturingEfficiency: "உற்பத்தி திறன்",
    totalSalesRevenue: "மொத்த விற்பனை வருவாய்",
    materialsSourced: "பெறப்பட்ட மூலப்பொருட்கள்",
    netOperatingProfit: "நிகர இயக்க லாபம்",
    operatingMargin: "இயக்க விளிம்பு",
    costSavingsOpportunities: "செலவு சேமிப்பு & மேம்படுத்தல் வாய்ப்புகள்",
    aiForecastingHighlight: "AI கணிப்பு சிறப்பம்சம்:",
    optimizedRunRateRecommendation: "உகந்த உற்பத்தி விகிதங்கள் பரிந்துரைக்கப்படுகின்றன.",
    activeItemsLowStock: "குறைந்த பங்கு எச்சரிக்கை வரம்புகளைக் கொண்ட பொருட்கள்.",
    reorderAlerts: "மறுஆர்டர் எச்சரிக்கைகள்",
    safetyBreaches: "பாதுகாப்பு வரம்பு மீறல்கள்",
    urgentActionItems: "உடனடி நடவடிக்கை தேவைப்படும் பொருட்கள்",
    varianceDivergence: "செலவு மாறுபாடு & விலகல்",
    overallProductionVariance: "ஒட்டுமொத்த உற்பத்தி மாறுபாடு",
    profitAndLossSummary: "லாப நஷ்ட கணக்கு லெட்ஜர் இருப்பு சுருக்கம்",
    costVarianceByProduct: "தயாரிப்பு குடும்பத்தின்படி செலவு மாறுபாடு",
    quickActions: "விரைவான பணியிட நடவடிக்கைகள்",
    triggerSmartSync: "கிளைகளின் ஒத்திசைவை இயக்கு",
    simulateStaffAudit: "ஊழியர் தணிக்கை செயல்பாட்டை உருவகப்படுத்து",
    generateGstEWay: "ஜிஎஸ்டி மின்-வழி சீட்டு உருவாக்கு",
    recalculateFifoValues: "FIFO சரக்கு சொத்து மதிப்பை மீண்டும் கணக்கிடு",

    // Buttons / Status
    viewDetails: "விவரங்களைக் காண்க",
    statusLive: "நேரடி",
    roleLabel: "பாதுகாப்பு நிலை",
    languageToggle: "மொழி (Language)",
    activeTabLabel: "செயலில் உள்ள துறை",
    backToDashboard: "டாஷ்போர்டுக்கு திரும்பு",
    exportData: "அறிக்கை தரவை ஏற்றுமதி செய்",
    
    // Bulk Import
    bulkImport: "மொத்த இறக்குமதி",
    import: "இறக்குமதி",
    bulkImportTitle: "சரக்குப் பொருட்களை மொத்தமாக இறக்குமதி செய்",
    bulkImportDesc: "பொருட்களை மொத்தமாக சேர்க்க அல்லது புதுப்பிக்க CSV அல்லது Excel கோப்பைப் பதிவேற்றவும்.",
    stepUpload: "1. கோப்பு பதிவேற்றம்",
    stepMap: "2. நெடுவரிசை பொருத்தம்",
    stepReview: "3. சரிபார்த்தல் & மதிப்பாய்வு",
    stepDone: "4. இறக்குமதி சுருக்கம்",
    dragAndDrop: "உங்கள் CSV அல்லது Excel கோப்பை இங்கே இழுத்து விடவும், அல்லது உலாவ கிளிக் செய்யவும்",
    fileLimits: "ஆதரிக்கப்படும் வடிவங்கள்: .csv, .xlsx, .xls (அதிகபட்சம் 5,000 வரிகள் & 5 MB)",
    downloadTemplate: "மாதிரி CSV பதிவிறக்கு",
    duplicatePolicy: "நகல் கொள்கை",
    skipDuplicates: "நகல்களைத் தவிர்க்கவும் (இயல்பு)",
    updateExisting: "ஏற்கனவே உள்ள பொருட்களைப் புதுப்பிக்கவும்",
    rejectFile: "முழு கோப்பையும் நிராகரிக்கவும்",
    createMissing: "விடுபட்ட வகைகள் & கிடங்குகளை தானாக உருவாக்கவும்",
    importMode: "இறக்குமதி முறை",
    importValidOnly: "செல்லுபடியாகும் வரிகளை மட்டும் இறக்குமதி செய்",
    allOrNothing: "அனைத்தும் அல்லது எதுவும் இல்லை (கடுமையானது)",
    downloadErrorsCsv: "பிழைகள் CSV ஐப் பதிவிறக்கு",
    permissionDeniedImport: "நிர்வாகி மற்றும் சரக்கு மேலாளர் மட்டுமே மொத்த இறக்குமதியை அணுக முடியும்.",

    // Batch Import
    importBatches: "தொகுதிகள் இறக்குமதி",
    bulkImportBatchesTitle: "தொகுதிகள் & காலாவதி தேதிகளை மொத்தமாக இறக்குமதி செய்",
    bulkImportBatchesDesc: "பல தயாரிப்பு தொகுதிகள் மற்றும் காலாவதி தேதிகளை பதிவு செய்ய CSV அல்லது Excel கோப்பைப் பதிவேற்றவும்.",
    addQuantityExisting: "ஏற்கனவே உள்ள தொகுதியில் அளவைச் சேர்க்கவும்",
    stockReconciliation: "சரக்கு சரிசெய்தல் ஒப்பீடு",
    reconciliationDesc: "மாறுபாட்டைத் தவிர்க்க பொருள் இருப்பு மற்றும் மொத்த தொகுதி அளவுகளைச் சரிபார்க்கவும்.",
    existingBatchesQty: "தற்போதைய தொகுதிகள்",
    importedBatchesQty: "இறக்குமதி செய்யப்படும் தொகுதிகள்",
    resultingBatchesQty: "முடிவுற்ற தொகுதிகள்",
    resultingItemStock: "முடிவுற்ற பொருள் இருப்பு",
    permissionDeniedBatchImport: "நிர்வாகி மற்றும் சரக்கு மேலாளர் மட்டுமே தொகுதிகள் இறக்குமதியை அணுக முடியும்.",

    // Notification Center
    notifications: "அறிவிப்புகள்",
    notificationCenter: "அறிவிப்பு மையம்",
    notificationSettings: "அறிவிப்பு அமைப்புகள்",
    markAllAsRead: "அனைத்தையும் படித்ததாகக் குறி",
    markAsRead: "படித்ததாகக் குறி",
    markAsUnread: "படிக்காததாகக் குறி",
    dismiss: "நீக்கு",
    snooze: "தள்ளிவை",
    snooze1Day: "1 நாள் தள்ளிவை",
    snooze7Days: "7 நாட்கள் தள்ளிவை",
    noNotifications: "கவனத்திற்குரிய அறிவிப்புகள் எதுவும் இல்லை",
    allCaughtUp: "அனைத்தும் சீராக உள்ளன! குறைந்த இருப்பு, காலாவதி அல்லது பில் சிக்கல்கள் இல்லை.",
    tabAll: "அனைத்தும்",
    tabStock: "சரக்கு இருப்பு",
    tabExpiry: "காலாவதி",
    tabFinance: "நிதி & பில்கள்",
    reorderNow: "மீண்டும் ஆர்டர் செய்",
    viewItem: "பொருளைப் பார்",
    viewBatch: "தொகுதியைப் பார்",
    viewInvoice: "பில்லைப் பார்",
    trackTransfer: "பரிமாற்றத்தைக் காண்க",
    nearExpiryDaysLabel: "விரைவில் காலாவதி வரம்பு (நாட்கள்)",
    criticalExpiryDaysLabel: "அவசர காலாவதி எச்சரிக்கை வரம்பு (நாட்கள்)",
    stuckTransferDaysLabel: "பரிமாற்ற தாமத எச்சரிக்கை வரம்பு (நாட்கள்)",
    enableAlertTypes: "இயக்கப்பட்ட எச்சரிக்கை வகைகள்",
    saveSettings: "அமைப்புகளைச் சேமிக்கவும்",
    settingsUpdatedAudit: "அறிவிப்பு அமைப்புகள் புதுப்பிக்கப்பட்டன",
    permissionDeniedSettings: "நிர்வாகி மற்றும் சரக்கு மேலாளர் மட்டுமே அறிவிப்பு அமைப்புகளை மாற்ற முடியும்.",
    cancel: "ரத்து செய்",

    // GST & Accounting Disclaimers
    gstr1Structure: "GSTR-1 அமைப்பு",
    notCertifiedNotice: "சுய கணக்கீட்டு கருவி - அதிகாரப்பூர்வ தாக்கலுக்கு சான்றளிக்கப்படவில்லை",
    tallyXmlExportSimulated: "TALLY XML ஏற்றுமதி (மாதிரி)",
    einvoiceSimulatedBadge: "மாதிரி IRN (உள்ளூர் SHA-256)",
    einvoiceNotSignedLabel: "மாதிரி — NIC கையொப்பம் இல்லை",
    einvoiceReadinessTitle: "மின்னணு விலைப்பட்டியல் (IRN) தயார்நிலை — மாதிரி",
    simulateEinvoiceIrn: "மாதிரி E-Invoice IRN உருவாக்கு",
    downloadNicJsonDraft: "NIC v1.1 JSON பதிவிறக்கு (வரைவு)",

    // Document Actions & Export Controls
    downloadPdf: "PDF பதிவிறக்கு",
    generatingPdf: "PDF உருவாக்குகிறது...",
    printDocument: "அச்சிடு",
    moreActions: "மேலும் செயல்கள்",
    openPrintablePage: "அச்சிடத்தக்க பக்கத்தைத் திற",
    exportDraft: "வரைவை ஏற்றுமதி செய்",
    simulationSidecar: "மாதிரி துணை கோப்பு",
    printUnavailableInPreview: "இந்த உட்பொதிக்கப்பட்ட முன்னோட்டத்தில் அச்சிடுதல் கிடைக்கவில்லை",
    printBlockedToast: "இந்த உட்பொதிக்கப்பட்ட முன்னோட்டத்தில் அச்சிடுதல் தடுக்கப்பட்டுள்ளது.",
    draftInvoiceShortDisclaimer: "வரைவு விலைப்பட்டியல். சுய கணக்கீட்டு கருவி, தாக்கலுக்கு சான்றளிக்கப்படவில்லை.",
    draftChallanShortDisclaimer: "வரைவு சலான். சுய கணக்கீட்டு கருவி, தாக்கலுக்கு சான்றளிக்கப்படவில்லை.",
    sandboxEwbShortDisclaimer: "மாதிரி மின்-வழி சீட்டு. சோதனை முன்னோட்டம், தாக்கலுக்கு சான்றளிக்கப்படவில்லை.",
    customerStatementShortDisclaimer: "வாடிக்கையாளர் அறிக்கை முன்னோட்டம். சான்றளிக்கப்பட்ட சட்டப்பூர்வ கணக்கேடு அல்ல.",
    downloadStatementTxt: "அறிக்கையைப் பதிவிறக்கு (.txt)",
    closeDialog: "மூடு",

    // Draft PO from Reorder Alert
    draftPoButton: "வரைவு கொள்முதல் ஆணையை உருவாக்கு",
    draftPoTitle: "வரைவு கொள்முதல் ஆணையை உருவாக்கு",
    draftPoDescription: "வரைவு கொள்முதல் ஆணையைச் சேமிப்பதற்கு முன் பரிந்துரைக்கப்பட்ட வழங்குநர், இருப்பு நாட்கள், அளவு மற்றும் விலையைச் சரிபார்க்கவும்.",
    draftPoSupplier: "வழங்குநர்",
    draftPoChooseSupplier: "-- வழங்குநரைத் தேர்ந்தெடுக்கவும் --",
    draftPoCoverDays: "கூடுதல் இருப்பு நாட்கள்",
    draftPoQuantity: "அளவு",
    draftPoRate: "விலை (₹)",
    draftPoCreate: "வரைவு PO உருவாக்கு",
    draftPoCurrentStock: "தற்போதைய இருப்பு",
    draftPoReorderLevel: "மறுஆர்டர் வரம்பு",
    draftPoOnOrder: "ஆர்டரில் உள்ள அளவு",
    draftPoEstimatedTotal: "மதிப்பிடப்பட்ட மொத்தம்",
    draftPoBlockedDraftExists: "இந்த பொருளுக்கு ஏற்கனவே வரைவு கொள்முதல் ஆணை உள்ளது.",
    draftPoBlockedCoveredByOpenPo: "திறந்த கொள்முதல் ஆணைகள் ஏற்கனவே மறுஆர்டர் தேவையை பூர்த்தி செய்கின்றன.",
    draftPoBlockedNotBelowReorder: "பொருளின் இருப்பு தற்போது மறுஆர்டர் வரம்பிற்கு மேலாக உள்ளது.",
    draftPoCreated: "வரைவு கொள்முதல் ஆணை உருவாக்கப்பட்டது",

    // Shared Toast System
    'toast.badge.simulation': "மாதிரி",
    'toast.dismiss': "அறிவிப்பை மூடு",
    'toast.draftPo.created': "வரைவு கொள்முதல் ஆணை உருவாக்கப்பட்டது: {poId}",

    // Split & Merge Table POS Toasts
    'toast.splitMerge.occupyFirst': "பில் உருவாக்கும் முன் முதலில் வாடிக்கையாளருக்கு மேசையை ஒதுக்கவும்.",
    'toast.splitMerge.invalidQtyRate': "செல்லுபடியாகும் நேர்மறை அளவுகள் மற்றும் விலைகளை உள்ளிடவும்.",
    'toast.splitMerge.chooseDistinctTables': "இணைக்க மூல மேசை மற்றும் இலக்கு மேசை இரண்டையும் தேர்ந்தெடுக்கவும்.",
    'toast.splitMerge.sameTable': "மூல மேசையும் இலக்கு மேசையும் வெவ்வேறாக இருக்க வேண்டும்.",
    'toast.splitMerge.noActiveLines': "மூல மேசையில் இணைப்பதற்கு செயலில் உள்ள ஆர்டர் உருப்படிகள் இல்லை.",
    'toast.splitMerge.invalidSplitCount': "பிரிப்பு எண்ணிக்கை 2 முதல் 10 பங்குகளுக்குள் இருக்க வேண்டும்.",
    'toast.splitMerge.equalSplitSuccess': "பில் {count} சமமான செலுத்தப்படாத விலைப்பட்டியல்களாக கட்டணப் பதிவேட்டில் பிரிக்கப்பட்டது.",
    'toast.splitMerge.noItemsAllocated': "பிரிக்கப்பட்ட பில்லிற்கு மாற்ற 0-க்கு மேல் பொருட்களைத் தேர்ந்தெடுக்கவும்.",
    'toast.splitMerge.noFreeTable': "பொருட்களைப் பிரிக்க குறைந்தது ஒரு காலியான மேசை தேவை. முதலில் மற்றொரு மேசையை விடுவிக்கவும் அல்லது பில் முடிக்கவும்.",
    'toast.splitMerge.itemizedSplitSuccess': "பிரிக்கப்பட்ட பொருட்கள் {source}-இலிருந்து {target}-க்கு மாற்றப்பட்டன.",
    'toast.splitMerge.noItemsToCheckout': "தேர்ந்தெடுக்கப்பட்ட மேசையில் பில் முடிக்க பொருட்கள் எதுவும் இல்லை.",
    'toast.splitMerge.checkoutSuccess': "{customerName}-க்காக செலுத்தப்பட்ட POS விலைப்பட்டியல் {invoiceId} உருவாக்கப்பட்டு மேசை விடுவிக்கப்பட்டது.",

    // Branch Sync & Stock Transfer Toasts
    'toast.branchSync.syncAllComplete': "இந்த உலாவி அமர்வில் பல-கிளை ஒத்திசைவு பதிவு செய்யப்பட்டது (தொலைநிலை சேவையக அழைப்பு இல்லை).",
    'toast.branchSync.syncSingleComplete': "{warehouseName}-க்கான கிளை ஒத்திசைவு இந்த உலாவி அமர்வில் பதிவு செய்யப்பட்டது (வெளிப்புற API அழைப்பு இல்லை).",
    'toast.branchSync.warehouseAdded': "கிடங்கு முனை இந்த உள்ளூர் உலாவி அமர்வில் சேர்க்கப்பட்டது.",
    'toast.branchSync.invalidTransferDetails': "பொருள், மூல மற்றும் இலக்கு கிடங்குகள், மேலும் நேர்மறை அளவைத் தேர்ந்தெடுக்கவும்.",
    'toast.branchSync.sameBranch': "மூல கிளையும் இலக்கு கிளையும் வெவ்வேறாக இருக்க வேண்டும்.",
    'toast.branchSync.insufficientStock': "போதிய இருப்பு இல்லை: {warehouseName}-இல் {itemName} {available} {unit} மட்டுமே உள்ளது; {requested} மாற்ற முடியாது.",
    'toast.branchSync.transferInitiated': "சரக்குப் பரிமாற்றம் {trackingNumber} நிலுவை நிலையில் உருவாக்கப்பட்டது. சரக்கை அனுப்ப அனுப்பு என்பதைத் தேர்ந்தெடுக்கவும்.",
    'toast.branchSync.statutoryEwbWarning': "சட்டப்பூர்வ போக்குவரத்து எச்சரிக்கை: பரிமாற்றம் {trackingNumber}-க்கு விதி 138-இன் கீழ் செயலில் உள்ள மின்-வழி சீட்டு தேவை, ஆனால் எதுவும் உருவாக்கப்படவில்லை. அனுப்புதல் தொடர்கிறது.",

    // Dead Stock & Damaged Goods Toasts
    'toast.deadStock.scrapped': "பயன்படாத சரக்கு கழிக்கப்பட்டது: {itemName}-இன் {qty} {unit} சரிசெய்தல் மூலம் குறைக்கப்பட்டு பொருள் இருப்பு புதுப்பிக்கப்பட்டது.",
    'toast.deadStock.returnedToSupplier': "வழங்குநர் திருப்பி அனுப்புதல் பதிவு செய்யப்பட்டது: {qty} {unit} கழிக்கப்பட்டது (மதிப்பிடப்பட்ட மதிப்பு ₹{amount}). கடன் குறிப்பு தானாக உருவாக்கப்படாது.",
    'toast.deadStock.clearanceLogged': "{itemName}-க்கான தள்ளுபடி விற்பனைக் குறிப்பு சரிசெய்தல்களில் பதிவு செய்யப்பட்டது. விற்பனை ஆணை உருவாக்கப்படும் வரை இருப்பு அளவு மாறாது.",
    'toast.deadStock.dispositionUpdated': "சேத நிலை {disposition} என புதுப்பிக்கப்பட்டது.",
    'toast.deadStock.dispositionFallback': "{disposition} நிலை தேர்ந்தெடுக்கப்பட்டது, ஆனால் புதுப்பிப்பு செயலி இணைக்கப்படாததால் பதிவு எதுவும் மாறவில்லை.",
    'toast.deadStock.exceedsStock': "தடுக்கப்பட்டது: சேதமடைந்த அளவு ({qty}) பொருள் பட்டியலில் உள்ள இருப்பை ({available} {unit}) விட அதிகமாக உள்ளது.",
    'toast.deadStock.damageRecorded': "{qty} {unit}-க்கான சேத அறிக்கை ({disposition}) பதிவு செய்யப்பட்டு சரக்கு இருப்பு சரிசெய்யப்பட்டது.",

    // Production Consumption Toasts
    'toast.consumption.orderNotFound': "ஆணை ஐடி கிடைக்கவில்லை. சரிபார்த்து மீண்டும் முயற்சிக்கவும்.",
    'toast.consumption.alreadyCompleted': "இந்த ஆணை ஏற்கனவே முடிவடைந்துள்ளது.",
    'toast.consumption.itemNotFound': "பொருள் \"{itemName}\" ஆணை {orderId}-இல் இல்லை.",
    'toast.consumption.recorded': "சரக்கு பயன்பாடு பதிவு செய்யப்பட்டு ஆணை முடிக்கப்பட்டது.",

    // E-Way Bill Toasts
    'toast.ewayBill.notReady': "மின்-வழி சீட்டு உருவாக்க முடியவில்லை:",
    'toast.ewayBill.generateFailed': "மின்-வழி சீட்டு உருவாக்கம் தோல்வியடைந்தது: {reason}",
    'toast.ewayBill.vehicleUpdateFailed': "வாகன விவரம் புதுப்பிப்பு தோல்வியடைந்தது: {reason}",
    'toast.ewayBill.cancelFailed': "மின்-வழி சீட்டு ரத்து தோல்வியடைந்தது: {reason}",

    // Inventory Store Validation Toasts
    'toast.store.adjustmentReasonRequired': "சரக்கு சரிசெய்தலுக்கு காரணம் கட்டாயம் தேவை.",
    'toast.store.adjustmentNegativeStock': "சரிசெய்தல் நிராகரிக்கப்பட்டது: இருப்பு எதிர்மறையாக மாற முடியாது. தற்போதைய இருப்பு {currentStock}; {reduction} குறைக்க முடியாது.",
    'toast.store.saleExceedsStock': "விற்பனையை முடிக்க முடியவில்லை: {itemName}-க்கு {error}. இருப்பு எதிர்மறையாக மாற முடியாது.",
    'toast.store.invoiceOutdatedGst': "விலைப்பட்டியல் உருவாக்க முடியவில்லை: காலாவதியான பொருள் GST விகிதங்களை முதலில் மதிப்பாய்வு செய்து புதுப்பிக்கவும்.",

    // Staff & Role Management Toasts
    'toast.staff.bulkResetComplete': "அனைத்து {role} ஊழியர் சுயவிவரங்களுக்கும் இயல்புநிலை அனுமதி வார்ப்புருக்கள் மீட்டமைக்கப்பட்டன.",
    'toast.staff.cannotDecommissionAdmin': "முதன்மை நிர்வாகி சுயவிவரத்தை நீக்க முடியாது.",
    'toast.staff.simulationUserSwitched': "பணியிட பாத்திர முன்னோட்டம் {staffName}-க்கு மாற்றப்பட்டது. அனுமதிக்கப்பட்ட செயல்களைச் சரிபார்க்க தாவல்களை மாற்றவும்.",

    // Sales Order Toasts
    'toast.sales.saleBlocked': "விற்பனை தடுக்கப்பட்டது: {error} (இருப்பு: {available} {unit}). இருப்பு எதிர்மறையாக மாற முடியாது.",
    'toast.sales.statutoryEwbWarning': "சட்டப்பூர்வ அனுப்புதல் எச்சரிக்கை: சரக்கு மதிப்பு (₹{amount}) விதி 138-இன் கீழ் செயலில் உள்ள மின்-வழி சீட்டைக் கோருகிறது, ஆனால் எதுவும் உருவாக்கப்படவில்லை. ஆணை அனுப்பப்பட்டதாகக் குறிக்கப்படுகிறது.",

    // Production Planning Toasts
    'toast.planning.itemNameRequired': "தயாரிப்பு பெயரை உள்ளிடவும்.",
    'toast.planning.planCreated': "தயாரிப்பு திட்டம் வெற்றிகரமாக உருவாக்கப்பட்டது.",

    // Production & Reorder History Toasts
    'toast.productionHistory.invalidQuantitiesRates': "அளவுகள் மற்றும் விலைகளுக்கு செல்லுபடியாகும் நேர்மறை எண்களை உள்ளிடவும்.",
    'toast.productionHistory.invalidNumericalValues': "செல்லுபடியாகும் எதிர்மறையற்ற எண் மதிப்புகளை உள்ளிடவும் (மறுஆர்டர் வரம்பு 0-ஐ விட அதிகமாக இருக்க வேண்டும்).",

    // Purchase Order Toasts
    'toast.purchase.invalidReceiveQty': "0-ஐ விட அதிகமான செல்லுபடியாகும் பெறப்பட்ட அளவை உள்ளிடவும்.",

    // Batch Tracking Toasts
    'toast.batches.permissionDenied': "நிர்வாகி மற்றும் சரக்கு மேலாளர் மட்டுமே தொகுதிகளை நிர்வகிக்க முடியும்.",

    // Tally Sync Toasts
    'toast.tally.bulkSyncComplete': "இந்த உள்ளூர் அமர்வில் {count} வவுச்சர்(கள்) மாதிரி மொத்த ஒத்திசைவு பதிவு செய்யப்பட்டது (நேரடி Tally சேவையக அழைப்பு இல்லை). ஆஃப்லைன் இறக்குமதிக்கு XML பதிவிறக்கத்தைப் பயன்படுத்தவும்."
  }
};

export type LocaleKey = keyof typeof LOCALES.en;

export function formatLocaleMessage(
  language: Language,
  key: LocaleKey,
  params?: Record<string, string | number>
): string {
  const template = LOCALES[language][key] ?? LOCALES.en[key];
  if (!params) return template;
  return template.replace(/\{(\w+)\}/g, (_match, token: string) => {
    if (Object.prototype.hasOwnProperty.call(params, token)) {
      return String(params[token]);
    }
    return `{${token}}`;
  });
}

// Comprehensive English to Tamil phrase mapping database for inner components/tabs
const TAMIL_PHRASES: Record<string, string> = {
  // Common terms & buttons
  "bulk import": "மொத்த இறக்குமதி",
  "import": "இறக்குமதி",
  "import items": "பொருட்களை இறக்குமதி செய்",
  "import batches": "தொகுதிகள் இறக்குமதி",
  "batch number": "தொகுதி எண்",
  "manufacturing date": "உற்பத்தி தேதி",
  "expiry date": "காலாவதி தேதி",
  "mfg date": "உற்பத்தி தேதி",
  "critical": "அவசரம் (Critical)",
  "near expiry": "விரைவில் காலாவதி",
  "healthy": "ஆரோக்கியமானது (Healthy)",
  "expired": "காலாவதியானது (Expired)",
  "upload": "பதிவேற்று",
  "map columns": "நெடுவரிசை பொருத்தம்",
  "review": "மதிப்பாய்வு",
  "done": "முடிந்தது",
  "valid": "செல்லுபடியாகும்",
  "warnings": "எச்சரிக்கைகள்",
  "errors": "பிழைகள்",
  "actions": "நடவடிக்கைகள்",
  "status": "நிலை",
  "unit": "அலகு",
  "save changes": "மாற்றங்களைச் சேமிக்கவும்",
  "cancel": "ரத்துசெய்",
  "submit": "சமர்ப்பிக்கவும்",
  "date": "தேதி",
  "due date": "கடைசி தேதி",
  "rate": "விலகை/விகிதம்",
  "quantity": "அளவு",
  "invoice": "விலைப்பட்டியல்",
  "outstanding": "நிலுவையில் உள்ளவை",
  "paid": "செலுத்தப்பட்டது",
  "all": "அனைத்தும்",
  "email": "மின்னஞ்சல்",
  "contact": "தொடர்பு எண்",
  "category": "வகை",
  "supplier": "வழங்குநர்",
  "outstanding amount": "நிலுவைத் தொகை",
  "paid amount": "செலுத்தப்பட்ட தொகை",
  "total amount": "மொத்த தொகை",
  "taxable value": "வரிக்குட்பட்ட மதிப்பு",
  "calculated tax": "கணக்கிடப்பட்ட வரி",
  "category reports": "பிரிவு அறிக்கைகள்",
  "search item or sku...": "பொருள் அல்லது SKU தேடவும்...",
  "all departments": "அனைத்து துறைகளும்",

  // Planning Page
  "create production plan": "உற்பத்தி திட்டத்தை உருவாக்குங்கள்",
  "define the expected quantities and costs for a new production run.": "புதிய உத்திரவாத தயாரிப்புக்கான திட்டமிடப்பட்ட அளவுகள் மற்றும் செலவுகளை வரையறுக்கவும்.",
  "order id": "ஆணை ஐடி",
  "item name": "பொருளின் பெயர்",
  "planned quantity": "திட்டமிடப்பட்ட அளவு",
  "planned rate": "திட்டமிடப்பட்ட விலை",
  "add planned item": "திட்டமிடப்பட்ட பொருளைச் சேர்க்கவும்",
  "recipe planning": "செய்முறை திட்டமிடல்",
  "production plan created successfully!": "தயாரிப்பு திட்டம் வெற்றிகரமாக உருவாக்கப்பட்டது!",
  "please enter an item name.": "தயாரிப்பு பெயர் உள்ளிடவும்",

  // Consumption Page
  "consumption tracking": "பயன்பாடு கண்காணிப்பு",
  "record actual raw material usage": "உண்மையான மூலப்பொருள் பயன்பாட்டைப் பதிவு செய்யவும்",
  "production orders in process": "உற்பத்தி வரிசையில் உள்ள ஆணைகள்",
  "actual quantity used": "பயன்படுத்தப்பட்ட உண்மையான அளவு",
  "actual rate (₹)": "உண்மையான விலை (₹)",
  "record & submit consumption": "பயன்பாட்டைப் பதிவுசெய்து சமர்ப்பிக்கவும்",
  "consumption recorded successfully!": "சரக்கு பயன்பாடு வெற்றிகரமாக பதிவுசெய்யப்பட்டது!",

  // Item Master Page
  "add inventory item": "சரக்கு பொருளைச் சேர்க்கவும்",
  "sku / barcode": "SKU / பார்கோடு",
  "current stock level": "தற்போதைய சரக்கு அளவு",
  "safety stock level": "பாதுகாப்பான சரக்கு அளவு",
  "unit of measure": "அளவீட்டு அலகு",
  "add new inventory item specification": "புதிய சரக்கு பொருள் விவரக்குறிப்பைச் சேர்க்கவும்",
  "selling price average": "சராசரி விற்பனை விலை",
  "safety margin": "பாதுகாப்பு வரம்பு",

  // Warehouses Page
  "primary warehouse matrix": "முதன்மை கிடங்கு இருப்பு",
  "total capacity": "மொத்த கொள்ளளவு",
  "available stock value": "கிடைக்கக்கூடிய சரக்கு மதிப்பு",
  "add new warehouse log": "புதிய கிடங்கு பதிவைச் சேர்க்கவும்",
  "register new warehouse location": "புதிய கிடங்கு இருப்பிடத்தை பதிவு செய்யவும்",
  "warehouse name": "கிடங்கு பெயர்",
  "geographical location": "புவியியல் இருப்பிடம்",
  "storage capacity (units)": "சேமிப்பு திறன் (அலகுகள்)",
  "total stored": "மொத்த சேமிப்பு",
  "active incidents": "செயலில் உள்ள சம்பவங்கள்",
  "stock value": "பங்கு மதிப்பு",

  // Adjustments Page
  "record stock correction / damage": "சரக்கு திருத்தம் / சேதத்தைப் பதிவு செய்ய",
  "adjust quantity": "அளவைச் சரிசெய்யவும்",
  "disposition": "நிலை",
  "reason for discrepancy": "வேறுபாட்டிற்கான காரணம்",
  "record stock incident": "சரக்கு சம்பவத்தை பதிவு செய்யவும்",
  "select warehouse": "கிடங்கைத் தேர்ந்தெடுக்கவும்",
  "adjustment type": "சரிசெய்தல் வகை",
  "damaged stock": "சேதமடைந்த சரக்கு",
  "stock count discrepancy": "பங்கு எண்ணிக்கை வேறுபாடு",
  "return to vendor": "விற்பனையாளரிடம் திருப்புதல்",
  "select item": "பொருளைத் தேர்ந்தெடுக்கவும்",
  "select disposition": "நிலையைத் தேர்ந்தெடுக்கவும்",
  "quarantined": "தனிமைப்படுத்தப்பட்டது",
  "written off": "நீக்கப்பட்டது",
  "repaired": "சரிசெய்யப்பட்டது",
  "under review": "மதிப்பாய்வின் கீழ்",
  "submit spot audit log": "சரக்கு திருத்தத்தை சமர்ப்பிக்கவும்",

  // Batches Page
  "batch / lot tracker": "தொகுதி / லாட் கண்காணிப்பு",
  "expiry": "காலாவதி",
  "recall batch": "தொகுதியைத் திரும்பப் பெறுக",
  "register new batch intake": "புதிய தொகுதி உற்பத்தியை பதிவு செய்யவும்",
  "register incoming batch": "புதிய தொகுதியை பதிவு செய்க",
  "register batch": "தொகுதியை பதிவு செய்க",
  "active batches in warehouses": "கிடங்குகளில் உள்ள செயலில் உள்ள தொகுதிகள்",
  "aged obsolete stock auditing": "பழைய காலாவதியான பங்கு தணிக்கை",
  "obsolete / quarantined register": "பயன்படாத / தனிமைப்படுத்தப்பட்ட பதிவேடு",
  "carry cost breakdown": "பராமரிப்பு செலவு முறிவு",
  "recalled": "திரும்பப் பெறப்பட்டது",

  // Purchase Page
  "create purchase order": "கொள்முதல் ஆணை உருவாக்கவும்",
  "supplier directory": "வழங்குநர் அடைவு",
  "supplier name": "வழங்குநர் பெயர்",
  "po reference id": "PO குறிப்பு ஐடி",
  "add supplier": "வழங்குநரைச் சேர்க்க",
  "add item": "பொருளைச் சேர்க்கவும்",
  "gst rate": "GST விகிதம்",

  // Sales Page
  "draft sales order bill": "வரைவு விற்பனை ஆணை மசோதா",
  "tax state switch": "மாநில வரி சுவிட்ச்",
  "invoice status ledger": "விலைப்பட்டியல் நிலை லெட்ஜர்",
  "delivery log": "விநியோக பதிவு",
  "b2b sales": "வணிகத்திற்கு வணிகம் (B2B)",
  "b2c sales": "வணிகத்திற்கு நுகர்வோர் (B2C)",
  "view statement": "அறிக்கையைக் காண்க",
  "view purchase history & ledger": "வாங்குதல் வரலாறு & லெட்ஜர் காண்க",

  // Billing Page
  "invoice directory & ledger": "விலைப்பட்டியல் அடைவு & லெட்ஜர்",
  "record customer payment": "வாடிக்கையாளர் செலுத்துகையைப் பதிவு செய்க",
  "b2b sales overviews": "B2B விற்பனை மேலோட்டங்கள்",
  "gst slab breakdown": "ஜிஎஸ்டி அடுக்கு முறிவு",
  "slab": "அடுக்கு",
  "taxable amount": "வரிக்குட்பட்ட தொகை",
  "calculated tax cgst+sgst": "கணக்கிடப்பட்ட வரி (CGST+SGST)",
  "record customer payment / receipt": "வாடிக்கையாளர் செலுத்துகை / ரசீதை பதிவு செய்யவும்",
  "select invoice": "விலைப்பட்டியலைத் தேர்ந்தெடுக்கவும்",
  "payment date": "செலுத்திய தேதி",
  "reference / notes": "குறிப்பு / குறிப்புகள்",
  "register payment": "பணம் செலுத்தியதை பதிவு செய்யவும்",
  "balance": "நிலுவை",

  // Staff Page
  "onboard security profile": "பாதுகாப்பு சுயவிவரத்தை பதிவு செய்யவும்",
  "access clearance profile": "அணுகல் அனுமதி சுயவிவரம்",
  "staff profile directory": "ஊழியர் சுயவிவர அடைவு",
  "toggle permission ratios": "அனுமதி விகிதங்களை மாற்றவும்",
  "clearance level": "அனுமதி நிலை",
  "permissions matrix": "அனுமதிகள் அணி",

  // Audit Logs Page
  "action type": "செயல் வகை",
  "actor clearance": "பயனர் அனுமதி",
  "item target id": "பொருள் இலக்கு ஐடி",
  "detailed event statement": "விரிவான நிகழ்வு அறிக்கை",
  "timestamp history": "நேர முத்திரை வரலாறு",

  // Reports Page
  "fifo inventory valuation panel": "FIFO சரக்கு மதிப்பு குழு",
  "fifo valuation ledger": "FIFO மதிப்பீட்டு லெட்ஜர்",
  "recalculate dynamic fifo values": "FIFO சரக்கு மதிப்பை மீண்டும் கணக்கிடு",
  "detailed statement table card": "விரிவான அறிக்கை அட்டவணை பலகை",
  "income statement (p&l ledger)": "வருமான அறிக்கை (லாப நஷ்ட லெட்ஜர்)",
  "gross sales revenue": "மொத்த விற்பனை வருவாய்",
  "operating expense variance": "இயக்க செலவு வேறுபாடு",
  "net profitability": "நிகர லாபம்",
  "cost variance analysis tracker": "செலவு வேறுபாடு பகுப்பாய்வு கண்காணிப்பு",
  "product family / component": "தயாரிப்பு குடும்பம் / கூறு",
  "standard budget": "நிலையான பட்ஜெட்",
  "actual spent": "உண்மையான செலவு",
  "sales forecast engine": "விற்பனை கணிப்பு இயந்திரம்",
  "historical sales weighted trend": "வரலாற்று விற்பனை போக்கு",
  "predicted safe peak run rates": "கணிக்கப்பட்ட தயாரிப்பு விகிதம்",
  "optimized run rate recommendation": "உகந்த உற்பத்தி பரிந்துரை",
  "forecast next 30 days demand": "அடுத்த 30 நாட்களின் தேவையை கணித்தல்",
  "overall performance index": "ஒட்டுமொத்த செயல்திறன் குறியீடு",

  // Branch Sync & Transfer
  "multi-branch sync transfer": "கிளை ஒத்திசைவு மற்றும் பரிமாற்றம்",
  "sync & server cloud status": "ஒத்திசைவு மற்றும் சேவையக நிலை",
  "branch inter-transfer ledger": "கிளைகளுக்கு இடையிலான பரிமாற்ற லெட்ஜர்",
  "origin warehouse": "மூலக் கிடங்கு",
  "destination warehouse": "இலக்கு கிடங்கு",
  "initiate inter-warehouse dispatch": "கிடங்குகளுக்கு இடையிலான பரிமாற்றத்தைத் தொடங்கவும்",
  "initiate transfer": "பரிமாற்றத்தைத் தொடங்கவும்",
  "tracking id": "கண்காணிப்பு ஐடி",
  "last synced time": "கடைசியாக ஒத்திசைக்கப்பட்ட நேரம்",
  "latency": "ஒத்திசைவு வேகம்",
  "sync status": "ஒத்திசைவு நிலை",
  "synced": "ஒத்திசைக்கப்பட்டது",
  "needs sync": "ஒத்திசைவு தேவை",
  "unsynced drops": "ஒத்திசைக்கப்படாத மாற்றங்கள்",
  "trigger sync pulse": "கிளைகளை ஒத்திசைக்கவும்",

  // Grouped Categories List
  "fabrics": "துணிகள் (Fabrics)",
  "threads": "நூல்கள் (Threads)",
  "buttons": "பொத்தான்கள் (Buttons)",
  "zippers": "ஜிப்பர்கள் (Zippers)",
  "labels": "லேபிள்கள் (Labels)",
  "packaging": "பேக்கேஜிங் (Packaging)",
  "accessories": "துணை பொருட்கள் (Accessories)",

  // E-Way Bill & Delivery Challan
  "e-way bill": "மின்னணு வழிச்சீட்டு (E-Way Bill)",
  "eway bill": "மின்னணு வழிச்சீட்டு (E-Way Bill)",
  "generate e-way bill": "மின்னணு வழிச்சீட்டு உருவாக்குக",
  "delivery challan": "விநியோக சலான் (Delivery Challan)",
  "update vehicle": "வாகன விவரங்களை புதுப்பிக்கவும்",
  "cancel e-way bill": "வழிச்சீட்டை ரத்து செய்க",
  "sandbox - not a real e-way bill": "சாண்ட்பாக்ஸ் - உண்மையான வழிச்சீட்டு அல்ல (SANDBOX)",
  "valid until": "செல்லுபடியாகும் காலம்",
  "not required": "தேவை இல்லை",
  "required": "கட்டாயம் தேவை",
  "optional": "விருப்பத்திற்குரியது",
  "ready": "தயாராக உள்ளது",
  "generated": "உருவாக்கப்பட்டது",
  "cancelled": "ரத்து செய்யப்பட்டது",
  "failed": "தோல்வியடைந்தது",
  "required and missing": "தேவைப்படும் ஆனால் விடுபட்டவை",
  "transport mode": "போக்குவரத்து முறை",
  "vehicle number": "வாகன எண்",
  "distance": "தூரம்",
  "transporter id": "போக்குவரத்தாளர் ஐடி",
  "transporter name": "போக்குவரத்தாளர் பெயர்",
  "print e-way bill": "வழிச்சீட்டை அச்சிடுக",
  "confirm current rules with your accountant.": "தற்போதைய விதிகளை உங்கள் கணக்காளரிடம் உறுதிப்படுத்தவும்.",
  "expires in": "காலாவதியாகிறது",
  "active in transit": "பயணத்தில் உள்ளது",
  "gstr-1 structure": "GSTR-1 அமைப்பு",
  "self-calculation tool - not certified for official filing": "சுய கணக்கீட்டு கருவி - அதிகாரப்பூர்வ தாக்கலுக்கு சான்றளிக்கப்படவில்லை",
  "tally xml export (simulated)": "TALLY XML ஏற்றுமதி (மாதிரி)"
};

export function tText(text: string, lang: Language): string {
  if (lang !== 'ta') return text;
  
  const clean = text.trim().toLowerCase();
  
  // Try exact match or phrase match
  if (clean in TAMIL_PHRASES) {
    return TAMIL_PHRASES[clean];
  }

  // Fallback lookups for dynamic strings containing standard keywords:
  for (const [enKey, taVal] of Object.entries(TAMIL_PHRASES)) {
    if (clean === enKey) return taVal;
  }

  return text;
}

