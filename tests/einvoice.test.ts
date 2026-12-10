import { afterEach, describe, expect, it } from 'vitest';
import {
  buildIrnHashInput,
  buildNicEinvoiceJsonPayload,
  buildNicSimulationSidecarPayload,
  buildSimulatedIrnMatrix,
  buildSimulatedQrPayload,
  computeFinancialYear,
  computeSimulatedAckNumber,
  computeSimulatedIrn,
  EINVOICE_SIMULATION_DISCLAIMER,
  evaluateEinvoiceReadiness,
  sha256Hex
} from '../src/rules/einvoice';
import { Clock } from '../src/rules/clock';
import { DEFAULT_TAX_SETTINGS, TaxSettings } from '../src/rules/tax';
import { Customer, InventoryItem, Invoice, SalesOrder, Warehouse } from '../src/types';

const SAMPLE_WAREHOUSE: Warehouse = {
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

const SAMPLE_B2B_CUSTOMER: Customer = {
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
  gstin: '27AAAAA1111A1ZW'
};

const SAMPLE_B2C_CUSTOMER: Customer = {
  id: 'cust-b2c',
  name: 'Walk-in Retail Buyer',
  email: 'walkin@example.com',
  contact: '+91 90000 00000',
  address: 'Andheri, Mumbai, MH',
  city: 'Mumbai',
  state: 'Maharashtra',
  stateCode: '27',
  pin: '400053'
};

const SAMPLE_INVENTORY: InventoryItem[] = [
  {
    id: 'item-1',
    name: 'Fabric (Cotton)',
    sku: 'FAB-COT-001',
    categoryId: 'cat-1',
    currentStock: 500,
    minStock: 100,
    dailyConsumption: 20,
    leadTime: 5,
    safetyStock: 50,
    unit: 'kg',
    uqc: 'KGS',
    hsnCode: '5208',
    gstRate: 5
  },
  {
    id: 'item-2',
    name: 'Buttons (Standard)',
    sku: 'BTN-STD-001',
    categoryId: 'cat-3',
    currentStock: 1000,
    minStock: 200,
    dailyConsumption: 50,
    leadTime: 7,
    safetyStock: 100,
    unit: 'pcs',
    uqc: 'PCS',
    hsnCode: '960621',
    gstRate: 18
  }
];

function makeInvoice(overrides: Partial<Invoice> = {}): Invoice {
  return {
    id: 'INV-2026-001',
    orderId: 'SO-001',
    orderType: 'sales',
    date: '2026-05-15',
    dueDate: '2026-05-29',
    totalAmount: 26250,
    paidAmount: 0,
    status: 'unpaid',
    taxableAmount: 25000,
    cgst: 625,
    sgst: 625,
    igst: 0,
    irnGenerated: false,
    lines: [
      {
        itemId: 'item-1',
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
    ],
    ...overrides
  };
}

const SAMPLE_ORDER: SalesOrder = {
  id: 'SO-001',
  customerId: 'cust-1',
  customerName: 'Elite Apparels',
  date: '2026-05-15',
  status: 'pending',
  items: [{ itemId: 'item-1', quantity: 100, rate: 250 }],
  totalAmount: 26250
};

describe('Simulated E-Invoice / IRN Engine (SHA-256, Readiness, NIC v1.1 Draft)', () => {
  afterEach(() => {
    Clock.resetClock();
  });

  it('computes exact FIPS 180-4 SHA-256 test vectors', () => {
    expect(sha256Hex('')).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    expect(sha256Hex('abc')).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    expect(sha256Hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
    );
  });

  it('computes Indian Financial Year across March 31 / April 1 boundary', () => {
    expect(computeFinancialYear('2026-03-31')).toBe('2025-26');
    expect(computeFinancialYear('2026-04-01')).toBe('2026-27');
    expect(computeFinancialYear('2026-01-15')).toBe('2025-26');
    expect(computeFinancialYear('2026-12-31')).toBe('2026-27');
  });

  it('produces deterministic 64-char hex simulated IRN and 15-digit simulated Ack No', () => {
    const input = {
      sellerGstin: '27aaaaa0000a1z2',
      financialYear: '2026-27',
      docType: 'INV' as const,
      docNo: 'inv-2026-001'
    };
    const irnA = computeSimulatedIrn(input);
    const irnB = computeSimulatedIrn({
      sellerGstin: '27AAAAA0000A1Z2',
      financialYear: '2026-27',
      docType: 'INV',
      docNo: 'INV-2026-001'
    });
    const irnDifferentDoc = computeSimulatedIrn({ ...input, docNo: 'INV-2026-002' });

    expect(irnA).toMatch(/^[0-9a-f]{64}$/);
    expect(irnA).toBe(irnB);
    expect(irnA).toBe(sha256Hex(buildIrnHashInput(input)));
    expect(irnA).not.toBe(irnDifferentDoc);

    const ackNo = computeSimulatedAckNumber(irnA);
    expect(ackNo).toMatch(/^\d{15}$/);
    expect(ackNo).toBe(computeSimulatedAckNumber(irnB));
  });

  it('marks valid B2B invoice as ready for simulation', () => {
    const result = evaluateEinvoiceReadiness({
      invoice: makeInvoice(),
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY,
      taxSettings: DEFAULT_TAX_SETTINGS
    });

    expect(result.status).toBe('ready');
    expect(result.canSimulate).toBe(true);
    expect(result.blockingReasons).toEqual([]);
    expect(result.financialYear).toBe('2026-27');
  });

  it('marks unregistered B2C invoice as not_applicable and blocks simulation', () => {
    const result = evaluateEinvoiceReadiness({
      invoice: makeInvoice(),
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2C_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY,
      taxSettings: DEFAULT_TAX_SETTINGS
    });

    expect(result.status).toBe('not_applicable');
    expect(result.canSimulate).toBe(false);
    expect(result.checks.find(c => c.key === 'b2bApplicability')?.passed).toBe(false);
  });

  it('blocks invalid buyer GSTIN, long invoice IDs, draft/void invoices, and incomplete seller profile', () => {
    const badBuyer = evaluateEinvoiceReadiness({
      invoice: makeInvoice(),
      order: SAMPLE_ORDER,
      customer: { ...SAMPLE_B2B_CUSTOMER, gstin: 'INVALID-GSTIN' },
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });
    expect(badBuyer.status).toBe('blocked');
    expect(badBuyer.checks.find(c => c.key === 'buyerGstin')?.passed).toBe(false);

    const longInvNo = evaluateEinvoiceReadiness({
      invoice: makeInvoice({ id: 'INV-2026-TOO-LONG-99999' }),
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });
    expect(longInvNo.status).toBe('blocked');
    expect(longInvNo.checks.find(c => c.key === 'invoiceNumber')?.passed).toBe(false);

    const draftInv = evaluateEinvoiceReadiness({
      invoice: makeInvoice({ status: 'draft' }),
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });
    expect(draftInv.status).toBe('blocked');
    expect(draftInv.checks.find(c => c.key === 'invoiceStatus')?.passed).toBe(false);

    const incompleteSeller = evaluateEinvoiceReadiness({
      invoice: makeInvoice(),
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: { ...SAMPLE_WAREHOUSE, gstin: '', pin: '' },
      inventory: SAMPLE_INVENTORY
    });
    expect(incompleteSeller.status).toBe('blocked');
    expect(incompleteSeller.checks.find(c => c.key === 'sellerDetails')?.passed).toBe(false);
  });

  it('enforces HSN digit length per turnover band and effective-date GST slab validity', () => {
    const highTurnover: TaxSettings = {
      ...DEFAULT_TAX_SETTINGS,
      turnoverBand: 'above_5_cr'
    };
    const fourDigitHsnBlocked = evaluateEinvoiceReadiness({
      invoice: makeInvoice(), // HSN 5208 (4 digits)
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY,
      taxSettings: highTurnover
    });
    expect(fourDigitHsnBlocked.status).toBe('blocked');
    expect(fourDigitHsnBlocked.checks.find(c => c.key === 'hsnCodes')?.passed).toBe(false);

    // Post-reform invoice with legacy 28% rate must be blocked
    const postReformLegacyRate = evaluateEinvoiceReadiness({
      invoice: makeInvoice({
        date: '2026-05-15',
        lines: [
          {
            itemId: 'item-2',
            itemName: 'Buttons',
            hsnCode: '960621',
            uqc: 'PCS',
            quantity: 10,
            unitPrice: 100,
            taxableAmount: 1000,
            gstRate: 28,
            cgst: 140,
            sgst: 140,
            igst: 0,
            lineTotal: 1280
          }
        ]
      }),
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });
    expect(postReformLegacyRate.status).toBe('blocked');
    expect(postReformLegacyRate.checks.find(c => c.key === 'gstRates')?.passed).toBe(false);

    // Pre-22 Sep 2025 historical invoice with 28% rate remains valid
    const preReformLegacyRate = evaluateEinvoiceReadiness({
      invoice: makeInvoice({
        date: '2025-09-10',
        lines: [
          {
            itemId: 'item-2',
            itemName: 'Buttons',
            hsnCode: '960621',
            uqc: 'PCS',
            quantity: 10,
            unitPrice: 100,
            taxableAmount: 1000,
            gstRate: 28,
            cgst: 140,
            sgst: 140,
            igst: 0,
            lineTotal: 1280
          }
        ]
      }),
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });
    expect(preReformLegacyRate.status).toBe('ready');
    expect(preReformLegacyRate.checks.find(c => c.key === 'gstRates')?.passed).toBe(true);
  });

  it('builds pure NIC Schema v1.1 draft JSON payload separately from simulation sidecar and QR preview matrix', () => {
    const irn = computeSimulatedIrn({
      sellerGstin: SAMPLE_WAREHOUSE.gstin!,
      financialYear: '2026-27',
      docType: 'INV',
      docNo: 'INV-2026-001'
    });
    const ackNo = computeSimulatedAckNumber(irn);
    const inv = makeInvoice({ irnGenerated: true, irn, ackNumber: ackNo, ackDate: '2026-05-15 10:00:00' });

    const payload = buildNicEinvoiceJsonPayload({
      invoice: inv,
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });

    // Main NIC JSON must contain ONLY official NIC v1.1 top-level keys (no custom/simulation keys)
    expect(Object.keys(payload).sort()).toEqual([
      'BuyerDtls',
      'DocDtls',
      'ItemList',
      'SellerDtls',
      'TranDtls',
      'ValDtls',
      'Version'
    ]);
    expect('_simulationNotice' in payload).toBe(false);
    expect('SimulatedReference' in payload).toBe(false);
    expect(payload.Version).toBe('1.1');
    expect(payload.TranDtls.SupTyp).toBe('B2B');
    expect(payload.DocDtls).toEqual({ Typ: 'INV', No: 'INV-2026-001', Dt: '15/05/2026' });
    expect(payload.SellerDtls.Gstin).toBe('27AAAAA0000A1Z2');
    expect(payload.SellerDtls.Loc).toBe('Mumbai');
    expect(payload.BuyerDtls.Gstin).toBe('27AAAAA1111A1ZW');
    expect(payload.BuyerDtls.Loc).toBe('Mumbai');
    expect(payload.ItemList).toHaveLength(1);
    expect(payload.ItemList[0].HsnCd).toBe('5208');
    expect(payload.ValDtls).toEqual({
      AssVal: 25000,
      CgstVal: 625,
      SgstVal: 625,
      IgstVal: 0,
      TotInvVal: 26250
    });

    // Simulation metadata lives in companion sidecar JSON
    const sidecar = buildNicSimulationSidecarPayload({
      invoice: inv,
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });
    expect(sidecar._simulationNotice).toBe(EINVOICE_SIMULATION_DISCLAIMER);
    expect(sidecar.draftFileName).toBe('NIC_v1.1_Draft_INV-2026-001.json');
    expect(sidecar.SimulatedReference).toEqual({
      Simulated: true,
      Irn: irn,
      AckNo: ackNo,
      AckDt: '2026-05-15 10:00:00',
      FinancialYear: '2026-27',
      Timezone: 'Asia/Kolkata'
    });

    const qrData = buildSimulatedQrPayload({
      invoice: inv,
      order: SAMPLE_ORDER,
      customer: SAMPLE_B2B_CUSTOMER,
      sellerWarehouse: SAMPLE_WAREHOUSE,
      inventory: SAMPLE_INVENTORY
    });
    expect(qrData.Simulated).toBe(true);
    expect(qrData.MainHsnCode).toBe('5208');
    expect(qrData.Irn).toBe(irn);

    const matrix1 = buildSimulatedIrnMatrix(irn, 9);
    const matrix2 = buildSimulatedIrnMatrix(irn, 9);
    expect(matrix1).toHaveLength(9);
    expect(matrix1[0]).toHaveLength(9);
    expect(matrix1).toEqual(matrix2);
  });
});
