/**
 * Pure Domain Rules: GST Tax Computation, GSTIN Validation, and HSN Requirements
 */
import { POST_REFORM_GST_RATES } from './gstRates';

export interface GstCalculation {
  taxableAmount: number;
  rate: number;
  cgst: number;
  sgst: number;
  igst: number;
  totalTax: number;
  totalAmount: number;
  isIntraState: boolean;
}

export type TurnoverBand = 'up_to_5_cr' | 'above_5_cr';

export interface TaxSettings {
  turnoverBand: TurnoverBand;
  homeStateCode: string; // E.g. '27' for Maharashtra
  homeStateName: string; // E.g. 'Maharashtra'
  hsnThresholds: {
    up_to_5_cr: number; // 4 digits
    above_5_cr: number; // 6 digits
  };
}

export const DEFAULT_TAX_SETTINGS: TaxSettings = {
  turnoverBand: 'up_to_5_cr',
  homeStateCode: '27',
  homeStateName: 'Maharashtra',
  hsnThresholds: {
    up_to_5_cr: 4,
    above_5_cr: 6
  }
};

/**
 * Standard Indian GSTIN regular expression pattern:
 * - 2 digits: State Code (01-38)
 * - 5 letters: PAN entity code
 * - 4 digits: PAN serial
 * - 1 letter: PAN check character
 * - 1 alphanumeric: Entity number of the same PAN in the state
 * - 'Z': Default letter in GSTIN
 * - 1 alphanumeric: Checksum digit
 */
export const GSTIN_REGEX = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z]{1}[1-9A-Z]{1}Z[0-9A-Z]{1}$/;

const GSTIN_CODEPOINT_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/**
 * Computes the official 15th check character for an Indian GSTIN using
 * the statutory weighted base-36 (mod-36) checksum algorithm over the first 14 characters.
 */
export function computeGstinCheckChar(first14: string): string {
  const normalized = (first14 || '').trim().toUpperCase();
  if (normalized.length !== 14) {
    return '';
  }

  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const codePoint = GSTIN_CODEPOINT_CHARS.indexOf(normalized[i]);
    if (codePoint === -1) {
      return '';
    }
    const factor = i % 2 === 0 ? 1 : 2;
    const product = codePoint * factor;
    sum += Math.floor(product / 36) + (product % 36);
  }

  const checkCodePoint = (36 - (sum % 36)) % 36;
  return GSTIN_CODEPOINT_CHARS[checkCodePoint];
}

export function validateGstin(
  gstin: string
): { valid: boolean; value: string; reason?: string; valueOf: () => boolean } {
  if (!gstin || typeof gstin !== 'string') {
    return {
      valid: false,
      value: gstin,
      reason: 'GSTIN is required.',
      valueOf: () => false
    };
  }

  const normalized = gstin.trim().toUpperCase();
  if (!GSTIN_REGEX.test(normalized)) {
    return {
      valid: false,
      value: gstin,
      reason: 'GSTIN does not match the 15-character statutory format.',
      valueOf: () => false
    };
  }

  const expectedCheck = computeGstinCheckChar(normalized.slice(0, 14));
  const actualCheck = normalized[14];
  if (actualCheck !== expectedCheck) {
    return {
      valid: false,
      value: gstin,
      reason: `GSTIN check character '${actualCheck}' is invalid (expected '${expectedCheck}').`,
      valueOf: () => false
    };
  }

  return {
    valid: true,
    value: gstin,
    valueOf: () => true
  };
}

/**
 * Calculates GST based on place of supply:
 * - Intra-state (Customer state matches Company state): CGST (rate/2) + SGST (rate/2)
 * - Inter-state (Customer state differs from Company state): IGST (full rate)
 * 
 * Worked example in manual:
 * Rs 10,000 @ 18%:
 * - Intra-state: CGST Rs 900 + SGST Rs 900
 * - Inter-state: IGST Rs 1,800
 */
export function calculateGst(
  taxableAmount: number,
  gstRate: number,
  customerStateOrIsIntra: string | boolean = 'Maharashtra',
  homeState: string = 'Maharashtra'
): GstCalculation {
  const taxable = Math.max(0, Number(taxableAmount) || 0);
  const rate = Math.max(0, Number(gstRate) || 0);
  const isIntraState = typeof customerStateOrIsIntra === 'boolean'
    ? customerStateOrIsIntra
    : (!customerStateOrIsIntra || customerStateOrIsIntra.trim().toLowerCase() === homeState.trim().toLowerCase());

  const totalTax = (taxable * rate) / 100;
  let cgst = 0;
  let sgst = 0;
  let igst = 0;

  if (isIntraState) {
    cgst = totalTax / 2;
    sgst = totalTax / 2;
  } else {
    igst = totalTax;
  }

  return {
    taxableAmount: taxable,
    rate,
    cgst,
    sgst,
    igst,
    totalTax,
    totalAmount: taxable + totalTax,
    isIntraState
  };
}

/**
 * Determines required HSN digits based on configurable turnover band:
 * - Up to Rs 5 Crore: 4 digits
 * - Above Rs 5 Crore: 6 digits
 */
export function getRequiredHsnDigits(settings: TaxSettings | number = DEFAULT_TAX_SETTINGS): number {
  if (typeof settings === 'number') {
    return settings;
  }
  return settings?.hsnThresholds?.[settings.turnoverBand] ?? 4;
}

/**
 * Validates whether an HSN code conforms to the required minimum digit count.
 */
export function validateHsnCode(
  hsnCode: string,
  settingsOrDigits: TaxSettings | number = DEFAULT_TAX_SETTINGS
): { valid: boolean; requiredDigits: number } {
  const required = typeof settingsOrDigits === 'number'
    ? settingsOrDigits
    : getRequiredHsnDigits(settingsOrDigits);

  if (!hsnCode || typeof hsnCode !== 'string') {
    return { valid: false, requiredDigits: required };
  }
  const digitsOnly = hsnCode.replace(/\D/g, '');
  return {
    valid: digitsOnly.length >= required,
    requiredDigits: required
  };
}

/**
 * Current statutory Indian GST tax rates list (governed by src/rules/gstRates.ts).
 */
export const STANDARD_GST_RATES: number[] = [...POST_REFORM_GST_RATES];

/**
 * Official NIC / GSTN Unit Quantity Codes (UQC).
 * Explicitly excludes non-standard codes such as 'CON'.
 */
export const OFFICIAL_GST_UQC_CODES: ReadonlySet<string> = new Set([
  'BAG', 'BAL', 'BDL', 'BKL', 'BOU', 'BOX', 'BTL', 'BUN', 'CAN', 'CBM',
  'CCM', 'CMS', 'CTN', 'DOZ', 'DRM', 'GGK', 'GMS', 'GRS', 'GYD', 'KGS',
  'KLR', 'KME', 'LTR', 'MLT', 'MTR', 'MTS', 'NOS', 'OTH', 'PAC', 'PCS',
  'PRS', 'QTL', 'ROL', 'SET', 'SQF', 'SQM', 'SQY', 'TBS', 'TGM', 'THD',
  'TON', 'TUB', 'UGS', 'UNT', 'YDS'
]);

/**
 * Single authoritative colloquial unit -> official GST Unit Quantity Code (UQC) mapping table.
 * Note: 'cones'/'cone' map to 'NOS' because 'CON' is not an official NIC GST UQC.
 */
export const UNIT_TO_UQC_MAP: Record<string, string> = {
  meters: 'MTR',
  meter: 'MTR',
  mtr: 'MTR',
  m: 'MTR',
  pcs: 'PCS',
  pieces: 'PCS',
  piece: 'PCS',
  nos: 'NOS',
  number: 'NOS',
  numbers: 'NOS',
  pk: 'PAC',
  pack: 'PAC',
  packs: 'PAC',
  packet: 'PAC',
  packets: 'PAC',
  kg: 'KGS',
  kgs: 'KGS',
  kilogram: 'KGS',
  kilograms: 'KGS',
  cones: 'NOS',
  cone: 'NOS',
  rolls: 'ROL',
  roll: 'ROL',
  boxes: 'BOX',
  box: 'BOX',
  litres: 'LTR',
  litre: 'LTR',
  liters: 'LTR',
  liter: 'LTR',
  ltr: 'LTR',
  l: 'LTR',
  pairs: 'PRS',
  pair: 'PRS',
  prs: 'PRS',
  grams: 'GMS',
  gram: 'GMS',
  gms: 'GMS',
  g: 'GMS',
  dozens: 'DOZ',
  dozen: 'DOZ',
  doz: 'DOZ',
  quintal: 'QTL',
  qtl: 'QTL',
  tons: 'TON',
  ton: 'TON',
  tonne: 'TON',
  tonnes: 'TON',
  yards: 'YDS',
  yard: 'YDS',
  yd: 'YDS',
  sqm: 'SQM',
  'sq.m': 'SQM',
  'square meters': 'SQM',
  bags: 'BAG',
  bag: 'BAG',
  bottles: 'BTL',
  bottle: 'BTL',
  cans: 'CAN',
  can: 'CAN',
  cartons: 'CTN',
  carton: 'CTN',
  sets: 'SET',
  set: 'SET',
  units: 'UNT',
  unit: 'UNT',
  others: 'OTH',
  other: 'OTH'
};

/**
 * Maps a colloquial unit name or UQC string to an official GST UQC code.
 * - 'cones' / 'cone' / 'CON' map to 'NOS' with an accountant-confirmation warning.
 * - Unmapped units fall back to 'OTH' with a warning.
 */
export function mapUnitToUqc(unit: string): { uqc?: string; warning?: string } {
  if (!unit || typeof unit !== 'string') return {};
  const trimmed = unit.trim();
  if (!trimmed) return {};

  const cleaned = trimmed.toLowerCase();
  const upper = trimmed.toUpperCase();

  if (cleaned === 'cones' || cleaned === 'cone' || upper === 'CON') {
    return {
      uqc: 'NOS',
      warning: `Unit '${trimmed}' mapped to official GST UQC 'NOS' ('CON' is not a valid GST UQC). Confirm with your accountant.`
    };
  }

  if (OFFICIAL_GST_UQC_CODES.has(upper)) {
    return { uqc: upper };
  }

  const mapped = UNIT_TO_UQC_MAP[cleaned];
  if (mapped && OFFICIAL_GST_UQC_CODES.has(mapped)) {
    return { uqc: mapped };
  }

  return {
    uqc: 'OTH',
    warning: `Unit '${trimmed}' could not be mapped to standard GST UQC code (e.g. MTR, PCS, NOS, KGS); defaulted to 'OTH'. Confirm with your accountant.`
  };
}

/**
 * Resolves any unit or UQC string to a guaranteed official GST UQC code (never emits 'CON').
 */
export function resolveOfficialGstUqc(codeOrUnit?: string): string {
  if (!codeOrUnit || !codeOrUnit.trim()) return 'OTH';
  const mapped = mapUnitToUqc(codeOrUnit);
  return mapped.uqc && OFFICIAL_GST_UQC_CODES.has(mapped.uqc) ? mapped.uqc : 'OTH';
}
