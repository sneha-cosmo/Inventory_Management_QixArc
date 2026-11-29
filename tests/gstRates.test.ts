import { describe, it, expect, afterEach } from 'vitest';
import { Clock } from '../src/rules/clock';
import {
  GST_RATE_EFFECTIVE_DATE,
  PRE_REFORM_GST_RATES,
  POST_REFORM_GST_RATES,
  getValidGstRatesForDate,
  getCurrentValidGstRates,
  isValidGstRateForDate,
  isOutdatedGstRate,
  getGstRateDropdownOptions,
  buildGstr1SlabBreakdown,
  buildGstr1HsnSummary,
  getActiveTallyGstRates
} from '../src/rules/gstRates';
import { createInvoiceFromSalesOrder } from '../src/rules/invoice';
import { validateBulkImportRows } from '../src/utils/bulkImport';
import { Customer, InventoryItem, Invoice, SalesOrder } from '../src/types';

describe('Statutory GST Rate Schedule (effective 22 September 2025)', () => {
  afterEach(() => {
    Clock.resetClock();
  });

  it('returns pre-reform rates before 22 Sep 2025 and post-reform rates on/after 22 Sep 2025', () => {
    expect(GST_RATE_EFFECTIVE_DATE).toBe('2025-09-22');

    // Day before effective date
    expect(getValidGstRatesForDate('2025-09-21')).toEqual([0, 0.25, 1.5, 3, 5, 12, 18, 28]);
    expect(isValidGstRateForDate(12, '2025-09-21')).toBe(true);
    expect(isValidGstRateForDate(28, '2025-09-21')).toBe(true);
    expect(isValidGstRateForDate(40, '2025-09-21')).toBe(false);

    // On effective date
    expect(getValidGstRatesForDate('2025-09-22')).toEqual([0, 0.25, 1.5, 3, 5, 18, 40]);
    expect(isValidGstRateForDate(40, '2025-09-22')).toBe(true);
    expect(isValidGstRateForDate(12, '2025-09-22')).toBe(false);
    expect(isValidGstRateForDate(28, '2025-09-22')).toBe(false);

    // Well after effective date
    expect(getValidGstRatesForDate('2026-11-07')).toEqual([...POST_REFORM_GST_RATES]);
    expect(getValidGstRatesForDate('2024-04-01')).toEqual([...PRE_REFORM_GST_RATES]);
  });

  it('populates GST dropdown options from the injected Clock date', () => {
    Clock.setCurrentDate('2025-09-10T10:00:00Z');
    const preOptions = getGstRateDropdownOptions().map(o => o.value);
    expect(preOptions).toEqual([0, 0.25, 1.5, 3, 5, 12, 18, 28]);
    expect(getCurrentValidGstRates()).toEqual([0, 0.25, 1.5, 3, 5, 12, 18, 28]);

    Clock.setCurrentDate('2026-11-07T10:00:00Z');
    const postOptions = getGstRateDropdownOptions().map(o => o.value);
    expect(postOptions).toEqual([0, 0.25, 1.5, 3, 5, 18, 40]);
    expect(getCurrentValidGstRates()).toEqual([0, 0.25, 1.5, 3, 5, 18, 40]);
  });

  it('flags legacy 12% and 28% item rates as outdated on/after 22 Sep 2025 without mutating items', () => {
    Clock.setCurrentDate('2026-11-07T10:00:00Z');

    const items: InventoryItem[] = [
      {
        id: 'legacy-12',
        name: 'Processed Denim',
        sku: 'DNM-12',
        categoryId: '1',
        currentStock: 50,
        minStock: 10,
        dailyConsumption: 2,
        leadTime: 5,
        safetyStock: 5,
        unit: 'm',
        gstRate: 12
      },
      {
        id: 'legacy-28',
        name: 'Luxury Trim',
        sku: 'LUX-28',
        categoryId: '1',
        currentStock: 20,
        minStock: 5,
        dailyConsumption: 1,
        leadTime: 7,
        safetyStock: 2,
        unit: 'pcs',
        gstRate: 28
      },
      {
        id: 'current-18',
        name: 'Standard Zipper',
        sku: 'ZIP-18',
        categoryId: '1',
        currentStock: 100,
        minStock: 20,
        dailyConsumption: 5,
        leadTime: 3,
        safetyStock: 10,
        unit: 'pcs',
        gstRate: 18
      }
    ];

    const flagged = items.filter(i => isOutdatedGstRate(i.gstRate));
    expect(flagged.map(i => i.id)).toEqual(['legacy-12', 'legacy-28']);
    // Existing item rates remain untouched for human review
    expect(items[0].gstRate).toBe(12);
    expect(items[1].gstRate).toBe(28);
    expect(isOutdatedGstRate(40)).toBe(false);
    expect(isOutdatedGstRate(5)).toBe(false);
  });

  it('warns during bulk import on rates not valid today (such as 12% and 28% post-reform)', () => {
    Clock.setCurrentDate('2026-11-07T10:00:00Z');

    const rawRows = [
      { SKU: 'IMP-12', Name: 'Old Slab 12', Unit: 'pcs', 'GST Rate': '12' },
      { SKU: 'IMP-28', Name: 'Old Slab 28', Unit: 'pcs', 'GST Rate': '28' },
      { SKU: 'IMP-40', Name: 'New Slab 40', Unit: 'pcs', 'GST Rate': '40' }
    ];
    const mapping = {
      sku: 'SKU',
      name: 'Name',
      unit: 'Unit',
      gstRate: 'GST Rate'
    };

    const validated = validateBulkImportRows(rawRows, mapping, {
      existingInventory: [],
      existingCategories: [],
      existingWarehouses: [],
      createMissingCategoriesWarehouses: true,
      duplicatePolicy: 'skip'
    });

    expect(validated[0].warnings.some(w => w.includes('12%') && w.includes('not in standard GST rates'))).toBe(true);
    expect(validated[1].warnings.some(w => w.includes('28%') && w.includes('not in standard GST rates'))).toBe(true);
    expect(validated[2].warnings.some(w => w.includes('GST Rate'))).toBe(false);
  });

  it('allows an old pre-reform invoice to keep 28% and never recalculates stored lines', () => {
    const customer: Customer = {
      id: 'c-1',
      name: 'Heritage Buyer',
      email: 'buyer@example.com',
      contact: '9999999999',
      address: 'Mumbai',
      state: 'Maharashtra',
      gstin: '27AAAAA1111A1Z5'
    };
    const item: InventoryItem = {
      id: 'item-lux',
      name: 'Luxury Fabric',
      sku: 'LUX-01',
      categoryId: '1',
      currentStock: 100,
      minStock: 10,
      dailyConsumption: 2,
      leadTime: 4,
      safetyStock: 5,
      unit: 'm',
      hsnCode: '5407',
      gstRate: 28
    };
    const oldOrder: SalesOrder = {
      id: 'SO-OLD-1',
      customerId: 'c-1',
      customerName: 'Heritage Buyer',
      date: '2025-08-15',
      items: [{ itemId: 'item-lux', quantity: 10, rate: 1000 }],
      status: 'delivered',
      totalAmount: 12800
    };

    const res = createInvoiceFromSalesOrder({
      id: 'INV-OLD-1',
      salesOrder: oldOrder,
      customer,
      inventory: [item],
      invoiceDate: '2025-08-15',
      dueDate: '2025-08-29'
    });

    expect(res.valid).toBe(true);
    if (!res.valid || !res.invoice) return;

    expect(res.invoice.lines).toHaveLength(1);
    expect(res.invoice.lines?.[0].gstRate).toBe(28);
    expect(res.invoice.cgst).toBe(1400);
    expect(res.invoice.sgst).toBe(1400);
    expect(res.invoice.totalAmount).toBe(12800);

    // Even if item master is later updated to 40%, GSTR-1 breakdown reads the stored 28% line
    const updatedInventory: InventoryItem[] = [{ ...item, gstRate: 40 }];
    const breakdown = buildGstr1SlabBreakdown([res.invoice], [oldOrder], updatedInventory, [customer]);
    expect(breakdown).toHaveLength(1);
    expect(breakdown[0].rate).toBe(28);
    expect(breakdown[0].taxable).toBe(10000);
    expect(breakdown[0].tax).toBe(2800);
  });

  it('rejects new post-reform invoices carrying 12% or 28% lines', () => {
    const customer: Customer = {
      id: 'c-1',
      name: 'Modern Buyer',
      email: 'buyer@example.com',
      contact: '9999999999',
      address: 'Mumbai',
      state: 'Maharashtra'
    };
    const items: InventoryItem[] = [
      {
        id: 'i-12',
        name: 'Item 12',
        sku: 'I12',
        categoryId: '1',
        currentStock: 50,
        minStock: 5,
        dailyConsumption: 1,
        leadTime: 2,
        safetyStock: 2,
        unit: 'pcs',
        gstRate: 12
      },
      {
        id: 'i-28',
        name: 'Item 28',
        sku: 'I28',
        categoryId: '1',
        currentStock: 50,
        minStock: 5,
        dailyConsumption: 1,
        leadTime: 2,
        safetyStock: 2,
        unit: 'pcs',
        gstRate: 28
      }
    ];

    const so12: SalesOrder = {
      id: 'SO-NEW-12',
      customerId: 'c-1',
      customerName: 'Modern Buyer',
      date: '2025-10-01',
      items: [{ itemId: 'i-12', quantity: 5, rate: 100 }],
      status: 'pending',
      totalAmount: 560
    };
    const res12 = createInvoiceFromSalesOrder({
      id: 'INV-NEW-12',
      salesOrder: so12,
      customer,
      inventory: items,
      invoiceDate: '2025-10-01'
    });
    expect(res12.valid).toBe(false);
    if (!res12.valid) {
      expect(res12.invalidRates).toContain(12);
    }

    const so28: SalesOrder = {
      id: 'SO-NEW-28',
      customerId: 'c-1',
      customerName: 'Modern Buyer',
      date: '2025-10-01',
      items: [{ itemId: 'i-28', quantity: 2, rate: 500 }],
      status: 'pending',
      totalAmount: 1280
    };
    const res28 = createInvoiceFromSalesOrder({
      id: 'INV-NEW-28',
      salesOrder: so28,
      customer,
      inventory: items,
      invoiceDate: '2025-10-01'
    });
    expect(res28.valid).toBe(false);
    if (!res28.valid) {
      expect(res28.invalidRates).toContain(28);
    }
  });

  it('builds GSTR-1 slab breakdown and HSN summary dynamically with 5%, 18%, and 40% lines', () => {
    const customer: Customer = {
      id: 'c-intra',
      name: 'Local Retailers',
      email: 'local@example.com',
      contact: '9876543210',
      address: 'Pune',
      state: 'Maharashtra',
      gstin: '27BBBBB2222B1Z2'
    };
    const inventory: InventoryItem[] = [
      {
        id: 'p5',
        name: 'Cotton Fabric',
        sku: 'FAB-5',
        categoryId: '1',
        currentStock: 100,
        minStock: 10,
        dailyConsumption: 2,
        leadTime: 3,
        safetyStock: 5,
        unit: 'm',
        hsnCode: '5208',
        gstRate: 5
      },
      {
        id: 'p18',
        name: 'Metal Zippers',
        sku: 'ZIP-18',
        categoryId: '1',
        currentStock: 200,
        minStock: 20,
        dailyConsumption: 5,
        leadTime: 3,
        safetyStock: 10,
        unit: 'pcs',
        hsnCode: '9607',
        gstRate: 18
      },
      {
        id: 'p40',
        name: 'Luxury Couture Trim',
        sku: 'LUX-40',
        categoryId: '1',
        currentStock: 50,
        minStock: 5,
        dailyConsumption: 1,
        leadTime: 5,
        safetyStock: 2,
        unit: 'pcs',
        hsnCode: '5810',
        gstRate: 40
      }
    ];
    const order: SalesOrder = {
      id: 'SO-MULTI',
      customerId: 'c-intra',
      customerName: 'Local Retailers',
      date: '2026-01-15',
      items: [
        { itemId: 'p5', quantity: 10, rate: 100 },   // 1000 @ 5% = 50
        { itemId: 'p18', quantity: 10, rate: 200 },  // 2000 @ 18% = 360
        { itemId: 'p40', quantity: 5, rate: 400 }    // 2000 @ 40% = 800
      ],
      status: 'delivered',
      totalAmount: 6210
    };

    const created = createInvoiceFromSalesOrder({
      id: 'INV-MULTI',
      salesOrder: order,
      customer,
      inventory,
      invoiceDate: '2026-01-15'
    });
    expect(created.valid).toBe(true);
    if (!created.valid || !created.invoice) return;

    const invoices: Invoice[] = [created.invoice];
    const breakdown = buildGstr1SlabBreakdown(invoices, [order], inventory, [customer]);
    expect(breakdown.map(b => b.rate)).toEqual([5, 18, 40]);
    expect(breakdown[0]).toMatchObject({ rate: 5, taxable: 1000, cgst: 25, sgst: 25, igst: 0, tax: 50, count: 1 });
    expect(breakdown[1]).toMatchObject({ rate: 18, taxable: 2000, cgst: 180, sgst: 180, igst: 0, tax: 360, count: 1 });
    expect(breakdown[2]).toMatchObject({ rate: 40, taxable: 2000, cgst: 400, sgst: 400, igst: 0, tax: 800, count: 1 });

    const hsn = buildGstr1HsnSummary(invoices, [order], inventory, [customer]);
    expect(hsn).toHaveLength(3);
    expect(hsn.find(h => h.hsnCode === '5810')).toMatchObject({ rate: 40, taxableValue: 2000, cgst: 400, sgst: 400 });

    const tallyRates = getActiveTallyGstRates(invoices, inventory, '2026-01-15');
    expect(tallyRates).toContain(5);
    expect(tallyRates).toContain(18);
    expect(tallyRates).toContain(40);
    expect(tallyRates).not.toContain(12);
    expect(tallyRates).not.toContain(28);
  });
});
