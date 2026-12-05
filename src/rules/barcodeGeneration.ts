/**
 * Pure domain rules for:
 * - Barcode symbology selection (EAN-13 vs Code 128) & check-digit validation
 * - GS1 EAN-13 module pattern encoding (quiet zones >= 7, extended guard bars, 1+6+6 digits)
 * - Physical label sheet layout math (A4 3x8, A4 4x10, Single, Thermal 50x25 mm)
 * - Download/ZIP filename sanitisation ([A-Za-z0-9 ._-] only)
 * - Embedded/sandboxed print-context detection
 * - Item label price resolution
 *
 * Framework-free, deterministic, and safe in both browser and Node/Vitest.
 */

import type { InventoryItem, PurchaseOrder, SalesOrder } from '../types';
import { calculateEan13CheckDigit, validateEan13CheckDigit } from '../utils/bulkImport';

export type BarcodeSymbology = 'EAN13' | 'CODE128';
export type BarcodeCodeKind = 'barcode' | 'qr';
export type LabelPrintLayout = 'a4_3x8' | 'a4_4x10' | 'single' | 'thermal_50x25';

export const QR_ERROR_CORRECTION_LEVEL = 'M' as const;
export const QR_QUIET_ZONE_MODULES = 4;
export const EAN13_LEFT_QUIET_MODULES = 11; // >= 7 (GS1 standard leaves space for outside 1st digit)
export const EAN13_RIGHT_QUIET_MODULES = 9; // >= 7
export const EAN13_MIN_MODULE_WIDTH_MM = 0.33;

export interface BarcodeSelection {
  isEmpty: boolean;
  normalizedValue: string;
  format: BarcodeSymbology | null;
  isValidEan13: boolean;
}

/**
 * Standard GS1 EAN-13 L / G / R digit encodings (7 modules per digit).
 */
const EAN13_L_CODES: readonly string[] = [
  '0001101', // 0
  '0011001', // 1
  '0010011', // 2
  '0111101', // 3
  '0100011', // 4
  '0110001', // 5
  '0101111', // 6
  '0111011', // 7
  '0110111', // 8
  '0001011'  // 9
];

const EAN13_G_CODES: readonly string[] = [
  '0100111', // 0
  '0110011', // 1
  '0011011', // 2
  '0100001', // 3
  '0011101', // 4
  '0111001', // 5
  '0000101', // 6
  '0010001', // 7
  '0001001', // 8
  '0010111'  // 9
];

const EAN13_R_CODES: readonly string[] = [
  '1110010', // 0
  '1100110', // 1
  '1101100', // 2
  '1000010', // 3
  '1011100', // 4
  '1001110', // 5
  '1010000', // 6
  '1000100', // 7
  '1001000', // 8
  '1110100'  // 9
];

/**
 * Parity sequence for digits 2..7 determined by the leading 1st digit (0..9).
 */
const EAN13_PARITY_BY_FIRST_DIGIT: readonly string[] = [
  'LLLLLL', // 0
  'LLGLGG', // 1
  'LLGGLG', // 2
  'LLGGGL', // 3
  'LGLLGG', // 4
  'LGGLLG', // 5
  'LGGGLL', // 6
  'LGLGLG', // 7
  'LGLGGL', // 8
  'LGGLGL'  // 9
];

export interface Ean13ModulePattern {
  code: string;
  checkDigit: number;
  firstDigit: string;
  leftDigits: string;
  rightDigits: string;
  leftQuietModules: number;
  rightQuietModules: number;
  leftGuard: string;
  leftBits: string;
  centerGuard: string;
  rightBits: string;
  rightGuard: string;
  dataBits: string;
  fullModules: string;
  totalModules: number;
  guardModuleRanges: {
    left: readonly [number, number];
    center: readonly [number, number];
    right: readonly [number, number];
  };
}

/**
 * Computes the complete GS1 EAN-13 module pattern (including check digit,
 * left/right quiet zones >= 7 modules, and left/center/right guard bar ranges).
 *
 * Accepts either:
 * - A 12-digit payload (computes and appends the check digit), or
 * - A 13-digit EAN-13 code (validates the check digit via validateEan13CheckDigit).
 *
 * Returns null if the input is not a valid 12-digit payload or valid 13-digit EAN-13.
 */
export function encodeEan13Pattern(
  rawInput: string,
  options: { leftQuietModules?: number; rightQuietModules?: number } = {}
): Ean13ModulePattern | null {
  if (typeof rawInput !== 'string') return null;
  const cleaned = rawInput.trim();

  let fullCode: string;
  if (/^\d{12}$/.test(cleaned)) {
    const check = calculateEan13CheckDigit(cleaned);
    fullCode = `${cleaned}${check}`;
    if (!validateEan13CheckDigit(fullCode)) {
      return null;
    }
  } else if (/^\d{13}$/.test(cleaned)) {
    if (!validateEan13CheckDigit(cleaned)) {
      return null;
    }
    fullCode = cleaned;
  } else {
    return null;
  }

  const leftQuietModules = Math.max(7, Math.floor(options.leftQuietModules ?? EAN13_LEFT_QUIET_MODULES));
  const rightQuietModules = Math.max(7, Math.floor(options.rightQuietModules ?? EAN13_RIGHT_QUIET_MODULES));

  const firstDigitNum = Number(fullCode[0]);
  const parity = EAN13_PARITY_BY_FIRST_DIGIT[firstDigitNum];
  const leftDigits = fullCode.slice(1, 7);
  const rightDigits = fullCode.slice(7, 13);

  let leftBits = '';
  for (let i = 0; i < 6; i += 1) {
    const digit = Number(leftDigits[i]);
    leftBits += parity[i] === 'G' ? EAN13_G_CODES[digit] : EAN13_L_CODES[digit];
  }

  let rightBits = '';
  for (let i = 0; i < 6; i += 1) {
    const digit = Number(rightDigits[i]);
    rightBits += EAN13_R_CODES[digit];
  }

  const leftGuard = '101';
  const centerGuard = '01010';
  const rightGuard = '101';
  const dataBits = `${leftGuard}${leftBits}${centerGuard}${rightBits}${rightGuard}`;

  const leftQuiet = '0'.repeat(leftQuietModules);
  const rightQuiet = '0'.repeat(rightQuietModules);
  const fullModules = `${leftQuiet}${dataBits}${rightQuiet}`;

  const leftStart = leftQuietModules;
  const leftEnd = leftStart + 3;
  const centerStart = leftEnd + 42;
  const centerEnd = centerStart + 5;
  const rightStart = centerEnd + 42;
  const rightEnd = rightStart + 3;

  return {
    code: fullCode,
    checkDigit: Number(fullCode[12]),
    firstDigit: fullCode[0],
    leftDigits,
    rightDigits,
    leftQuietModules,
    rightQuietModules,
    leftGuard,
    leftBits,
    centerGuard,
    rightBits,
    rightGuard,
    dataBits,
    fullModules,
    totalModules: fullModules.length,
    guardModuleRanges: {
      left: [leftStart, leftEnd] as const,
      center: [centerStart, centerEnd] as const,
      right: [rightStart, rightEnd] as const
    }
  };
}

/**
 * Determines whether a barcode value is renderable and picks its symbology:
 * - 'N/A' or blank -> isEmpty: true, format: null
 * - Exactly 13 digits with a valid EAN-13 check digit -> 'EAN13'
 * - Any other non-empty string -> 'CODE128'
 */
export function selectBarcodeFormat(rawValue: string | null | undefined): BarcodeSelection {
  if (typeof rawValue !== 'string') {
    return {
      isEmpty: true,
      normalizedValue: '',
      format: null,
      isValidEan13: false
    };
  }

  const trimmed = rawValue.trim();
  if (!trimmed || trimmed.toUpperCase() === 'N/A') {
    return {
      isEmpty: true,
      normalizedValue: '',
      format: null,
      isValidEan13: false
    };
  }

  const isValidEan13 = validateEan13CheckDigit(trimmed);
  return {
    isEmpty: false,
    normalizedValue: trimmed,
    format: isValidEan13 ? 'EAN13' : 'CODE128',
    isValidEan13
  };
}

export function isRenderableBarcode(rawValue: string | null | undefined): boolean {
  return !selectBarcodeFormat(rawValue).isEmpty;
}

export function isValidRenderedEan13(value: string): boolean {
  return validateEan13CheckDigit(value);
}

/**
 * Physical geometry specification for each supported print / PDF layout (in millimeters).
 */
export interface LabelLayoutGeometry {
  layout: LabelPrintLayout;
  pageWidthMm: number;
  pageHeightMm: number;
  orientation: 'portrait' | 'landscape';
  marginTopMm: number;
  marginRightMm: number;
  marginBottomMm: number;
  marginLeftMm: number;
  columns: number;
  rows: number;
  gapXMm: number;
  gapYMm: number;
  labelWidthMm: number;
  labelHeightMm: number;
  labelsPerPage: number;
  showCutBorder: boolean;
}

export interface LabelSlotPlacement {
  index: number;
  pageIndex: number;
  row: number;
  col: number;
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

export interface LabelSheetPlan {
  geometry: LabelLayoutGeometry;
  pageCount: number;
  slots: LabelSlotPlacement[];
}

export function getLabelLayoutGeometry(layout: LabelPrintLayout): LabelLayoutGeometry {
  if (layout === 'thermal_50x25') {
    return {
      layout,
      pageWidthMm: 50,
      pageHeightMm: 25,
      orientation: 'landscape',
      marginTopMm: 0,
      marginRightMm: 0,
      marginBottomMm: 0,
      marginLeftMm: 0,
      columns: 1,
      rows: 1,
      gapXMm: 0,
      gapYMm: 0,
      labelWidthMm: 50,
      labelHeightMm: 25,
      labelsPerPage: 1,
      showCutBorder: false
    };
  }

  if (layout === 'single') {
    return {
      layout,
      pageWidthMm: 210,
      pageHeightMm: 297,
      orientation: 'portrait',
      marginTopMm: 15,
      marginRightMm: 15,
      marginBottomMm: 15,
      marginLeftMm: 15,
      columns: 1,
      rows: 1,
      gapXMm: 0,
      gapYMm: 0,
      labelWidthMm: 90,
      labelHeightMm: 48,
      labelsPerPage: 1,
      showCutBorder: true
    };
  }

  if (layout === 'a4_4x10') {
    const pageWidthMm = 210;
    const pageHeightMm = 297;
    const marginLeftMm = 8;
    const marginRightMm = 8;
    const marginTopMm = 9;
    const marginBottomMm = 9;
    const columns = 4;
    const rows = 10;
    const gapXMm = 2;
    const gapYMm = 1.5;
    const labelWidthMm = (pageWidthMm - marginLeftMm - marginRightMm - gapXMm * (columns - 1)) / columns;
    const labelHeightMm = (pageHeightMm - marginTopMm - marginBottomMm - gapYMm * (rows - 1)) / rows;
    return {
      layout,
      pageWidthMm,
      pageHeightMm,
      orientation: 'portrait',
      marginTopMm,
      marginRightMm,
      marginBottomMm,
      marginLeftMm,
      columns,
      rows,
      gapXMm,
      gapYMm,
      labelWidthMm,
      labelHeightMm,
      labelsPerPage: columns * rows,
      showCutBorder: true
    };
  }

  // Default: a4_3x8 (24 labels per A4 sheet)
  const pageWidthMm = 210;
  const pageHeightMm = 297;
  const marginLeftMm = 9;
  const marginRightMm = 9;
  const marginTopMm = 12;
  const marginBottomMm = 12;
  const columns = 3;
  const rows = 8;
  const gapXMm = 3;
  const gapYMm = 2.5;
  const labelWidthMm = (pageWidthMm - marginLeftMm - marginRightMm - gapXMm * (columns - 1)) / columns;
  const labelHeightMm = (pageHeightMm - marginTopMm - marginBottomMm - gapYMm * (rows - 1)) / rows;
  return {
    layout: 'a4_3x8',
    pageWidthMm,
    pageHeightMm,
    orientation: 'portrait',
    marginTopMm,
    marginRightMm,
    marginBottomMm,
    marginLeftMm,
    columns,
    rows,
    gapXMm,
    gapYMm,
    labelWidthMm,
    labelHeightMm,
    labelsPerPage: columns * rows,
    showCutBorder: true
  };
}

/**
 * Pure label placement engine computing page count, page breaks, and exact (x, y, w, h) mm
 * coordinates for every label without overlap or clipping outside page margins.
 */
export function computeLabelSheetPlan(layout: LabelPrintLayout, totalLabels: number): LabelSheetPlan {
  const geometry = getLabelLayoutGeometry(layout);
  const count = Math.max(0, Math.floor(Number.isFinite(totalLabels) ? totalLabels : 0));
  const pageCount = count === 0 ? 0 : Math.ceil(count / geometry.labelsPerPage);
  const slots: LabelSlotPlacement[] = [];

  for (let index = 0; index < count; index += 1) {
    const pageIndex = Math.floor(index / geometry.labelsPerPage);
    const indexInPage = index % geometry.labelsPerPage;
    const row = Math.floor(indexInPage / geometry.columns);
    const col = indexInPage % geometry.columns;

    let xMm: number;
    let yMm: number;
    if (layout === 'single') {
      // Center single label horizontally on A4 below top margin
      xMm = (geometry.pageWidthMm - geometry.labelWidthMm) / 2;
      yMm = geometry.marginTopMm;
    } else {
      xMm = geometry.marginLeftMm + col * (geometry.labelWidthMm + geometry.gapXMm);
      yMm = geometry.marginTopMm + row * (geometry.labelHeightMm + geometry.gapYMm);
    }

    slots.push({
      index,
      pageIndex,
      row,
      col,
      xMm,
      yMm,
      widthMm: geometry.labelWidthMm,
      heightMm: geometry.labelHeightMm
    });
  }

  return {
    geometry,
    pageCount,
    slots
  };
}

/**
 * Sanitises a SKU (or download title) for safe use as a filename.
 *
 * Allowed characters ONLY: ASCII letters (A-Z, a-z), digits (0-9), spaces, `.`, `_`, `-`.
 */
export function sanitizeBarcodeFilename(rawName: string | null | undefined, fallback = 'item'): string {
  const safeFallback =
    fallback
      .replace(/[^A-Za-z0-9 ._-]/g, '-')
      .replace(/\.{2,}/g, '_')
      .replace(/^[\s.]+|[\s.]+$/g, '') || 'item';

  if (typeof rawName !== 'string') {
    return safeFallback;
  }

  let cleaned = rawName
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/[^A-Za-z0-9 ._-]/g, '-')
    .replace(/\.{2,}/g, '_')
    .replace(/\s{2,}/g, ' ')
    .replace(/-{2,}/g, '-')
    .replace(/^[\s.-]+|[\s.]+$/g, '');

  if (cleaned.length > 80) {
    cleaned = cleaned.slice(0, 80).replace(/[\s.]+$/g, '');
  }

  return cleaned || safeFallback;
}

/**
 * Builds a clean, sanitised download filename such as "FAB-COT-001 label.pdf"
 * using only letters, digits, spaces, and . _ - characters.
 */
export function buildLabelDownloadFilename(
  baseName: string | null | undefined,
  suffix: string,
  extension: string
): string {
  const cleanExt = extension.replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'pdf';
  const combined = suffix ? `${baseName || 'item'} ${suffix}` : (baseName || 'item');
  const safeStem = sanitizeBarcodeFilename(combined, 'label');
  return `${safeStem}.${cleanExt}`;
}

/**
 * Builds unique, sanitised ZIP entry filenames (case-insensitively unique)
 * for an ordered list of SKUs and a file extension.
 */
export function buildUniqueZipFilenames(
  skus: ReadonlyArray<string | null | undefined>,
  extension: string
): string[] {
  const cleanExt = extension.replace(/[^A-Za-z0-9]/g, '').toLowerCase() || 'png';
  const used = new Map<string, number>();

  return skus.map((sku, index) => {
    const base = sanitizeBarcodeFilename(sku, `item-${index + 1}`);
    const key = base.toLowerCase();
    const seen = used.get(key) ?? 0;
    used.set(key, seen + 1);

    if (seen === 0) {
      return `${base}.${cleanExt}`;
    }

    let suffix = seen + 1;
    let candidate = `${base}_${suffix}`;
    while (used.has(candidate.toLowerCase())) {
      suffix += 1;
      candidate = `${base}_${suffix}`;
    }
    used.set(candidate.toLowerCase(), 1);
    return `${candidate}.${cleanExt}`;
  });
}

export interface PrintWindowLike {
  self?: unknown;
  top?: unknown;
  print?: unknown;
  frameElement?: {
    getAttribute?: (name: string) => string | null;
  } | null;
}

export interface PrintEnvironmentInfo {
  isEmbedded: boolean;
  isSandboxedWithoutModals: boolean;
  hasPrintApi: boolean;
  sessionPrintBlocked: boolean;
  preferPdfPrimary: boolean;
}

/**
 * Pure detector for embedded/sandboxed or print-blocked environments.
 * Safe to call in Node tests with a stubbed window object.
 */
export function detectPrintEnvironment(
  win?: PrintWindowLike | null,
  sessionPrintBlocked = false
): PrintEnvironmentInfo {
  const target: PrintWindowLike | undefined =
    win === undefined
      ? (typeof window !== 'undefined' ? (window as unknown as PrintWindowLike) : undefined)
      : (win ?? undefined);

  if (!target) {
    return {
      isEmbedded: false,
      isSandboxedWithoutModals: false,
      hasPrintApi: false,
      sessionPrintBlocked,
      preferPdfPrimary: true
    };
  }

  let isEmbedded = false;
  try {
    isEmbedded = target.self !== target.top;
  } catch {
    isEmbedded = true;
  }

  let isSandboxedWithoutModals = false;
  try {
    const sandboxAttr = target.frameElement?.getAttribute?.('sandbox');
    if (typeof sandboxAttr === 'string') {
      const tokens = sandboxAttr
        .split(/\s+/)
        .map((token) => token.trim().toLowerCase())
        .filter(Boolean);
      if (!tokens.includes('allow-modals')) {
        isSandboxedWithoutModals = true;
      }
    }
  } catch {
    // Cross-origin frameElement access throws SecurityError -> treat as embedded/restricted
    isEmbedded = true;
  }

  const hasPrintApi = typeof target.print === 'function';
  const preferPdfPrimary =
    isEmbedded || isSandboxedWithoutModals || !hasPrintApi || sessionPrintBlocked;

  return {
    isEmbedded,
    isSandboxedWithoutModals,
    hasPrintApi,
    sessionPrintBlocked,
    preferPdfPrimary
  };
}

/**
 * Resolves the best available unit price for an inventory item for barcode labels.
 */
export function resolveItemLabelPrice(
  item: InventoryItem,
  salesOrders?: ReadonlyArray<SalesOrder>,
  purchaseOrders?: ReadonlyArray<PurchaseOrder>
): number | null {
  const variantPrice = item.variants?.sellingPrice ?? item.variants?.price ?? item.variants?.unitCost;
  if (typeof variantPrice === 'number' && Number.isFinite(variantPrice) && variantPrice >= 0) {
    return variantPrice;
  }

  if (salesOrders && salesOrders.length > 0) {
    let bestSo: { date: string; rate: number } | null = null;
    for (const so of salesOrders) {
      for (const line of so.items) {
        if (line.itemId === item.id && Number.isFinite(line.rate) && line.rate >= 0) {
          if (!bestSo || so.date >= bestSo.date) {
            bestSo = { date: so.date, rate: line.rate };
          }
        }
      }
    }
    if (bestSo) {
      return bestSo.rate;
    }
  }

  if (purchaseOrders && purchaseOrders.length > 0) {
    let bestPo: { date: string; rate: number } | null = null;
    for (const po of purchaseOrders) {
      for (const line of po.items) {
        if (line.itemId === item.id && Number.isFinite(line.rate) && line.rate >= 0) {
          if (!bestPo || po.date >= bestPo.date) {
            bestPo = { date: po.date, rate: line.rate };
          }
        }
      }
    }
    if (bestPo) {
      return bestPo.rate;
    }
  }

  return null;
}

/**
 * Truncates text with an ellipsis so label titles and SKUs never overflow or clip.
 */
export function truncateLabelText(text: string, maxChars: number): string {
  const cleaned = text.trim();
  if (maxChars <= 1) return cleaned.slice(0, Math.max(0, maxChars));
  if (cleaned.length <= maxChars) return cleaned;
  return `${cleaned.slice(0, maxChars - 1).trimEnd()}...`;
}

/**
 * Clamps a label quantity input into a safe integer range [1, 200].
 */
export function clampLabelQuantity(raw: number, max = 200): number {
  if (!Number.isFinite(raw)) return 1;
  return Math.max(1, Math.min(max, Math.floor(raw)));
}
