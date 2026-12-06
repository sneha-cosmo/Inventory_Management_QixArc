import { describe, it, expect } from 'vitest';
import {
  classifyScan,
  normalizeScan,
  resolveItem
} from '../src/rules/scanParsing';
import { INITIAL_INVENTORY } from '../src/constants';
import { validateEan13CheckDigit } from '../src/utils/bulkImport';
import type { InventoryItem } from '../src/types';

function makeItem(overrides: Partial<InventoryItem> = {}): InventoryItem {
  return {
    id: 'item-1',
    name: 'Test Fabric',
    sku: 'FAB-COT-001',
    barcode: '5012345678900',
    categoryId: 'cat-1',
    currentStock: 100,
    minStock: 20,
    dailyConsumption: 5,
    leadTime: 3,
    safetyStock: 10,
    unit: 'kg',
    ...overrides
  };
}

describe('Scan Parsing Rules (src/rules/scanParsing.ts)', () => {
  it('normalizeScan trims whitespace, strips CR/LF/Tab/control chars, collapses AIM prefixes, and uppercases SKUs', () => {
    expect(normalizeScan('  5012345678900\r\n')).toBe('5012345678900');
    expect(normalizeScan('\t]E05012345678900\n')).toBe('5012345678900');
    expect(normalizeScan(']C1fab-cot-001\r')).toBe('FAB-COT-001');
    expect(normalizeScan('\x02]E0\x1F 012345678905 \x03')).toBe('012345678905');
    expect(normalizeScan('   thr-pol-001  ')).toBe('THR-POL-001');
    expect(normalizeScan('   \r\n\t  ')).toBe('');
  });

  it('classifyScan identifies valid and invalid EAN-13, EAN-8, UPC-A, QR, and other codes', () => {
    // Valid & invalid EAN-13
    expect(classifyScan('5012345678900')).toEqual({ kind: 'ean13', valid: true });
    expect(classifyScan(']E05012345678900\r\n')).toEqual({ kind: 'ean13', valid: true });
    expect(classifyScan('5012345678901')).toEqual({ kind: 'ean13', valid: false });
    expect(classifyScan('0000000000000')).toEqual({ kind: 'ean13', valid: false });

    // Valid & invalid EAN-8 (96385074 is standard valid EAN-8)
    expect(classifyScan('96385074')).toEqual({ kind: 'ean8', valid: true });
    expect(classifyScan('96385075')).toEqual({ kind: 'ean8', valid: false });

    // Valid & invalid UPC-A (036000291452 is standard valid UPC-A)
    expect(classifyScan('036000291452')).toEqual({ kind: 'upc', valid: true });
    expect(classifyScan('036000291459')).toEqual({ kind: 'upc', valid: false });

    // QR payloads
    expect(classifyScan('https://example.com/item/42')).toEqual({ kind: 'qr', valid: true });
    expect(classifyScan(']Q1FAB-COT-001')).toEqual({ kind: 'qr', valid: true });
    expect(classifyScan('{"sku":"FAB-COT-001"}')).toEqual({ kind: 'qr', valid: true });

    // Other / SKU / empty
    expect(classifyScan('FAB-COT-001')).toEqual({ kind: 'other', valid: true });
    expect(classifyScan('')).toEqual({ kind: 'other', valid: false });
  });

  it('resolveItem matches by barcode, case-insensitive SKU, and ID in priority order', () => {
    const items: InventoryItem[] = [
      makeItem({ id: 'id-1', sku: 'FAB-COT-001', barcode: '5012345678900' }),
      makeItem({ id: 'id-2', sku: 'THR-POL-001', barcode: '5012345678917' })
    ];

    // Barcode match (with AIM prefix + CRLF)
    const byBarcode = resolveItem(']E05012345678900\r\n', items);
    expect('item' in byBarcode && byBarcode.item.id).toBe('id-1');

    // Case-insensitive SKU match
    const bySku = resolveItem('  thr-pol-001 ', items);
    expect('item' in bySku && bySku.item.id).toBe('id-2');

    // ID match
    const byId = resolveItem('ID-1', items);
    expect('item' in byId && byId.item.id).toBe('id-1');
  });

  it('resolveItem bridges UPC-A (12 digits) to leading-zero EAN-13 and vice versa', () => {
    const eanItem = makeItem({
      id: 'ean-item',
      sku: 'UPC-TEST-1',
      barcode: '0036000291452' // leading zero + 12-digit UPC-A
    });
    const upcItem = makeItem({
      id: 'upc-item',
      sku: 'UPC-TEST-2',
      barcode: '042100005264' // 12-digit UPC-A stored directly
    });

    // Scanning 12-digit UPC-A finds stored 13-digit leading-zero EAN-13
    const upcToEan = resolveItem('036000291452', [eanItem, upcItem]);
    expect('item' in upcToEan && upcToEan.item.id).toBe('ean-item');

    // Scanning 13-digit leading-zero EAN-13 finds stored 12-digit UPC-A
    const eanToUpc = resolveItem('0042100005264', [eanItem, upcItem]);
    expect('item' in eanToUpc && eanToUpc.item.id).toBe('upc-item');
  });

  it('resolveItem returns notFound and ambiguous results accurately', () => {
    const dupA = makeItem({ id: 'dup-a', sku: 'DUP-001', barcode: '5012345678900' });
    const dupB = makeItem({ id: 'dup-b', sku: 'DUP-002', barcode: '5012345678900' });

    const ambiguous = resolveItem('5012345678900', [dupA, dupB]);
    expect('ambiguous' in ambiguous && ambiguous.ambiguous.map(i => i.id)).toEqual([
      'dup-a',
      'dup-b'
    ]);

    const missing = resolveItem('9999999999999', [dupA, dupB]);
    expect(missing).toEqual({ notFound: true, normalizedCode: '9999999999999' });

    expect(resolveItem('   ', [dupA])).toEqual({ notFound: true, normalizedCode: '' });
  });
});

describe('Seed Inventory Barcodes Integrity', () => {
  it('every seed item barcode passes validateEan13CheckDigit and is unique', () => {
    expect(INITIAL_INVENTORY.length).toBeGreaterThan(0);
    const seen = new Set<string>();

    for (const item of INITIAL_INVENTORY) {
      expect(item.barcode, `Missing barcode on seed item ${item.sku}`).toBeTruthy();
      const barcode = item.barcode!;
      expect(
        validateEan13CheckDigit(barcode),
        `Invalid EAN-13 check digit for seed item ${item.sku}: ${barcode}`
      ).toBe(true);
      expect(seen.has(barcode), `Duplicate seed barcode: ${barcode}`).toBe(false);
      seen.add(barcode);
    }
  });
});
