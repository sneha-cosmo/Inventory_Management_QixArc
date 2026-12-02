import {
  InventoryItem,
  ProductionOrder,
  Warehouse,
  Category,
  Customer,
  Invoice,
  Payment,
  SalesOrder,
  Supplier,
  PurchaseOrder,
  InventoryAdjustment,
  EwayBill,
  Batch,
  Staff,
  AuditLog,
  StockTransfer,
  BranchSyncStatus
} from './types';
import { Clock } from './rules/clock';
import {
  computeFinancialYear,
  computeSimulatedAckNumber,
  computeSimulatedIrn
} from './rules/einvoice';

export const INITIAL_INVENTORY: InventoryItem[] = [
  {
    id: '1',
    name: 'Fabric (Cotton)',
    sku: 'FAB-COT-001',
    barcode: '5012345678901',
    categoryId: 'cat-1',
    currentStock: 500,
    minStock: 200,
    dailyConsumption: 50,
    leadTime: 5,
    safetyStock: 100,
    unit: 'kg',
    uqc: 'KGS',
    hsnCode: '5208',
    gstRate: 5
  },
  {
    id: '2',
    name: 'Thread (Polyester)',
    sku: 'THR-POL-001',
    barcode: '5012345678902',
    categoryId: 'cat-2',
    currentStock: 80,
    minStock: 100,
    dailyConsumption: 50,
    leadTime: 3,
    safetyStock: 40,
    unit: 'cones',
    uqc: 'NOS',
    hsnCode: '5401',
    gstRate: 5
  },
  {
    id: '3',
    name: 'Buttons (Standard)',
    sku: 'BTN-STD-001',
    barcode: '5012345678903',
    categoryId: 'cat-3',
    currentStock: 2000,
    minStock: 500,
    dailyConsumption: 200,
    leadTime: 7,
    safetyStock: 300,
    unit: 'pcs',
    uqc: 'PCS',
    hsnCode: '9606',
    gstRate: 18
  },
  {
    id: '4',
    name: 'Golden Zari Lace',
    sku: 'LAC-ZAR-001',
    barcode: '5012345678904',
    categoryId: 'cat-3',
    currentStock: 450,
    minStock: 50,
    dailyConsumption: 0,
    leadTime: 10,
    safetyStock: 10,
    unit: 'meters',
    uqc: 'MTR',
    hsnCode: '5808',
    gstRate: 5
  },
  {
    id: '5',
    name: 'Heavy Denim Roll (14oz)',
    sku: 'DEN-14O-001',
    barcode: '5012345678905',
    categoryId: 'cat-1',
    currentStock: 120,
    minStock: 80,
    dailyConsumption: 0,
    leadTime: 12,
    safetyStock: 20,
    unit: 'meters',
    uqc: 'MTR',
    hsnCode: '5209',
    gstRate: 5
  },
  {
    id: '6',
    name: 'Premium Nickel Rivets',
    sku: 'RIV-NIK-001',
    barcode: '5012345678906',
    categoryId: 'cat-3',
    currentStock: 8000,
    minStock: 2000,
    dailyConsumption: 1,
    leadTime: 15,
    safetyStock: 100,
    unit: 'pcs',
    uqc: 'PCS',
    hsnCode: '7318',
    gstRate: 18
  }
];

export const INITIAL_WAREHOUSES: Warehouse[] = [
  { 
    id: 'wh-1', 
    name: 'Main Warehouse', 
    location: 'Mumbai',
    city: 'Mumbai',
    legalName: 'InvPredict Manufacturing Central Hub',
    gstin: '27AAAAA0000A1Z2', // Demo GSTIN (valid mod-36 check digit)
    addressLines: ['Plot 12, Industrial Area, Andheri East'],
    stateCode: '27',
    state: 'Maharashtra',
    pin: '400001'
  },
  { 
    id: 'wh-2', 
    name: 'Secondary Depot', 
    location: 'Pune',
    city: 'Pune',
    legalName: 'InvPredict Regional Logistics Depot',
    gstin: '27AAAAA0000A1Z2', // Demo GSTIN (valid mod-36 check digit)
    addressLines: ['Sector 4, MIDC, Viman Nagar'],
    stateCode: '27',
    state: 'Maharashtra',
    pin: '411014'
  }
];

export const INITIAL_CATEGORIES: Category[] = [
  { id: 'cat-1', name: 'Fabrics' },
  { id: 'cat-2', name: 'Threads' },
  { id: 'cat-3', name: 'Accessories' }
];

export const INITIAL_CUSTOMERS: Customer[] = [
  { 
    id: 'cust-1', 
    name: 'Elite Apparels', 
    legalName: 'Elite Apparels Private Limited',
    email: 'billing@elite.com', 
    contact: '+91 98765 43210', 
    address: 'Bandra, Mumbai, MH', 
    addressLines: ['402 Business Point, Turner Road, Bandra West'],
    city: 'Mumbai',
    state: 'Maharashtra', 
    stateCode: '27',
    pin: '400050',
    gstin: '27AAAAA1111A1ZW' // Demo GSTIN (valid mod-36 check digit)
  },
  { 
    id: 'cust-2', 
    name: 'Global Textiles', 
    legalName: 'Global Textiles LLP',
    email: 'finance@global.com', 
    contact: '+91 91234 56789', 
    address: 'Viman Nagar, Pune, MH', 
    addressLines: ['Suite 10, Commerce Towers, Viman Nagar'],
    city: 'Pune',
    state: 'Maharashtra', 
    stateCode: '27',
    pin: '411014',
    gstin: '27BBBBB2222B2ZG' // Demo GSTIN (valid mod-36 check digit)
  },
  { 
    id: 'cust-3', 
    name: 'Karnat Apparel Hub', 
    legalName: 'Karnat Apparel Hub Enterprises',
    email: 'contact@karnathub.com', 
    contact: '+91 93333 44444', 
    address: 'Indiranagar, Bengaluru, KA', 
    addressLines: ['12 100ft Road, HAL 2nd Stage, Indiranagar'],
    city: 'Bengaluru',
    state: 'Karnataka', 
    stateCode: '29',
    pin: '560038',
    gstin: '29CCCCC3333C3ZW' // Demo GSTIN (valid mod-36 check digit)
  }
];

export const INITIAL_SUPPLIERS: Supplier[] = [
  { 
    id: 'sup-1', 
    name: 'Cotton Fields India', 
    legalName: 'Cotton Fields India Pvt Ltd',
    contact: '+91 94444 55555', 
    email: 'sales@cottonfields.in', 
    category: 'Fabrics',
    gstin: '27AAAAA9999A1ZK', // Demo GSTIN (valid mod-36 check digit)
    city: 'Mumbai',
    stateCode: '27',
    state: 'Maharashtra',
    pin: '400018',
    addressLines: ['Textile Park, Lower Parel, Mumbai']
  },
  { 
    id: 'sup-2', 
    name: 'Ace Thread Distributors', 
    legalName: 'Ace Thread Distributors Co.',
    contact: '+91 95555 66666', 
    email: 'orders@acethreads.com', 
    category: 'Threads',
    gstin: '27BBBBB8888B1ZH', // Demo GSTIN (valid mod-36 check digit)
    city: 'Pune',
    stateCode: '27',
    state: 'Maharashtra',
    pin: '411001',
    addressLines: ['Camp Industrial Estate, Pune']
  },
  { 
    id: 'sup-3', 
    name: 'Standard Button Co.', 
    legalName: 'Standard Button & Fastener Ltd',
    contact: '+91 96666 77777', 
    email: 'info@standardbuttons.com', 
    category: 'Accessories',
    gstin: '29CCCCC7777C1ZA', // Demo GSTIN (valid mod-36 check digit)
    city: 'Bengaluru',
    stateCode: '29',
    state: 'Karnataka',
    pin: '560002',
    addressLines: ['Peenya Industrial Area, Bengaluru']
  }
];

export function createSeedData(): {
  inventory: InventoryItem[];
  warehouses: Warehouse[];
  categories: Category[];
  customers: Customer[];
  suppliers: Supplier[];
  invoices: Invoice[];
  payments: Payment[];
  salesOrders: SalesOrder[];
  orders: ProductionOrder[];
  purchaseOrders: PurchaseOrder[];
  adjustments: InventoryAdjustment[];
  ewayBills: EwayBill[];
  batches: Batch[];
  staff: Staff[];
  auditLogs: AuditLog[];
  transfers: StockTransfer[];
  syncStatuses: BranchSyncStatus[];
} {
  const inv1Date = Clock.offsetDaysString(-20);
  const inv1Irn = computeSimulatedIrn({
    sellerGstin: INITIAL_WAREHOUSES[0].gstin || '27AAAAA0000A1Z2',
    financialYear: computeFinancialYear(inv1Date),
    docType: 'INV',
    docNo: 'INV-001'
  });
  const inv1AckNo = computeSimulatedAckNumber(inv1Irn);

  const invoices: Invoice[] = [
    {
      id: 'INV-001',
      orderId: 'SO-001',
      orderType: 'sales',
      date: inv1Date,
      dueDate: Clock.offsetDaysString(-6),
      totalAmount: 26250,
      paidAmount: 26250,
      status: 'paid',
      taxableAmount: 25000,
      cgst: 625,
      sgst: 625,
      igst: 0,
      irnGenerated: true,
      irn: inv1Irn,
      ackNumber: inv1AckNo,
      ackDate: inv1Date + ' 10:45:00',
      lines: [
        {
          itemId: '1',
          itemName: 'Fabric (Cotton)',
          hsnCode: '5208',
          uqc: 'KGS',
          quantity: 100,
          unitPrice: 250,
          taxableAmount: 25000,
          gstRate: 5,
          cgst: 625,
          sgst: 625,
          igst: 0,
          lineTotal: 26250
        }
      ]
    },
    {
      id: 'INV-002',
      orderId: 'SO-002',
      orderType: 'sales',
      date: Clock.offsetDaysString(-18),
      dueDate: Clock.offsetDaysString(-4),
      totalAmount: 19425,
      paidAmount: 5000,
      status: 'partial',
      taxableAmount: 18500,
      cgst: 462.5,
      sgst: 462.5,
      igst: 0,
      lines: [
        {
          itemId: '2',
          itemName: 'Thread (Polyester)',
          hsnCode: '5401',
          uqc: 'NOS',
          quantity: 185,
          unitPrice: 100,
          taxableAmount: 18500,
          gstRate: 5,
          cgst: 462.5,
          sgst: 462.5,
          igst: 0,
          lineTotal: 19425
        }
      ]
    }
  ];

  const payments: Payment[] = [
    {
      id: 'PAY-001',
      invoiceId: 'INV-001',
      date: Clock.offsetDaysString(-19),
      amount: 26250,
      method: 'bank_transfer',
      reference: 'TXN12345678'
    },
    {
      id: 'PAY-002',
      invoiceId: 'INV-002',
      date: Clock.offsetDaysString(-17),
      amount: 5000,
      method: 'cash'
    }
  ];

  const salesOrders: SalesOrder[] = [
    {
      id: 'SO-001',
      customerId: 'cust-1',
      customerName: 'Elite Apparels',
      date: Clock.offsetDaysString(-20),
      status: 'delivered',
      items: [{ itemId: '1', quantity: 100, rate: 250 }],
      totalAmount: 26250
    },
    {
      id: 'SO-002',
      customerId: 'cust-2',
      customerName: 'Global Textiles',
      date: Clock.offsetDaysString(-18),
      status: 'shipped',
      items: [{ itemId: '2', quantity: 185, rate: 100 }],
      totalAmount: 19425
    }
  ];

  const orders: ProductionOrder[] = [
    {
      id: 'ORD-101',
      date: Clock.offsetDaysString(-15),
      status: 'completed',
      items: [
        {
          id: 'pi-1',
          itemId: '1',
          itemName: 'Fabric (Cotton)',
          plannedQty: 100,
          plannedRate: 40,
          actualQty: 110,
          actualRate: 40
        }
      ]
    },
    {
      id: 'ORD-102',
      date: Clock.offsetDaysString(-10),
      status: 'completed',
      items: [
        {
          id: 'pi-2',
          itemId: '2',
          itemName: 'Thread (Polyester)',
          plannedQty: 50,
          plannedRate: 35,
          actualQty: 48,
          actualRate: 35
        }
      ]
    }
  ];

  const purchaseOrders: PurchaseOrder[] = [
    {
      id: 'PO-001',
      supplierId: 'sup-1',
      date: Clock.offsetDaysString(-15),
      status: 'received',
      items: [
        { itemId: '1', quantity: 300, rate: 135 }
      ],
      totalAmount: 40500
    },
    {
      id: 'PO-002',
      supplierId: 'sup-2',
      date: Clock.offsetDaysString(-12),
      status: 'received',
      items: [
        { itemId: '2', quantity: 50, rate: 55 }
      ],
      totalAmount: 2750
    },
    {
      id: 'PO-003',
      supplierId: 'sup-3',
      date: Clock.offsetDaysString(-8),
      status: 'received',
      items: [
        { itemId: '3', quantity: 1500, rate: 8 }
      ],
      totalAmount: 12000
    }
  ];

  const adjustments: InventoryAdjustment[] = [
    { id: 'ADJ-001', itemId: '1', warehouseId: 'wh-1', type: 'damage', quantity: -15, date: Clock.offsetDaysString(-20), reason: 'Water damage during severe rain at Mumbai Main Warehouse', severity: 'Severe', disposition: 'Quarantined' },
    { id: 'ADJ-002', itemId: '3', warehouseId: 'wh-2', type: 'damage', quantity: -50, date: Clock.offsetDaysString(-16), reason: 'Pest infestation in secondary bin at Pune', severity: 'Total Loss', disposition: 'Scrapped' },
    { id: 'ADJ-003', itemId: '4', warehouseId: 'wh-2', type: 'damage', quantity: -10, date: Clock.offsetDaysString(-8), reason: 'Friction tear during inter-depot transit', severity: 'Minor', disposition: 'Sold at Discount' },
    { id: 'ADJ-004', itemId: '2', warehouseId: 'wh-1', type: 'return', quantity: 20, date: Clock.offsetDaysString(-5), reason: 'Unused thread spool core return' }
  ];

  const ewayBills: EwayBill[] = [
    {
      id: 'EWB-001',
      ewbNo: '101928374650',
      ewbDate: Clock.offsetDays(-2).toISOString(),
      validUpto: Clock.offsetDays(1).toISOString(),
      docType: 'CHL',
      docNo: 'CHL-AWB-109038',
      docDate: Clock.offsetDaysString(-2),
      documentRefId: 'TRF-002',
      documentRefType: 'transfer',
      status: 'ACT',
      genMode: 'mock',
      isSandbox: true,
      fromWarehouseId: 'wh-2',
      fromGstin: '27AAAAA0000A1Z2',
      fromTrdName: 'InvPredict Regional Logistics Depot',
      fromAddr1: 'Sector 4, MIDC, Viman Nagar',
      fromPlace: 'Pune',
      fromPincode: '411014',
      fromStateCode: '27',
      actFromStateCode: '27',
      toWarehouseId: 'wh-1',
      toGstin: '27AAAAA0000A1Z2',
      toTrdName: 'InvPredict Manufacturing Central Hub',
      toAddr1: 'Plot 12, Industrial Area, Andheri East',
      toPlace: 'Mumbai',
      toPincode: '400001',
      toStateCode: '27',
      actToStateCode: '27',
      totalValue: 12000,
      taxableAmount: 12000,
      cgstValue: 0,
      sgstValue: 0,
      igstValue: 0,
      cessValue: 0,
      transMode: 'Road',
      transporterName: 'Delhivery Surface Logistics',
      vehicleNumber: 'MH14CD5678',
      vehicleType: 'R',
      approxDistanceKm: 150,
      items: [
        {
          itemNo: 1,
          productId: '4',
          productName: 'Golden Border Lace',
          hsnCode: '5808',
          quantity: 100,
          qtyUnit: 'meters',
          taxableAmount: 12000,
          cgstRate: 0,
          sgstRate: 0,
          igstRate: 0
        }
      ]
    }
  ];

  const batches: Batch[] = [
    {
      id: 'BAT-001',
      itemId: '1',
      batchNumber: 'BAT-COT-26A',
      manufactureDate: Clock.offsetDaysString(-140),
      expiryDate: Clock.offsetDaysString(6), // Critical warning (< 7 days)
      quantity: 150,
      warehouseId: 'wh-1'
    },
    {
      id: 'BAT-002',
      itemId: '1',
      batchNumber: 'BAT-COT-26B',
      manufactureDate: Clock.offsetDaysString(-100),
      expiryDate: Clock.offsetDaysString(14), // Near warning (< 15 days)
      quantity: 200,
      warehouseId: 'wh-1'
    },
    {
      id: 'BAT-003',
      itemId: '1',
      batchNumber: 'BAT-COT-26C',
      manufactureDate: Clock.offsetDaysString(-50),
      expiryDate: Clock.offsetDaysString(190), // Healthy
      quantity: 150,
      warehouseId: 'wh-2'
    },
    {
      id: 'BAT-004',
      itemId: '2',
      batchNumber: 'BAT-THR-26A',
      manufactureDate: Clock.offsetDaysString(-190),
      expiryDate: Clock.offsetDaysString(-14), // Expired
      quantity: 30,
      warehouseId: 'wh-1'
    },
    {
      id: 'BAT-005',
      itemId: '2',
      batchNumber: 'BAT-THR-26B',
      manufactureDate: Clock.offsetDaysString(-80),
      expiryDate: Clock.offsetDaysString(28), // Warning (< 30 days)
      quantity: 50,
      warehouseId: 'wh-2'
    },
    {
      id: 'BAT-006',
      itemId: '3',
      batchNumber: 'BAT-BTN-26A',
      manufactureDate: Clock.offsetDaysString(-140),
      expiryDate: Clock.offsetDaysString(55), // Healthy
      quantity: 1200,
      warehouseId: 'wh-1'
    },
    {
      id: 'BAT-007',
      itemId: '3',
      batchNumber: 'BAT-BTN-26B',
      manufactureDate: Clock.offsetDaysString(-75),
      expiryDate: Clock.offsetDaysString(290), // Healthy
      quantity: 800,
      warehouseId: 'wh-2'
    }
  ];

  const staff: Staff[] = [
    {
      id: 'STF-001',
      name: 'Sneha R.',
      email: 'snehar2007@gmail.com',
      role: 'admin',
      lastActive: Clock.offsetDaysString(0) + ' 17:15',
      permissions: {
        editInventory: true,
        manageBatches: true,
        makeAdjustments: true,
        executeRecall: true,
        manageSuppliers: true,
        createOrders: true,
        recordPayments: true,
        viewReports: true,
        manageStaff: true
      }
    },
    {
      id: 'STF-002',
      name: 'Amit Sharma',
      email: 'amit.inventory@company.com',
      role: 'inventory_manager',
      lastActive: Clock.offsetDaysString(0) + ' 16:30',
      permissions: {
        editInventory: true,
        manageBatches: true,
        makeAdjustments: true,
        executeRecall: true,
        manageSuppliers: true,
        createOrders: true,
        recordPayments: false,
        viewReports: true,
        manageStaff: false
      }
    },
    {
      id: 'STF-003',
      name: 'Priya Patel',
      email: 'priya.billing@company.com',
      role: 'billing_clerk',
      lastActive: Clock.offsetDaysString(0) + ' 17:01',
      permissions: {
        editInventory: false,
        manageBatches: false,
        makeAdjustments: false,
        executeRecall: false,
        manageSuppliers: false,
        createOrders: true,
        recordPayments: true,
        viewReports: true,
        manageStaff: false
      }
    },
    {
      id: 'STF-004',
      name: 'Rohan Das',
      email: 'rohan.viewer@company.com',
      role: 'viewer',
      lastActive: Clock.offsetDaysString(-1) + ' 11:20',
      permissions: {
        editInventory: false,
        manageBatches: false,
        makeAdjustments: false,
        executeRecall: false,
        manageSuppliers: false,
        createOrders: false,
        recordPayments: false,
        viewReports: false,
        manageStaff: false
      }
    }
  ];

  const auditLogs: AuditLog[] = [
    {
      id: 'LOG-1',
      timestamp: Clock.offsetDays(-1).toISOString(),
      action: 'Create Sales Order',
      entityType: 'SalesOrder',
      entityId: 'SO-001',
      details: 'SO created for customer Tech Solutions Ltd. GST Calculated: ₹14,500.00 (CGST+SGST). Invoice generated.',
      operatorId: 'STF-003',
      operatorName: 'Priya Patel',
      operatorRole: 'billing_clerk'
    },
    {
      id: 'LOG-2',
      timestamp: Clock.offsetDays(-1).toISOString(),
      action: 'Batch Recall',
      entityType: 'Batch',
      entityId: 'BAT-002',
      details: 'Emergency product recall initiated for Lot #BAT-SHR-26A. Quarantined 500 items from active supply lines.',
      operatorId: 'STF-002',
      operatorName: 'Amit Sharma',
      operatorRole: 'inventory_manager'
    },
    {
      id: 'LOG-3',
      timestamp: Clock.offsetDays(-1).toISOString(),
      action: 'Inventory Adjustment',
      entityType: 'InventoryAdjustment',
      entityId: 'adj-1',
      details: 'DAMAGE correction of -45 kg for Cotton Yarn in Central Warehouse due to high humidity levels.',
      operatorId: 'STF-002',
      operatorName: 'Amit Sharma',
      operatorRole: 'inventory_manager'
    },
    {
      id: 'LOG-4',
      timestamp: Clock.offsetDays(-2).toISOString(),
      action: 'Add Batch',
      entityType: 'Batch',
      entityId: 'BAT-005',
      details: 'Batch LOT-BTN-26A created with 1,200 units of Finished Buttons.',
      operatorId: 'STF-001',
      operatorName: 'Sneha R.',
      operatorRole: 'admin'
    }
  ];

  const transfers: StockTransfer[] = [
    {
      id: 'TRF-001',
      itemId: '1',
      quantity: 50,
      sourceWarehouseId: 'wh-1',
      destWarehouseId: 'wh-2',
      date: Clock.offsetDaysString(-8),
      status: 'received',
      trackingNumber: 'TRF-AWB-823901',
      carrier: 'Blue Dart India',
      transporterName: 'Blue Dart India',
      transportMode: 'Road',
      vehicleNumber: 'MH12AB1234',
      approxDistanceKm: 150,
      notes: 'Cotton Fiber balance realignment'
    },
    {
      id: 'TRF-002',
      itemId: '4',
      quantity: 100,
      sourceWarehouseId: 'wh-2',
      destWarehouseId: 'wh-1',
      date: Clock.offsetDaysString(-1),
      status: 'transit',
      trackingNumber: 'TRF-AWB-109038',
      carrier: 'Delhivery Surface Logistics',
      transporterName: 'Delhivery Surface Logistics',
      transportMode: 'Road',
      vehicleNumber: 'MH14CD5678',
      approxDistanceKm: 150,
      notes: 'Golden lace urgent deployment for Mumbai sewing factory'
    }
  ];

  const syncStatuses: BranchSyncStatus[] = [
    {
      warehouseId: 'wh-1',
      lastSyncedAt: Clock.offsetDaysString(0) + ' 02:15:00',
      syncStatus: 'synced',
      unresolvedChangesCount: 0,
      latencyMs: 38
    },
    {
      warehouseId: 'wh-2',
      lastSyncedAt: Clock.offsetDaysString(0) + ' 02:12:00',
      syncStatus: 'synced',
      unresolvedChangesCount: 0,
      latencyMs: 45
    }
  ];

  return {
    inventory: INITIAL_INVENTORY.map(i => ({ ...i })),
    warehouses: INITIAL_WAREHOUSES.map(w => ({ ...w })),
    categories: INITIAL_CATEGORIES.map(c => ({ ...c })),
    customers: INITIAL_CUSTOMERS.map(c => ({ ...c })),
    suppliers: INITIAL_SUPPLIERS.map(s => ({ ...s })),
    invoices,
    payments,
    salesOrders,
    orders,
    purchaseOrders,
    adjustments,
    ewayBills,
    batches,
    staff,
    auditLogs,
    transfers,
    syncStatuses
  };
}

const defaultSeed = createSeedData();

export const INITIAL_INVOICES: Invoice[] = defaultSeed.invoices;
export const INITIAL_PAYMENTS: Payment[] = defaultSeed.payments;
export const INITIAL_SALES_ORDERS: SalesOrder[] = defaultSeed.salesOrders;
export const INITIAL_ORDERS: ProductionOrder[] = defaultSeed.orders;
export const INITIAL_PURCHASE_ORDERS: PurchaseOrder[] = defaultSeed.purchaseOrders;
export const INITIAL_ADJUSTMENTS: InventoryAdjustment[] = defaultSeed.adjustments;
export const INITIAL_EWAY_BILLS: EwayBill[] = defaultSeed.ewayBills;
export const INITIAL_BATCHES: Batch[] = defaultSeed.batches;
export const INITIAL_STAFF: Staff[] = defaultSeed.staff;
export const INITIAL_AUDIT_LOGS: AuditLog[] = defaultSeed.auditLogs;
export const INITIAL_TRANSFERS: StockTransfer[] = defaultSeed.transfers;
export const INITIAL_SYNC_STATUSES: BranchSyncStatus[] = defaultSeed.syncStatuses;



