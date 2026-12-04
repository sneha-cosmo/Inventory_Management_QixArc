import { describe, it, expect } from 'vitest';
import { createSeedData } from '../src/constants';
import { Clock } from '../src/rules/clock';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { evaluateActionGate } from '../src/rules/permissions';
import {
  BackupSnapshot,
  PersistedStoreData,
  SKIPPED_BY_DESIGN_KEYS,
  applyMergePlan,
  buildDefaultStockLevels,
  buildSnapshot,
  deepClone,
  formatMergeReportCsv,
  planMerge
} from '../src/persistence/snapshot';

function makeBaseSnapshot(revision = 1): BackupSnapshot {
  const seed = createSeedData();
  const data: PersistedStoreData = {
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
    auditLogs: seed.auditLogs,
    ewayBills: seed.ewayBills,
    stockLevels: buildDefaultStockLevels(seed.inventory),
    transfers: seed.transfers,
    syncStatuses: seed.syncStatuses,
    adaptiveSettings: { '1': 1.1 },
    notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
    taxSettings: { ...DEFAULT_TAX_SETTINGS },
    ewbSettings: { ...DEFAULT_EWAY_BILL_SETTINGS },
    userNotificationStates: {}
  };
  return buildSnapshot({
    data,
    createdAt: Clock.getCurrentDate().toISOString(),
    revision,
    localStorage: {
      inventory_production_history: JSON.stringify([
        { id: 'PR-CUR-1', itemId: '1', itemName: 'Fabric (Cotton)', plannedQty: 100 }
      ]),
      inventory_reorder_history: JSON.stringify([
        { id: 'RR-CUR-1', itemId: '2', itemName: 'Thread (Polyester)', currentStock: 80 }
      ]),
      inventory_billing_tables: JSON.stringify([
        { id: 'T-1', tableName: 'Current Table 1', status: 'occupied', customerId: 'cust-1', items: [{ itemId: '1', quantity: 5, rate: 100 }] }
      ])
    }
  });
}

describe('Non-destructive backup merge engine (planMerge & applyMergePlan)', () => {
  it('Rule 10: merging current into current is a pure no-op and merging the same backup twice is idempotent', () => {
    const current = makeBaseSnapshot(2);
    const snapshotBefore = JSON.stringify(current);

    const selfPlan = planMerge(current, current);
    expect(selfPlan.blockingErrors).toEqual([]);
    expect(selfPlan.totalToAdd).toBe(0);
    expect(selfPlan.totalConflicts).toBe(0);
    expect(selfPlan.totalLocalStorageAdded).toBe(0);

    const selfMerged = applyMergePlan(current, selfPlan);
    expect(selfMerged).toEqual(current);
    expect(JSON.stringify(current)).toBe(snapshotBefore);

    // Add a new supplier & PO in incoming, merge once, then merge same incoming again
    const incoming = deepClone(current);
    incoming.data.suppliers.push({
      id: 'sup-new-99',
      name: 'New Yarn Mill',
      contact: '9876543210',
      email: 'mill@example.com',
      category: 'Fabrics',
      gstin: '33AAACM1234A1Z5'
    });
    incoming.data.purchaseOrders.push({
      id: 'PO-NEW-99',
      supplierId: 'sup-new-99',
      date: Clock.offsetDaysString(-2),
      status: 'draft',
      items: [{ itemId: '1', quantity: 25, rate: 140 }],
      totalAmount: 3500
    });

    const firstPlan = planMerge(current, incoming);
    expect(firstPlan.blockingErrors).toEqual([]);
    expect(firstPlan.collections.suppliers.toAdd.length).toBe(1);
    expect(firstPlan.collections.purchaseOrders.toAdd.length).toBe(1);

    const afterFirst = applyMergePlan(current, firstPlan);
    expect(afterFirst.data.suppliers.some(s => s.id === 'sup-new-99')).toBe(true);
    expect(afterFirst.data.purchaseOrders.some(p => p.id === 'PO-NEW-99')).toBe(true);

    // Second merge of the exact same backup adds 0 records
    const secondPlan = planMerge(afterFirst, incoming);
    expect(secondPlan.totalToAdd).toBe(0);
    expect(secondPlan.totalLocalStorageAdded).toBe(0);
    expect(secondPlan.totalConflicts).toBe(0);
    const afterSecond = applyMergePlan(afterFirst, secondPlan);
    expect(afterSecond).toEqual(afterFirst);
  });

  it('Rule 1: matches master data by natural key (trim, case-insensitive) and remaps IDs everywhere referenced', () => {
    const current = makeBaseSnapshot(1);
    const incoming = makeBaseSnapshot(1);

    const curItem1 = current.data.inventory[0]; // id: '1', sku: 'FAB-COT-001'
    const curWh1 = current.data.warehouses[0]; // id: 'wh-1'
    const curCust1 = current.data.customers[0]; // id: 'cust-1'
    const curSup1 = current.data.suppliers[0]; // id: 'sup-1'
    const curCat1 = current.data.categories[0]; // id: 'cat-1'

    // Rebuild incoming with different backup IDs but matching natural keys (different casing/whitespace)
    incoming.data.categories = [{ ...curCat1, id: 'bak-cat-1', name: `  ${curCat1.name.toLowerCase()}  ` }];
    incoming.data.warehouses = [{ ...curWh1, id: 'bak-wh-1', name: ` ${curWh1.name.toUpperCase()} ` }];
    incoming.data.suppliers = [
      {
        ...curSup1,
        id: 'bak-sup-1',
        name: curSup1.name.toLowerCase(),
        gstin: curSup1.gstin ? ` ${curSup1.gstin.toLowerCase()} ` : undefined
      }
    ];
    incoming.data.customers = [
      {
        ...curCust1,
        id: 'bak-cust-1',
        name: 'Different Display Name',
        gstin: curCust1.gstin ? curCust1.gstin.toLowerCase() : undefined
      }
    ];
    incoming.data.inventory = [
      {
        ...curItem1,
        id: 'bak-item-1',
        sku: `  ${curItem1.sku.toLowerCase()}  `,
        categoryId: 'bak-cat-1'
      }
    ];

    // New transactions referencing ONLY the backup IDs
    incoming.data.purchaseOrders = [
      {
        id: 'PO-REMAP-1',
        supplierId: 'bak-sup-1',
        destinationWarehouseId: 'bak-wh-1',
        date: Clock.offsetDaysString(-3),
        status: 'pending',
        items: [{ itemId: 'bak-item-1', quantity: 40, rate: 120 }],
        totalAmount: 4800
      }
    ];
    incoming.data.salesOrders = [
      {
        id: 'SO-REMAP-1',
        customerId: 'bak-cust-1',
        customerName: curCust1.name,
        date: Clock.offsetDaysString(-2),
        status: 'pending',
        items: [{ itemId: 'bak-item-1', quantity: 10, rate: 250 }],
        totalAmount: 2625
      }
    ];
    incoming.data.invoices = [
      {
        id: 'INV-REMAP-1',
        orderId: 'SO-REMAP-1',
        orderType: 'sales',
        date: Clock.offsetDaysString(-2),
        dueDate: Clock.offsetDaysString(12),
        totalAmount: 2625,
        paidAmount: 0,
        status: 'unpaid',
        lines: [
          {
            itemId: 'bak-item-1',
            itemName: curItem1.name,
            hsnCode: '5208',
            uqc: 'KGS',
            quantity: 10,
            unitPrice: 250,
            taxableAmount: 2500,
            gstRate: 5,
            cgst: 62.5,
            sgst: 62.5,
            igst: 0,
            lineTotal: 2625
          }
        ]
      }
    ];
    incoming.data.payments = [
      {
        id: 'PAY-REMAP-1',
        invoiceId: 'INV-REMAP-1',
        date: Clock.offsetDaysString(-1),
        amount: 1000,
        method: 'bank_transfer'
      }
    ];
    incoming.data.orders = [
      {
        id: 'ORD-REMAP-1',
        date: Clock.offsetDaysString(-2),
        status: 'planned',
        items: [
          {
            id: 'pi-remap-1',
            itemId: 'bak-item-1',
            itemName: curItem1.name,
            plannedQty: 20,
            plannedRate: 100
          }
        ]
      }
    ];
    incoming.data.stockLevels = [];
    incoming.data.batches = [];
    incoming.data.adjustments = [];
    incoming.data.transfers = [];
    incoming.data.ewayBills = [];
    incoming.data.syncStatuses = [];
    incoming.data.auditLogs = [];

    const plan = planMerge(current, incoming);
    expect(plan.blockingErrors).toEqual([]);
    expect(plan.idRemaps.categories['bak-cat-1']).toBe(curCat1.id);
    expect(plan.idRemaps.warehouses['bak-wh-1']).toBe(curWh1.id);
    expect(plan.idRemaps.suppliers['bak-sup-1']).toBe(curSup1.id);
    expect(plan.idRemaps.customers['bak-cust-1']).toBe(curCust1.id);
    expect(plan.idRemaps.inventory['bak-item-1']).toBe(curItem1.id);

    const merged = applyMergePlan(current, plan);
    const addedPo = merged.data.purchaseOrders.find(p => p.id === 'PO-REMAP-1');
    expect(addedPo?.supplierId).toBe(curSup1.id);
    expect(addedPo?.destinationWarehouseId).toBe(curWh1.id);
    expect(addedPo?.items[0].itemId).toBe(curItem1.id);

    const addedSo = merged.data.salesOrders.find(s => s.id === 'SO-REMAP-1');
    expect(addedSo?.customerId).toBe(curCust1.id);
    expect(addedSo?.items[0].itemId).toBe(curItem1.id);

    const addedInv = merged.data.invoices.find(i => i.id === 'INV-REMAP-1');
    expect(addedInv?.lines?.[0].itemId).toBe(curItem1.id);

    const addedProd = merged.data.orders.find(o => o.id === 'ORD-REMAP-1');
    expect(addedProd?.items[0].itemId).toBe(curItem1.id);
  });

  it('Rules 2 & 3: detects document-number & ID conflicts without renumbering and cascades skips to children', () => {
    const current = makeBaseSnapshot(1);
    const incoming = deepClone(current);

    // Mutate INV-001 (same invoice number, different totalAmount) -> CONFLICT
    incoming.data.invoices[0] = {
      ...incoming.data.invoices[0],
      totalAmount: 99999
    };
    // Add a new payment referencing the conflicting INV-001 -> must cascade-skip!
    incoming.data.payments.push({
      id: 'PAY-CASCADE-1',
      invoiceId: 'INV-001',
      date: Clock.offsetDaysString(-1),
      amount: 500,
      method: 'cash'
    });
    // Add a new E-Way Bill referencing conflicting INV-001 -> must cascade-skip!
    incoming.data.ewayBills.push({
      ...incoming.data.ewayBills[0],
      id: 'EWB-CASCADE-1',
      ewbNo: '999888777666',
      documentRefId: 'INV-001',
      documentRefType: 'invoice'
    });
    // Add an E-Way Bill with DIFFERENT id but SAME ewbNo as current -> CONFLICT (never renumbered)
    incoming.data.ewayBills.push({
      ...incoming.data.ewayBills[0],
      id: 'EWB-DIFF-ID',
      totalValue: 77777
    });

    const plan = planMerge(current, incoming);
    expect(plan.blockingErrors).toEqual([]);
    expect(plan.collections.invoices.conflicts.some(c => c.incomingId === 'INV-001')).toBe(true);
    expect(plan.collections.payments.skippedCascade.some(s => s.incomingId === 'PAY-CASCADE-1')).toBe(true);
    expect(plan.collections.ewayBills.skippedCascade.some(s => s.incomingId === 'EWB-CASCADE-1')).toBe(true);
    expect(plan.collections.ewayBills.conflicts.some(c => c.incomingId === 'EWB-DIFF-ID')).toBe(true);

    const merged = applyMergePlan(current, plan);
    expect(merged.data.invoices.find(i => i.id === 'INV-001')?.totalAmount).toBe(
      current.data.invoices[0].totalAmount
    );
    expect(merged.data.payments.some(p => p.id === 'PAY-CASCADE-1')).toBe(false);
    expect(merged.data.ewayBills.some(e => e.id === 'EWB-DIFF-ID')).toBe(false);

    // Conflict CSV report includes both conflict and cascade rows
    const csv = formatMergeReportCsv(plan, {
      createdAt: incoming.createdAt,
      appVersion: incoming.appVersion,
      schemaVersion: incoming.schemaVersion
    });
    expect(csv).toContain('Conflict (Skipped)');
    expect(csv).toContain('Cascade Skip');
    expect(csv).toContain('INV-001');
  });

  it('Rule 4: keeps current stock level for existing pairs, adds missing pairs, recomputes currentStock, and warns on batch mismatch', () => {
    const current = makeBaseSnapshot(1);
    const incoming = deepClone(current);

    // Add a new warehouse wh-3 and a stock level for item 1 in wh-3, plus alter wh-1 qty in backup
    incoming.data.warehouses.push({
      id: 'wh-3',
      name: 'Chennai Depot',
      location: 'Chennai'
    });
    incoming.data.stockLevels = incoming.data.stockLevels.map(sl =>
      sl.itemId === '1' && sl.warehouseId === 'wh-1' ? { ...sl, quantity: 9999 } : sl
    );
    incoming.data.stockLevels.push({ itemId: '1', warehouseId: 'wh-3', quantity: 120 });

    // Add a batch in wh-3 with quantity 50 (doesn't reconcile with 120 stock level -> warning, not blocking!)
    incoming.data.batches.push({
      id: 'BAT-WH3-1',
      itemId: '1',
      batchNumber: 'LOT-CH-01',
      manufactureDate: Clock.offsetDaysString(-5),
      expiryDate: Clock.offsetDaysString(90),
      quantity: 50,
      warehouseId: 'wh-3'
    });

    const plan = planMerge(current, incoming);
    expect(plan.blockingErrors).toEqual([]);
    expect(plan.stockLevelsKeptCurrentCount).toBeGreaterThan(0);
    expect(plan.collections.stockLevels.toAdd).toEqual([{ itemId: '1', warehouseId: 'wh-3', quantity: 120 }]);
    expect(plan.warnings.some(w => w.includes('Batch reconciliation notice'))).toBe(true);

    const merged = applyMergePlan(current, plan);
    const curWh1Qty = current.data.stockLevels.find(sl => sl.itemId === '1' && sl.warehouseId === 'wh-1')!.quantity;
    const mergedWh1Qty = merged.data.stockLevels.find(sl => sl.itemId === '1' && sl.warehouseId === 'wh-1')!.quantity;
    expect(mergedWh1Qty).toBe(curWh1Qty); // Kept current, NOT 9999!

    const mergedItem1 = merged.data.inventory.find(i => i.id === '1')!;
    expect(mergedItem1.currentStock).toBe(current.data.inventory[0].currentStock + 120);
  });

  it('Rules 5, 6 & 7: never overwrites staff/settings, merges auditLogs newest-first, and merges 3 localStorage keys', () => {
    const current = makeBaseSnapshot(1);
    const incoming = deepClone(current);

    // Attempt to overwrite staff and settings in backup
    incoming.data.staff = [];
    incoming.data.notificationSettings = {
      ...incoming.data.notificationSettings,
      nearExpiryDays: 999
    };
    incoming.data.adaptiveSettings = { '1': 9.9 };

    // Add a new audit log
    incoming.data.auditLogs.push({
      id: 'LOG-BAK-NEW',
      timestamp: Clock.offsetDays(0).toISOString(),
      action: 'External Entry',
      entityType: 'System',
      entityId: 'ext-1',
      details: 'Added from backup'
    });

    // LocalStorage: colliding PR-CUR-1 (current must win) + new PR-BAK-2 (added)
    incoming.localStorage.inventory_production_history = JSON.stringify([
      { id: 'PR-CUR-1', itemId: '1', itemName: 'MODIFIED IN BACKUP', plannedQty: 999 },
      { id: 'PR-BAK-2', itemId: '1', itemName: 'Fabric (Cotton)', plannedQty: 55 }
    ]);

    const plan = planMerge(current, incoming);
    expect(plan.skippedByDesign).toEqual(SKIPPED_BY_DESIGN_KEYS);
    expect(plan.collections.auditLogs.toAdd.map(l => l.id)).toEqual(['LOG-BAK-NEW']);
    expect(plan.localStorage.inventory_production_history.addedCount).toBe(1);
    expect(plan.localStorage.inventory_production_history.keptCurrentCount).toBe(1);

    const merged = applyMergePlan(current, plan);
    expect(merged.data.staff).toEqual(current.data.staff);
    expect(merged.data.notificationSettings).toEqual(current.data.notificationSettings);
    expect(merged.data.adaptiveSettings).toEqual(current.data.adaptiveSettings);
    expect(merged.data.auditLogs[0].id).toBe('LOG-BAK-NEW');

    const mergedProdHistory = JSON.parse(merged.localStorage.inventory_production_history) as Array<{
      id: string;
      plannedQty: number;
    }>;
    expect(mergedProdHistory.find(r => r.id === 'PR-CUR-1')?.plannedQty).toBe(100);
    expect(mergedProdHistory.find(r => r.id === 'PR-BAK-2')?.plannedQty).toBe(55);
  });

  it('Rule 8: blocks entire merge (no-op) when an added record has an unresolved parent reference', () => {
    const current = makeBaseSnapshot(1);
    const incoming = deepClone(current);

    incoming.data.payments.push({
      id: 'PAY-ORPHAN-1',
      invoiceId: 'INV-DOES-NOT-EXIST',
      date: Clock.offsetDaysString(-1),
      amount: 100,
      method: 'cash'
    });

    const plan = planMerge(current, incoming);
    expect(plan.blockingErrors.length).toBeGreaterThan(0);
    expect(plan.blockingErrors[0]).toContain('INV-DOES-NOT-EXIST');

    const merged = applyMergePlan(current, plan);
    expect(merged).toEqual(current);
  });

  it('enforces admin-only (resetData) permission gate on downloadBackup, mergeBackup, undoMerge, and clearSavedData', () => {
    const actions = ['downloadBackup', 'mergeBackup', 'undoMerge', 'clearSavedData'] as const;
    for (const action of actions) {
      expect(evaluateActionGate({ role: 'admin' }, action, 'en').allowed).toBe(true);
      expect(evaluateActionGate({ role: 'inventory_manager' }, action, 'en').allowed).toBe(false);
      expect(evaluateActionGate({ role: 'billing_clerk' }, action, 'en').allowed).toBe(false);
      expect(evaluateActionGate({ role: 'production_supervisor' }, action, 'en').allowed).toBe(false);
      expect(evaluateActionGate({ role: 'viewer' }, action, 'en').allowed).toBe(false);
    }
  });
});
