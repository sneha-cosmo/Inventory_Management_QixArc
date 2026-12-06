import { afterEach, describe, expect, it } from 'vitest';
import {
  computeGstinCheckChar,
  mapUnitToUqc,
  OFFICIAL_GST_UQC_CODES,
  resolveOfficialGstUqc,
  UNIT_TO_UQC_MAP,
  validateGstin
} from '../src/rules/tax';
import {
  buildNicEinvoiceJsonPayload,
  buildNicSimulationSidecarPayload,
  evaluateEinvoiceReadiness,
  getNicDraftFileName,
  getNicSimulationSidecarFileName,
  normalizeNicAckDate
} from '../src/rules/einvoice';
import {
  createSeedData,
  INITIAL_CUSTOMERS,
  INITIAL_INVENTORY,
  INITIAL_SUPPLIERS,
  INITIAL_WAREHOUSES
} from '../src/constants';
import { SAMPLE_PRODUCTS_POOL } from '../src/features/import/sampleFile';
import { validateBulkImportRows } from '../src/utils/bulkImport';
import { Clock } from '../src/rules/clock';
import { Customer, InventoryItem, Invoice, SalesOrder, Warehouse } from '../src/types';

describe('Job 3: NIC v1.1 JSON, Official GST UQC, City (Loc), and GSTIN Mod-36 Checksum', () => {
  afterEach(() => {
    Clock.resetClock();
    Clock.resetTimezone();
  });

  describe('1. GSTIN Mod-36 Check Character Validation', () => {
    it('accepts official valid GSTIN 27AAPFU0939F1ZV and rejects invalid check digits', () => {
      expect(computeGstinCheckChar('27AAPFU0939F1Z')).toBe('V');
      expect(validateGstin('27AAPFU0939F1ZV').valid).toBe(true);

      // Previously invalid demo GSTINs must now fail checksum verification
      const bad1 = validateGstin('27AAAAA0000A1Z5');
      expect(bad1.valid).toBe(false);
      expect(bad1.reason).toContain("expected '2'");

      const bad2 = validateGstin('27BBBBB2222B2Z2');
      expect(bad2.valid).toBe(false);
      expect(bad2.reason).toContain("expected 'G'");

      // Altering the 15th check character of a valid GSTIN must fail
      const altered = validateGstin('27AAPFU0939F1ZA');
      expect(altered.valid).toBe(false);
      expect(altered.reason).toContain("expected 'V'");
    });

    it('ensures every seed warehouse, customer, supplier, and e-way bill GSTIN passes mod-36 validation', () => {
      for (const wh of INITIAL_WAREHOUSES) {
        expect(wh.gstin).toBeTruthy();
        expect(validateGstin(wh.gstin!).valid).toBe(true);
        expect(wh.city && wh.city.trim().length > 0).toBe(true);
      }

      for (const cust of INITIAL_CUSTOMERS) {
        if (cust.gstin) {
          expect(validateGstin(cust.gstin).valid).toBe(true);
        }
        expect(cust.city && cust.city.trim().length > 0).toBe(true);
      }

      for (const sup of INITIAL_SUPPLIERS) {
        if (sup.gstin) {
          expect(validateGstin(sup.gstin).valid).toBe(true);
        }
      }

      const seed = createSeedData();
      for (const ewb of seed.ewayBills) {
        expect(validateGstin(ewb.fromGstin).valid).toBe(true);
        expect(validateGstin(ewb.toGstin).valid).toBe(true);
      }
    });
  });

  describe('2. Pure NIC v1.1 Draft JSON vs Simulation Sidecar Split & AckDt', () => {
    const sellerWh: Warehouse = {
      id: 'wh-1',
      name: 'Main Warehouse',
      legalName: 'InvPredict Manufacturing Central Hub',
      location: 'Mumbai',
      city: 'Mumbai',
      gstin: '27AAAAA0000A1Z2',
      addressLines: ['Plot 12, Industrial Area, Andheri East'],
      stateCode: '27',
      state: 'Maharashtra',
      pin: '400001'
    };

    const buyerCust: Customer = {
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
      gstin: '27BBBBB2222B2ZG'
    };

    const threadItem: InventoryItem = {
      id: '2',
      name: 'Thread (Polyester)',
      sku: 'THR-POL-001',
      categoryId: 'cat-2',
      currentStock: 80,
      minStock: 100,
      dailyConsumption: 50,
      leadTime: 3,
      safetyStock: 40,
      unit: 'cones',
      uqc: 'CON', // Deliberately legacy invalid code to verify NIC export sanitizer
      hsnCode: '5401',
      gstRate: 5
    };

    const order: SalesOrder = {
      id: 'SO-NIC-1',
      customerId: 'cust-2',
      customerName: 'Global Textiles',
      date: '2026-06-10',
      status: 'delivered',
      items: [{ itemId: '2', quantity: 50, rate: 100 }],
      totalAmount: 5250
    };

    const invoice: Invoice = {
      id: 'INV-NIC-1',
      orderId: 'SO-NIC-1',
      orderType: 'sales',
      date: '2026-06-10',
      dueDate: '2026-06-24',
      totalAmount: 5250,
      paidAmount: 0,
      status: 'unpaid',
      taxableAmount: 5000,
      cgst: 125,
      sgst: 125,
      igst: 0,
      lines: [
        {
          itemId: '2',
          itemName: 'Thread (Polyester)',
          hsnCode: '5401',
          uqc: 'CON',
          quantity: 50,
          unitPrice: 100,
          taxableAmount: 5000,
          gstRate: 5,
          cgst: 125,
          sgst: 125,
          igst: 0,
          lineTotal: 5250
        }
      ]
    };

    it('emits ONLY official NIC v1.1 schema keys in primary draft JSON and places simulation metadata in sidecar', () => {
      Clock.setBusinessTimezone('Asia/Kolkata');
      Clock.setCurrentDate(new Date('2026-06-10T05:15:30Z')); // 10:45:30 IST

      const draft = buildNicEinvoiceJsonPayload({
        invoice,
        order,
        customer: buyerCust,
        sellerWarehouse: sellerWh,
        inventory: [threadItem]
      });

      expect(Object.keys(draft).sort()).toEqual([
        'BuyerDtls',
        'DocDtls',
        'ItemList',
        'SellerDtls',
        'TranDtls',
        'ValDtls',
        'Version'
      ]);
      expect('_simulationNotice' in draft).toBe(false);
      expect('SimulatedReference' in draft).toBe(false);

      // SellerDtls.Loc and BuyerDtls.Loc must be City (Mumbai / Pune), NOT State (Maharashtra)
      expect(draft.SellerDtls.Loc).toBe('Mumbai');
      expect(draft.SellerDtls.Loc).not.toBe('Maharashtra');
      expect(draft.BuyerDtls.Loc).toBe('Pune');
      expect(draft.BuyerDtls.Loc).not.toBe('Maharashtra');

      // ItemList Unit must NEVER emit 'CON'; legacy 'CON' is sanitized to 'NOS'
      expect(draft.ItemList[0].Unit).toBe('NOS');
      expect(draft.ItemList[0].Unit).not.toBe('CON');

      // Sidecar carries simulation disclaimer + reference with YYYY-MM-DD HH:mm:ss AckDt in business timezone
      const sidecar = buildNicSimulationSidecarPayload({
        invoice,
        order,
        customer: buyerCust,
        sellerWarehouse: sellerWh,
        inventory: [threadItem]
      });

      expect(getNicDraftFileName('INV-NIC-1')).toBe('NIC_v1.1_Draft_INV-NIC-1.json');
      expect(getNicSimulationSidecarFileName('INV-NIC-1')).toBe('NIC_v1.1_Draft_INV-NIC-1_simulation.json');
      expect(sidecar._simulationNotice).toContain('SIMULATED DRAFT');
      expect(sidecar.draftFileName).toBe('NIC_v1.1_Draft_INV-NIC-1.json');
      expect(sidecar.SimulatedReference.Simulated).toBe(true);
      expect(sidecar.SimulatedReference.AckDt).toBe('2026-06-10 10:45:30');
      expect(sidecar.SimulatedReference.AckDt).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
      expect(sidecar.SimulatedReference.Timezone).toBe('Asia/Kolkata');
    });

    it('normalizes legacy slash-formatted AckDt to NIC YYYY-MM-DD HH:mm:ss format', () => {
      expect(normalizeNicAckDate('2026/06/10 14:22:09')).toBe('2026-06-10 14:22:09');
    });

    it('blocks E-Invoice readiness when seller city or buyer city is missing or GSTIN checksum fails', () => {
      const missingBuyerCity = evaluateEinvoiceReadiness({
        invoice,
        order,
        customer: { ...buyerCust, city: '' },
        sellerWarehouse: sellerWh,
        inventory: [threadItem]
      });
      expect(missingBuyerCity.status).toBe('blocked');
      expect(missingBuyerCity.canSimulate).toBe(false);
      expect(missingBuyerCity.checks.find(c => c.key === 'buyerCity')?.passed).toBe(false);

      const missingSellerCity = evaluateEinvoiceReadiness({
        invoice,
        order,
        customer: buyerCust,
        sellerWarehouse: { ...sellerWh, city: '' },
        inventory: [threadItem]
      });
      expect(missingSellerCity.status).toBe('blocked');
      expect(missingSellerCity.checks.find(c => c.key === 'sellerDetails')?.passed).toBe(false);

      const badChecksumBuyer = evaluateEinvoiceReadiness({
        invoice,
        order,
        customer: { ...buyerCust, gstin: '27BBBBB2222B2Z2' }, // invalid check digit
        sellerWarehouse: sellerWh,
        inventory: [threadItem]
      });
      expect(badChecksumBuyer.status).toBe('blocked');
      expect(badChecksumBuyer.checks.find(c => c.key === 'buyerGstin')?.passed).toBe(false);
      expect(badChecksumBuyer.checks.find(c => c.key === 'buyerGstin')?.message).toContain("expected 'G'");
    });
  });

  describe('3. Official GST UQC Mapping (No CON Anywhere)', () => {
    it('excludes CON from OFFICIAL_GST_UQC_CODES and UNIT_TO_UQC_MAP, maps cones -> NOS and unknown -> OTH with warnings', () => {
      expect(OFFICIAL_GST_UQC_CODES.has('CON')).toBe(false);
      expect(Object.values(UNIT_TO_UQC_MAP)).not.toContain('CON');

      const conesRes = mapUnitToUqc('cones');
      expect(conesRes.uqc).toBe('NOS');
      expect(conesRes.warning).toContain('NOS');
      expect(conesRes.warning).toContain('CON');

      const conCodeRes = mapUnitToUqc('CON');
      expect(conCodeRes.uqc).toBe('NOS');
      expect(conCodeRes.warning).toContain('CON');

      const unknownRes = mapUnitToUqc('bobbins-custom');
      expect(unknownRes.uqc).toBe('OTH');
      expect(unknownRes.warning).toContain('OTH');

      expect(resolveOfficialGstUqc('CON')).toBe('NOS');
      expect(resolveOfficialGstUqc('cones')).toBe('NOS');
      expect(resolveOfficialGstUqc('unknown-unit')).toBe('OTH');
    });

    it('ensures neither INITIAL_INVENTORY nor SAMPLE_PRODUCTS_POOL uses CON', () => {
      for (const item of INITIAL_INVENTORY) {
        expect(item.uqc).not.toBe('CON');
        if (item.uqc) {
          expect(OFFICIAL_GST_UQC_CODES.has(item.uqc)).toBe(true);
        }
      }
      for (const prod of SAMPLE_PRODUCTS_POOL) {
        expect(prod.uqc).not.toBe('CON');
        expect(OFFICIAL_GST_UQC_CODES.has(prod.uqc)).toBe(true);
      }
    });

    it('warns and remaps CON -> NOS during bulk import when UQC column explicitly contains CON', () => {
      const validated = validateBulkImportRows(
        [
          {
            SKU: 'THR-IMP-01',
            'Item Name': 'Imported Thread',
            Category: 'Threads',
            Unit: 'cones',
            UQC: 'CON',
            'Current Stock': '50',
            'Minimum Threshold': '10',
            'Lead Time (days)': '3'
          }
        ],
        {
          sku: 'SKU',
          name: 'Item Name',
          category: 'Category',
          unit: 'Unit',
          uqc: 'UQC',
          currentStock: 'Current Stock',
          minStock: 'Minimum Threshold',
          leadTime: 'Lead Time (days)'
        },
        {
          existingCategories: [{ id: 'cat-2', name: 'Threads' }],
          existingWarehouses: INITIAL_WAREHOUSES
        }
      );

      expect(validated[0].isValid).toBe(true);
      expect(validated[0].data.uqc).toBe('NOS');
      expect(validated[0].warnings.some(w => w.includes("'CON'") && w.includes("'NOS'"))).toBe(true);
    });
  });
});
