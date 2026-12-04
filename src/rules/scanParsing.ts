/**
 * Pure barcode scan normalization, classification, and inventory resolution rules.
 *
 * Reuses existing EAN-13 validation helpers from src/utils/bulkImport.ts
 * without duplicating check-digit math.
 */

import type { InventoryItem } from '../types';
import { validateEan13CheckDigit } from '../utils/bulkImport';

export type ScanKind = 'ean13' | 'ean8' | 'upc' | 'qr' | 'other';

export interface ScanClassification {
  kind: ScanKind;
  valid: boolean;
}

export type ResolveItemResult =
  | { item: InventoryItem }
  | { notFound: true; normalizedCode: string }
  | { ambiguous: InventoryItem[] };

// ISO/IEC 15424 AIM symbology identifier prefix, e.g. "]E0", "]C1", "]Q1", "]d2"
const AIM_PREFIX_REGEX = /^(?:\][A-Za-z][0-9A-Za-z])+/;
const QR_AIM_PREFIX_REGEX = /^\]Q[0-9]/i;
const CONTROL_CHARS_REGEX = /[\x00-\x1F\x7F]/g;

/**
 * Strips control characters (CR, LF, Tab, etc.), trims whitespace,
 * collapses leading AIM symbology identifiers (e.g. "]E0"), and
 * uppercases alphabetic characters so SKUs compare consistently.
 */
export function normalizeScan(raw: string): string {
  if (typeof raw !== 'string') return '';
  const cleaned = raw.replace(CONTROL_CHARS_REGEX, '').trim();
  if (!cleaned) return '';
  const withoutAim = cleaned.replace(AIM_PREFIX_REGEX, '').trim();
  if (!withoutAim) return '';
  return withoutAim.toUpperCase();
}

/**
 * Validates an 8-digit EAN-8 barcode check digit.
 */
function validateEan8CheckDigit(code: string): boolean {
  if (!/^\d{8}$/.test(code)) return false;
  if (/^(\d)\1{7}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 7; i++) {
    const digit = parseInt(code[i], 10);
    // 1-based odd positions (0-based even) have weight 3; even positions have weight 1
    sum += i % 2 === 0 ? digit * 3 : digit * 1;
  }
  const expected = (10 - (sum % 10)) % 10;
  return expected === parseInt(code[7], 10);
}

/**
 * Classifies a scanned string as EAN-13, EAN-8, UPC-A, QR, or other,
 * validating check digits for standard retail barcode formats.
 */
export function classifyScan(raw: string): ScanClassification {
  if (typeof raw !== 'string') {
    return { kind: 'other', valid: false };
  }
  const stripped = raw.replace(CONTROL_CHARS_REGEX, '').trim();
  const hasQrAimPrefix = QR_AIM_PREFIX_REGEX.test(stripped);
  const normalized = normalizeScan(raw);

  if (!normalized) {
    return { kind: 'other', valid: false };
  }

  if (hasQrAimPrefix) {
    return { kind: 'qr', valid: true };
  }

  if (/^\d{13}$/.test(normalized)) {
    return { kind: 'ean13', valid: validateEan13CheckDigit(normalized) };
  }

  if (/^\d{8}$/.test(normalized)) {
    return { kind: 'ean8', valid: validateEan8CheckDigit(normalized) };
  }

  if (/^\d{12}$/.test(normalized)) {
    // UPC-A is mathematically equivalent to an EAN-13 prefixed with '0'
    if (/^(\d)\1{11}$/.test(normalized)) {
      return { kind: 'upc', valid: false };
    }
    return { kind: 'upc', valid: validateEan13CheckDigit(`0${normalized}`) };
  }

  // Detect common QR payload shapes (URLs, JSON objects, key=value/structured URIs)
  if (
    /^HTTPS?:\/\//.test(normalized) ||
    (normalized.startsWith('{') && normalized.endsWith('}')) ||
    (normalized.includes('://') && normalized.length >= 8)
  ) {
    return { kind: 'qr', valid: true };
  }

  return { kind: 'other', valid: true };
}

/**
 * Returns true if a normalized scanned code matches an item's normalized barcode,
 * including UPC-A (12 digits) <-> EAN-13 with leading zero equivalence.
 */
function barcodesMatch(scannedNorm: string, itemBarcodeNorm: string): boolean {
  if (!itemBarcodeNorm) return false;
  if (scannedNorm === itemBarcodeNorm) return true;

  // UPC-A (12 digits) matches EAN-13 with leading '0'
  if (/^\d{12}$/.test(scannedNorm) && itemBarcodeNorm === `0${scannedNorm}`) {
    return true;
  }

  // EAN-13 with leading '0' matches UPC-A (12 digits)
  if (/^0\d{12}$/.test(scannedNorm) && itemBarcodeNorm === scannedNorm.slice(1)) {
    return true;
  }

  return false;
}

/**
 * Resolves a scanned code against inventory in priority order:
 * 1. Barcode (including UPC-A <-> leading-zero EAN-13 equivalence)
 * 2. SKU (case-insensitive)
 * 3. ID (case-insensitive)
 */
export function resolveItem(
  code: string,
  inventory: readonly InventoryItem[]
): ResolveItemResult {
  const normalizedCode = normalizeScan(code);
  if (!normalizedCode) {
    return { notFound: true, normalizedCode: '' };
  }

  // 1. Barcode match
  const barcodeMatches = inventory.filter(item =>
    barcodesMatch(normalizedCode, normalizeScan(item.barcode ?? ''))
  );
  if (barcodeMatches.length === 1) {
    return { item: barcodeMatches[0] };
  }
  if (barcodeMatches.length > 1) {
    return { ambiguous: barcodeMatches };
  }

  // 2. SKU match (case-insensitive via normalizeScan)
  const skuMatches = inventory.filter(
    item => normalizeScan(item.sku) === normalizedCode
  );
  if (skuMatches.length === 1) {
    return { item: skuMatches[0] };
  }
  if (skuMatches.length > 1) {
    return { ambiguous: skuMatches };
  }

  // 3. ID match (case-insensitive via normalizeScan)
  const idMatches = inventory.filter(
    item => normalizeScan(item.id) === normalizedCode
  );
  if (idMatches.length === 1) {
    return { item: idMatches[0] };
  }
  if (idMatches.length > 1) {
    return { ambiguous: idMatches };
  }

  return { notFound: true, normalizedCode };
}
