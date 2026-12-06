/**
 * Pure Domain Rules: Simulated Indian GST E-Invoice (IRN) Engine,
 * Pre-Flight Readiness Checks, and NIC Schema v1.1 Draft JSON Builder.
 *
 * IMPORTANT: All IRN hashes, acknowledgement references, and JSON payloads
 * produced by this module are LOCAL SIMULATIONS for operational demonstration
 * and validation only. Nothing here connects to, submits to, or is
 * cryptographically signed by the NIC Invoice Registration Portal (IRP).
 * Confirm statutory tax classifications and filings with your accountant.
 */
import { Customer, InventoryItem, Invoice, InvoiceLine, SalesOrder, Warehouse } from '../types';
import { Clock } from './clock';
import { invoiceView } from './derived';
import { getInvoiceEffectiveLines, validateInvoiceLineRates } from './gstRates';
import { validateInvoiceNumber } from './invoice';
import {
  DEFAULT_TAX_SETTINGS,
  resolveOfficialGstUqc,
  TaxSettings,
  validateGstin,
  validateHsnCode
} from './tax';

export const EINVOICE_SIMULATION_DISCLAIMER =
  'SIMULATED DRAFT — NOT SUBMITTED TO OR SIGNED BY NIC IRP. Confirm tax details with your accountant before official filing.';

// FIPS 180-4 SHA-256 initial hash values (first 32 bits of fractional parts of square roots of first 8 primes)
const SHA256_H0 = [
  0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
  0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19
];

// FIPS 180-4 SHA-256 round constants (first 32 bits of fractional parts of cube roots of first 64 primes)
const SHA256_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2
];

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * Pure synchronous FIPS 180-4 SHA-256 implementation returning a 64-character lowercase hex digest.
 * Works identically in browser and Node/Vitest without external dependencies.
 */
export function sha256Hex(message: string): string {
  const bytes = new TextEncoder().encode(message);
  const bitLen = bytes.length * 8;

  // Pad with 0x80, zeros, and 64-bit big-endian bit length so total length is a multiple of 64 bytes
  const totalLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(totalLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(totalLen - 8, highBits, false);
  view.setUint32(totalLen - 4, lowBits, false);

  const hash = SHA256_H0.slice();
  const w = new Uint32Array(64);

  for (let offset = 0; offset < totalLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let [a, b, c, d, e, f, g, h] = hash;

    for (let i = 0; i < 64; i++) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    hash[0] = (hash[0] + a) >>> 0;
    hash[1] = (hash[1] + b) >>> 0;
    hash[2] = (hash[2] + c) >>> 0;
    hash[3] = (hash[3] + d) >>> 0;
    hash[4] = (hash[4] + e) >>> 0;
    hash[5] = (hash[5] + f) >>> 0;
    hash[6] = (hash[6] + g) >>> 0;
    hash[7] = (hash[7] + h) >>> 0;
  }

  return hash.map(word => word.toString(16).padStart(8, '0')).join('');
}

/**
 * Computes the Indian Financial Year string ("YYYY-YY") for a given invoice date
 * (April 1 through March 31). Falls back to Clock's current date if unparseable.
 */
export function computeFinancialYear(invoiceDate: string): string {
  const isoDate = Clock.formatDate(invoiceDate) || Clock.getCurrentDateString();
  const [yearStr, monthStr] = isoDate.split('-');
  const fullYear = Number(yearStr);
  const monthNum = Number(monthStr);

  if (monthNum >= 4) {
    const endShort = String((fullYear + 1) % 100).padStart(2, '0');
    return `${fullYear}-${endShort}`;
  }
  const endShort = String(fullYear % 100).padStart(2, '0');
  return `${fullYear - 1}-${endShort}`;
}

export type EinvoiceDocType = 'INV' | 'CRN' | 'DBN';

export interface SimulatedIrnInput {
  sellerGstin: string;
  financialYear: string;
  docType?: EinvoiceDocType;
  docNo: string;
}

/**
 * Constructs the canonical NIC IRN hash input string:
 * SellerGSTIN + FinancialYear + DocumentType + DocumentNumber
 */
export function buildIrnHashInput(input: SimulatedIrnInput): string {
  const gstin = (input.sellerGstin || '').trim().toUpperCase();
  const fy = (input.financialYear || '').trim();
  const docType = (input.docType || 'INV').trim().toUpperCase();
  const docNo = (input.docNo || '').trim().toUpperCase();
  return `${gstin}${fy}${docType}${docNo}`;
}

/**
 * Computes a deterministic 64-character lowercase SHA-256 simulated IRN
 * from Seller GSTIN, Financial Year, Document Type, and Document Number.
 */
export function computeSimulatedIrn(input: SimulatedIrnInput): string {
  return sha256Hex(buildIrnHashInput(input));
}

/**
 * Computes a deterministic 15-digit simulated acknowledgement number
 * derived from the simulated IRN hex digest (for demo reference only).
 */
export function computeSimulatedAckNumber(irnHex: string): string {
  const slice = (irnHex || '').replace(/[^0-9a-f]/gi, '').slice(0, 12).padEnd(12, '0');
  const numeric = BigInt(`0x${slice}`).toString(10).padStart(15, '0');
  return numeric.slice(0, 15);
}

export type EinvoiceReadinessStatus = 'ready' | 'not_applicable' | 'blocked';

export interface EinvoiceReadinessCheckItem {
  key:
    | 'invoiceStatus'
    | 'b2bApplicability'
    | 'buyerGstin'
    | 'buyerCity'
    | 'sellerDetails'
    | 'invoiceNumber'
    | 'taxableValue'
    | 'hsnCodes'
    | 'gstRates';
  label: string;
  passed: boolean;
  message: string;
}

export interface EinvoiceReadinessInput {
  invoice: Invoice;
  order?: SalesOrder;
  customer?: Customer;
  sellerWarehouse?: Warehouse;
  inventory: InventoryItem[];
  taxSettings?: TaxSettings;
}

export interface EinvoiceReadinessResult {
  status: EinvoiceReadinessStatus;
  canSimulate: boolean;
  checks: EinvoiceReadinessCheckItem[];
  blockingReasons: string[];
  financialYear: string;
  resolvedLines: InvoiceLine[];
}

function resolveSellerState(sellerWarehouse?: Warehouse, taxSettings: TaxSettings = DEFAULT_TAX_SETTINGS): string {
  return sellerWarehouse?.state || taxSettings.homeStateName || 'Maharashtra';
}

function resolveSellerStateCode(sellerWarehouse?: Warehouse, taxSettings: TaxSettings = DEFAULT_TAX_SETTINGS): string {
  return sellerWarehouse?.stateCode || taxSettings.homeStateCode || '27';
}

/**
 * Evaluates statutory pre-flight readiness for NIC e-Invoice IRN simulation.
 * Distinguishes B2C supplies (`not_applicable`) from B2B invoices with
 * missing/invalid fields (`blocked`) and valid B2B invoices (`ready`).
 */
export function evaluateEinvoiceReadiness(input: EinvoiceReadinessInput): EinvoiceReadinessResult {
  const {
    invoice,
    order,
    customer,
    sellerWarehouse,
    inventory,
    taxSettings = DEFAULT_TAX_SETTINGS
  } = input;

  const homeState = resolveSellerState(sellerWarehouse, taxSettings);
  const customerState = customer?.state || homeState;
  const isIntraState = customerState.trim().toLowerCase() === homeState.trim().toLowerCase();
  const inventoryMap = new Map(inventory.map(item => [item.id, item]));
  const resolvedLines = getInvoiceEffectiveLines(invoice, order, inventoryMap, isIntraState);
  const financialYear = computeFinancialYear(invoice.date);

  const checks: EinvoiceReadinessCheckItem[] = [];

  // 1. Invoice status (derived)
  const derivedInvoice = invoiceView(invoice, [], Clock.getCurrentDate());
  const isStatusAllowed = derivedInvoice.status !== 'draft' && derivedInvoice.status !== 'void';
  checks.push({
    key: 'invoiceStatus',
    label: 'Invoice Status',
    passed: isStatusAllowed,
    message: isStatusAllowed
      ? `Active sales invoice (${derivedInvoice.status}).`
      : `E-Invoice cannot be generated for ${derivedInvoice.status} invoices.`
  });

  // 2. B2B applicability (Buyer GSTIN presence)
  const rawBuyerGstin = (customer?.gstin || '').trim();
  const isB2B = rawBuyerGstin.length > 0;
  checks.push({
    key: 'b2bApplicability',
    label: 'B2B Applicability',
    passed: isB2B,
    message: isB2B
      ? 'Registered B2B recipient (GSTIN present).'
      : 'Unregistered consumer (B2C) — NIC e-Invoice IRN applies to B2B supplies, not B2C.'
  });

  // 3. Buyer GSTIN format & mod-36 check character (evaluated when B2B)
  const buyerGstinCheck = isB2B ? validateGstin(rawBuyerGstin) : { valid: false, reason: 'No buyer GSTIN provided.' };
  const buyerGstinValid = isB2B && buyerGstinCheck.valid;
  checks.push({
    key: 'buyerGstin',
    label: 'Buyer GSTIN Format',
    passed: buyerGstinValid,
    message: !isB2B
      ? 'No buyer GSTIN provided.'
      : buyerGstinValid
        ? `Valid 15-character GSTIN (${rawBuyerGstin.toUpperCase()}).`
        : buyerGstinCheck.reason || `Invalid buyer GSTIN format: "${rawBuyerGstin}".`
  });

  // 3b. Buyer City (NIC BuyerDtls.Loc must be a city, not a state)
  const buyerCity = (customer?.city || '').trim();
  const buyerCityValid = buyerCity.length > 0;
  checks.push({
    key: 'buyerCity',
    label: 'Buyer City (Loc)',
    passed: buyerCityValid,
    message: buyerCityValid
      ? `Buyer city set (${buyerCity}).`
      : 'Customer city is missing (required for NIC BuyerDtls.Loc — state name is not accepted).'
  });

  // 4. Seller GSTIN, Legal Name, City, State Code & 6-digit PIN
  const sellerGstin = (sellerWarehouse?.gstin || '').trim();
  const sellerGstinCheck = validateGstin(sellerGstin);
  const sellerGstinValid = sellerGstinCheck.valid;
  const sellerPin = (sellerWarehouse?.pin || '').trim();
  const sellerPinValid = /^\d{6}$/.test(sellerPin);
  const sellerStateCode = (sellerWarehouse?.stateCode || '').trim();
  const sellerStateValid = /^\d{2}$/.test(sellerStateCode);
  const sellerName = (sellerWarehouse?.legalName || sellerWarehouse?.name || '').trim();
  const sellerCity = (sellerWarehouse?.city || '').trim();
  const sellerCityValid = sellerCity.length > 0;
  const sellerReady =
    sellerGstinValid && sellerPinValid && sellerStateValid && sellerName.length > 0 && sellerCityValid;

  const sellerMissing: string[] = [];
  if (!sellerGstinValid) sellerMissing.push(sellerGstinCheck.reason || 'valid seller GSTIN');
  if (!sellerName) sellerMissing.push('legal name');
  if (!sellerCityValid) sellerMissing.push('city');
  if (!sellerStateValid) sellerMissing.push('2-digit state code');
  if (!sellerPinValid) sellerMissing.push('6-digit PIN');

  checks.push({
    key: 'sellerDetails',
    label: 'Supplier Profile',
    passed: sellerReady,
    message: sellerReady
      ? `${sellerName} (${sellerGstin.toUpperCase()}, ${sellerCity}, PIN ${sellerPin}).`
      : `Dispatch warehouse missing ${sellerMissing.join(', ')}.`
  });

  // 5. Invoice number format (<= 16 chars, alphanumeric, /, -)
  const invNumCheck = validateInvoiceNumber(invoice.id);
  checks.push({
    key: 'invoiceNumber',
    label: 'Invoice Number Format',
    passed: invNumCheck.valid,
    message: invNumCheck.valid
      ? `Invoice # ${invoice.id} complies with 16-character NIC limit.`
      : invNumCheck.error || 'Invalid invoice number format.'
  });

  // 6. Positive taxable value & line items
  const totalTaxable = resolvedLines.reduce((sum, l) => sum + (Number(l.taxableAmount) || 0), 0);
  const hasPositiveValue = resolvedLines.length > 0 && totalTaxable > 0;
  checks.push({
    key: 'taxableValue',
    label: 'Line Items & Taxable Value',
    passed: hasPositiveValue,
    message: hasPositiveValue
      ? `${resolvedLines.length} line(s), taxable value ₹${totalTaxable.toLocaleString('en-IN')}.`
      : 'Invoice must contain at least one line item with positive taxable value.'
  });

  // 7. HSN/SAC digit compliance per turnover band
  const invalidHsnItems: string[] = [];
  let requiredDigits = taxSettings.hsnThresholds[taxSettings.turnoverBand] ?? 4;
  for (const line of resolvedLines) {
    const invItem = inventoryMap.get(line.itemId);
    const hsn = (line.hsnCode || invItem?.hsnCode || '').trim();
    const hsnCheck = validateHsnCode(hsn, taxSettings);
    requiredDigits = hsnCheck.requiredDigits;
    if (!hsnCheck.valid) {
      invalidHsnItems.push(`${line.itemName || invItem?.name || line.itemId} (${hsn || 'missing'})`);
    }
  }
  const hsnValid = resolvedLines.length > 0 && invalidHsnItems.length === 0;
  checks.push({
    key: 'hsnCodes',
    label: `HSN/SAC (${requiredDigits}+ digits)`,
    passed: hsnValid,
    message: hsnValid
      ? `All line items meet ${requiredDigits}-digit HSN requirement.`
      : `HSN requires at least ${requiredDigits} digits: ${invalidHsnItems.join(', ')}.`
  });

  // 8. Effective-dated GST slab validation against invoice issue date
  const rateCheck = validateInvoiceLineRates(resolvedLines, invoice.date);
  checks.push({
    key: 'gstRates',
    label: 'Effective-Date GST Slabs',
    passed: rateCheck.valid,
    message: rateCheck.valid
      ? `All line rates are valid for invoice date ${invoice.date}.`
      : rateCheck.errors.join(' ')
  });

  // Determine overall status
  let status: EinvoiceReadinessStatus = 'ready';
  if (!isStatusAllowed) {
    status = 'blocked';
  } else if (!isB2B) {
    status = 'not_applicable';
  } else if (checks.some(c => !c.passed)) {
    status = 'blocked';
  }

  const blockingReasons = checks.filter(c => !c.passed).map(c => c.message);

  return {
    status,
    canSimulate: status === 'ready',
    checks,
    blockingReasons,
    financialYear,
    resolvedLines
  };
}

function formatNicDate(isoDate: string): string {
  const normalized = Clock.formatDate(isoDate) || Clock.getCurrentDateString();
  const [yyyy, mm, dd] = normalized.split('-');
  return `${dd}/${mm}/${yyyy}`;
}

/**
 * Pure NIC e-Invoice Schema v1.1 payload.
 * Contains ONLY official NIC v1.1 schema fields (no custom/simulation metadata keys).
 * Simulation references live in the companion sidecar file produced by buildNicSimulationSidecarPayload().
 */
export interface NicEinvoiceDraftPayload {
  Version: '1.1';
  TranDtls: {
    TaxSch: 'GST';
    SupTyp: 'B2B' | 'B2C';
    RegRev: 'N';
    IgstOnIntra: 'N';
  };
  DocDtls: {
    Typ: EinvoiceDocType;
    No: string;
    Dt: string;
  };
  SellerDtls: {
    Gstin: string;
    LglNm: string;
    TrdNm: string;
    Addr1: string;
    Loc: string;
    Pin: number;
    Stcd: string;
  };
  BuyerDtls: {
    Gstin: string;
    LglNm: string;
    TrdNm: string;
    Pos: string;
    Addr1: string;
    Loc: string;
    Pin: number;
    Stcd: string;
  };
  ItemList: Array<{
    SlNo: string;
    PrdDesc: string;
    IsServc: 'N';
    HsnCd: string;
    Qty: number;
    Unit: string;
    UnitPrice: number;
    TotAmt: number;
    AssAmt: number;
    GstRt: number;
    IgstAmt: number;
    CgstAmt: number;
    SgstAmt: number;
    TotItemVal: number;
  }>;
  ValDtls: {
    AssVal: number;
    CgstVal: number;
    SgstVal: number;
    IgstVal: number;
    TotInvVal: number;
  };
}

export interface NicSimulationSidecarPayload {
  _simulationNotice: string;
  draftFileName: string;
  SimulatedReference: {
    Simulated: true;
    Irn: string;
    AckNo: string;
    AckDt: string;
    FinancialYear: string;
    Timezone: string;
  };
}

/**
 * Formats an AckDt timestamp to NIC IRP convention `YYYY-MM-DD HH:mm:ss`
 * in the configured business timezone.
 */
export function normalizeNicAckDate(rawAckDate?: string): string {
  const trimmed = (rawAckDate || '').trim();
  if (trimmed) {
    const hyphenated = trimmed.replace(/\//g, '-');
    if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(hyphenated)) {
      return hyphenated;
    }
    const formatted = Clock.formatDateTime(trimmed);
    if (formatted) return formatted;
  }
  return Clock.formatDateTime();
}

export function getNicDraftFileName(invoiceId: string): string {
  return `NIC_v1.1_Draft_${invoiceId.replace(/[^A-Za-z0-9_-]/g, '_')}.json`;
}

export function getNicSimulationSidecarFileName(invoiceId: string): string {
  return `NIC_v1.1_Draft_${invoiceId.replace(/[^A-Za-z0-9_-]/g, '_')}_simulation.json`;
}

/**
 * Builds a pure NIC e-Invoice Schema v1.1 draft JSON payload from invoice data.
 * Contains ONLY official NIC v1.1 keys and never recalculates stored lines.
 */
export function buildNicEinvoiceJsonPayload(
  input: EinvoiceReadinessInput
): NicEinvoiceDraftPayload {
  const {
    invoice,
    order,
    customer,
    sellerWarehouse,
    inventory,
    taxSettings = DEFAULT_TAX_SETTINGS
  } = input;

  const homeState = resolveSellerState(sellerWarehouse, taxSettings);
  const sellerStateCode = resolveSellerStateCode(sellerWarehouse, taxSettings);
  const customerState = customer?.state || homeState;
  const buyerStateCode = customer?.stateCode || sellerStateCode;
  const isIntraState = customerState.trim().toLowerCase() === homeState.trim().toLowerCase();
  const inventoryMap = new Map(inventory.map(item => [item.id, item]));
  const lines = getInvoiceEffectiveLines(invoice, order, inventoryMap, isIntraState);

  const round2 = (n: number) => Math.round((Number(n) || 0) * 100) / 100;

  const assVal = round2(lines.reduce((s, l) => s + l.taxableAmount, 0));
  const cgstVal = round2(lines.reduce((s, l) => s + l.cgst, 0));
  const sgstVal = round2(lines.reduce((s, l) => s + l.sgst, 0));
  const igstVal = round2(lines.reduce((s, l) => s + l.igst, 0));
  const totInvVal = round2(assVal + cgstVal + sgstVal + igstVal);

  const buyerGstin = (customer?.gstin || 'URP').trim().toUpperCase();
  const sellerPinNum = Number((sellerWarehouse?.pin || '400001').replace(/\D/g, '')) || 400001;
  const buyerPinNum = Number((customer?.pin || '400001').replace(/\D/g, '')) || 400001;
  const sellerCity = (sellerWarehouse?.city || '').trim();
  const buyerCity = (customer?.city || '').trim();

  return {
    Version: '1.1',
    TranDtls: {
      TaxSch: 'GST',
      SupTyp: buyerGstin !== 'URP' ? 'B2B' : 'B2C',
      RegRev: 'N',
      IgstOnIntra: 'N'
    },
    DocDtls: {
      Typ: 'INV',
      No: invoice.id,
      Dt: formatNicDate(invoice.date)
    },
    SellerDtls: {
      Gstin: (sellerWarehouse?.gstin || '').trim().toUpperCase(),
      LglNm: sellerWarehouse?.legalName || sellerWarehouse?.name || 'Supplier Warehouse',
      TrdNm: sellerWarehouse?.name || 'Supplier Warehouse',
      Addr1: (sellerWarehouse?.addressLines || [sellerWarehouse?.location || 'Address not set']).join(', '),
      Loc: sellerCity,
      Pin: sellerPinNum,
      Stcd: sellerStateCode
    },
    BuyerDtls: {
      Gstin: buyerGstin,
      LglNm: customer?.legalName || customer?.name || order?.customerName || 'Customer',
      TrdNm: customer?.name || order?.customerName || 'Customer',
      Pos: buyerStateCode,
      Addr1: (customer?.addressLines || [customer?.address || 'Address not set']).join(', '),
      Loc: buyerCity,
      Pin: buyerPinNum,
      Stcd: buyerStateCode
    },
    ItemList: lines.map((line, idx) => {
      const invItem = inventoryMap.get(line.itemId);
      return {
        SlNo: String(idx + 1),
        PrdDesc: line.itemName || invItem?.name || 'Goods',
        IsServc: 'N',
        HsnCd: line.hsnCode || invItem?.hsnCode || '',
        Qty: line.quantity,
        Unit: resolveOfficialGstUqc(line.uqc || invItem?.uqc || invItem?.unit || 'PCS'),
        UnitPrice: round2(line.unitPrice),
        TotAmt: round2(line.taxableAmount),
        AssAmt: round2(line.taxableAmount),
        GstRt: line.gstRate,
        IgstAmt: round2(line.igst),
        CgstAmt: round2(line.cgst),
        SgstAmt: round2(line.sgst),
        TotItemVal: round2(line.lineTotal)
      };
    }),
    ValDtls: {
      AssVal: assVal,
      CgstVal: cgstVal,
      SgstVal: sgstVal,
      IgstVal: igstVal,
      TotInvVal: totInvVal
    }
  };
}

/**
 * Builds the separate simulation metadata sidecar JSON (`*_simulation.json`)
 * so the primary NIC v1.1 draft JSON contains only official schema fields.
 */
export function buildNicSimulationSidecarPayload(
  input: EinvoiceReadinessInput & {
    irn?: string;
    ackNumber?: string;
    ackDate?: string;
  }
): NicSimulationSidecarPayload {
  const { invoice, sellerWarehouse } = input;
  const financialYear = computeFinancialYear(invoice.date);
  const irn =
    input.irn ||
    invoice.irn ||
    computeSimulatedIrn({
      sellerGstin: sellerWarehouse?.gstin || '',
      financialYear,
      docType: 'INV',
      docNo: invoice.id
    });

  return {
    _simulationNotice: EINVOICE_SIMULATION_DISCLAIMER,
    draftFileName: getNicDraftFileName(invoice.id),
    SimulatedReference: {
      Simulated: true,
      Irn: irn,
      AckNo: input.ackNumber || invoice.ackNumber || computeSimulatedAckNumber(irn),
      AckDt: normalizeNicAckDate(input.ackDate || invoice.ackDate),
      FinancialYear: financialYear,
      Timezone: Clock.getBusinessTimezone()
    }
  };
}

export interface SimulatedQrData {
  Simulated: true;
  Notice: string;
  SellerGstin: string;
  BuyerGstin: string;
  DocNo: string;
  DocTyp: EinvoiceDocType;
  DocDt: string;
  TotInvVal: number;
  ItemCnt: number;
  MainHsnCode: string;
  Irn: string;
  IrnDt: string;
}

/**
 * Builds the structured simulated QR metadata object corresponding to NIC QR fields,
 * explicitly tagged `Simulated: true` (NOT a cryptographically signed NIC JWT).
 */
export function buildSimulatedQrPayload(input: EinvoiceReadinessInput): SimulatedQrData {
  const { invoice, order, customer, sellerWarehouse, inventory, taxSettings = DEFAULT_TAX_SETTINGS } = input;
  const homeState = resolveSellerState(sellerWarehouse, taxSettings);
  const customerState = customer?.state || homeState;
  const isIntraState = customerState.trim().toLowerCase() === homeState.trim().toLowerCase();
  const inventoryMap = new Map(inventory.map(item => [item.id, item]));
  const lines = getInvoiceEffectiveLines(invoice, order, inventoryMap, isIntraState);

  const mainLine = lines.reduce<InvoiceLine | undefined>(
    (best, curr) => (!best || curr.taxableAmount > best.taxableAmount ? curr : best),
    undefined
  );
  const mainHsn =
    mainLine?.hsnCode || (mainLine ? inventoryMap.get(mainLine.itemId)?.hsnCode : '') || '';

  return {
    Simulated: true,
    Notice: 'LOCAL SIMULATION PREVIEW — NOT SIGNED BY NIC IRP',
    SellerGstin: (sellerWarehouse?.gstin || '').trim().toUpperCase(),
    BuyerGstin: (customer?.gstin || 'URP').trim().toUpperCase(),
    DocNo: invoice.id,
    DocTyp: 'INV',
    DocDt: formatNicDate(invoice.date),
    TotInvVal: Math.round(invoice.totalAmount * 100) / 100,
    ItemCnt: lines.length,
    MainHsnCode: mainHsn,
    Irn: invoice.irn || '',
    IrnDt: invoice.ackDate || ''
  };
}

/**
 * Builds a deterministic square boolean matrix from a 64-char hex IRN string
 * for visual preview rendering (explicitly labeled as a simulated non-signed preview).
 */
export function buildSimulatedIrnMatrix(irnHex: string, size: number = 9): boolean[][] {
  const clean = (irnHex || '').replace(/[^0-9a-f]/gi, '').toLowerCase().padEnd(64, '0');
  const bits: boolean[] = [];
  for (let i = 0; i < clean.length; i++) {
    const nibble = parseInt(clean[i], 16);
    bits.push((nibble & 8) !== 0, (nibble & 4) !== 0, (nibble & 2) !== 0, (nibble & 1) !== 0);
  }

  const grid: boolean[][] = [];
  let bitIdx = 0;
  for (let r = 0; r < size; r++) {
    const row: boolean[] = [];
    for (let c = 0; c < size; c++) {
      // Corner markers for visual clarity
      const isCorner =
        (r < 2 && c < 2) || (r < 2 && c >= size - 2) || (r >= size - 2 && c < 2);
      if (isCorner) {
        row.push(true);
      } else {
        row.push(bits[bitIdx % bits.length]);
        bitIdx++;
      }
    }
    grid.push(row);
  }
  return grid;
}
