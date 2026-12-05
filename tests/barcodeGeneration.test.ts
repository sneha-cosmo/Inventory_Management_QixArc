import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import {
  EAN13_MIN_MODULE_WIDTH_MM,
  QR_QUIET_ZONE_MODULES,
  buildLabelDownloadFilename,
  buildUniqueZipFilenames,
  clampLabelQuantity,
  computeLabelSheetPlan,
  detectPrintEnvironment,
  encodeEan13Pattern,
  getLabelLayoutGeometry,
  isValidRenderedEan13,
  resolveItemLabelPrice,
  sanitizeBarcodeFilename,
  selectBarcodeFormat
} from '../src/rules/barcodeGeneration';
import {
  buildBarcodesZip,
  buildLabelCardModel,
  buildLabelPrintCss,
  buildLabelsPdf,
  buildPrintableLabelSheetHtml,
  renderBarcodeSvg,
  renderLabelCardSvg,
  renderQrSvg
} from '../src/utils/barcodeRendering';
import { INITIAL_INVENTORY, INITIAL_PURCHASE_ORDERS, INITIAL_SALES_ORDERS } from '../src/constants';
import { calculateEan13CheckDigit, validateEan13CheckDigit } from '../src/utils/bulkImport';
import type { InventoryItem } from '../src/types';

describe('GS1 EAN-13 module pattern encoder (pure)', () => {
  it('encodes known test vector 5012345678900 with valid check digit, quiet zones >= 7, and exact GS1 bars', () => {
    const pattern = encodeEan13Pattern('5012345678900');
    expect(pattern).not.toBeNull();
    expect(pattern!.code).toBe('5012345678900');
    expect(pattern!.checkDigit).toBe(0);
    expect(pattern!.firstDigit).toBe('5');
    expect(pattern!.leftDigits).toBe('012345');
    expect(pattern!.rightDigits).toBe('678900');

    // Quiet zones: at least 7 modules on both left and right
    expect(pattern!.leftQuietModules).toBeGreaterThanOrEqual(7);
    expect(pattern!.rightQuietModules).toBeGreaterThanOrEqual(7);
    expect(pattern!.fullModules.startsWith('0'.repeat(pattern!.leftQuietModules))).toBe(true);
    expect(pattern!.fullModules.endsWith('0'.repeat(pattern!.rightQuietModules))).toBe(true);

    // Guard bars
    expect(pattern!.leftGuard).toBe('101');
    expect(pattern!.centerGuard).toBe('01010');
    expect(pattern!.rightGuard).toBe('101');
    expect(pattern!.dataBits.length).toBe(95);

    // Parity for leading digit 5 is L G G L L G:
    // 0(L)=0001101, 1(G)=0110011, 2(G)=0011011, 3(L)=0111101, 4(L)=0100011, 5(G)=0111001
    expect(pattern!.leftBits).toBe('000110101100110011011011110101000110111001');
    // Right 6 digits R-encoding:
    // 6(R)=1010000, 7(R)=1000100, 8(R)=1001000, 9(R)=1110100, 0(R)=1110010, 0(R)=1110010
    expect(pattern!.rightBits).toBe('101000010001001001000111010011100101110010');
  });

  it('computes the check digit from a 12-digit payload and rejects invalid 13-digit check digits', () => {
    const from12 = encodeEan13Pattern('501234567890');
    expect(from12?.code).toBe('5012345678900');
    expect(from12?.checkDigit).toBe(0);

    const vector2 = encodeEan13Pattern('400638133393');
    expect(vector2?.code).toBe('4006381333931');
    expect(vector2?.checkDigit).toBe(1);

    // Wrong check digit must be rejected
    expect(encodeEan13Pattern('5012345678901')).toBeNull();
    expect(encodeEan13Pattern('0000000000000')).toBeNull();
    expect(encodeEan13Pattern('FAB-COT-001')).toBeNull();
  });
});

describe('Barcode format selection & check-digit validation', () => {
  it('selects EAN13 for 13-digit values with a valid EAN-13 check digit', () => {
    const sample = '5012345678900';
    expect(validateEan13CheckDigit(sample)).toBe(true);
    const result = selectBarcodeFormat(sample);
    expect(result).toEqual({
      isEmpty: false,
      normalizedValue: sample,
      format: 'EAN13',
      isValidEan13: true
    });
  });

  it('falls back to CODE128 when a 13-digit number has an invalid check digit or alphanumeric value', () => {
    expect(selectBarcodeFormat('5012345678901').format).toBe('CODE128');
    expect(selectBarcodeFormat('0000000000000').format).toBe('CODE128');
    expect(selectBarcodeFormat('FAB-COT-001').format).toBe('CODE128');
    expect(selectBarcodeFormat('12345678').format).toBe('CODE128');
  });

  it('treats N/A, empty strings, and whitespace as empty (No Barcode)', () => {
    expect(selectBarcodeFormat('N/A').isEmpty).toBe(true);
    expect(selectBarcodeFormat('n/a').isEmpty).toBe(true);
    expect(selectBarcodeFormat('   ').isEmpty).toBe(true);
    expect(selectBarcodeFormat('').isEmpty).toBe(true);
    expect(selectBarcodeFormat(undefined).isEmpty).toBe(true);
  });

  it('validates check digits for all rendered EAN-13 values in seed inventory', () => {
    for (const item of INITIAL_INVENTORY) {
      const rendered = renderBarcodeSvg(item.barcode);
      expect(rendered).not.toBeNull();
      expect(rendered?.format).toBe('EAN13');
      expect(rendered?.svg).toContain('<svg');
      expect(rendered?.svg).toContain('<rect');
      expect(isValidRenderedEan13(rendered!.value)).toBe(true);
      const expectedCheck = calculateEan13CheckDigit(rendered!.value.slice(0, 12));
      expect(Number(rendered!.value[12])).toBe(expectedCheck);
    }
  });

  it('renders CODE128 SVG with human-readable value and QR SVG with quiet zone 4', async () => {
    const code128 = renderBarcodeSvg('SKU-9981-A');
    expect(code128).not.toBeNull();
    expect(code128?.format).toBe('CODE128');
    expect(code128?.svg).toContain('<svg');
    expect(code128?.svg).toContain('SKU-9981-A');

    const qr = await renderQrSvg('SKU-9981-A');
    expect(qr).not.toBeNull();
    expect(qr).toContain('<svg');
    expect(QR_QUIET_ZONE_MODULES).toBe(4);
  });
});

describe('Label layout math (A4 3x8, single, thermal 50x25 mm, A4 4x10)', () => {
  function assertNoOverlapAndInBounds(layout: 'a4_3x8' | 'a4_4x10' | 'single' | 'thermal_50x25', count: number) {
    const plan = computeLabelSheetPlan(layout, count);
    const { geometry, slots } = plan;

    for (let page = 0; page < plan.pageCount; page += 1) {
      const pageSlots = slots.filter((s) => s.pageIndex === page);
      expect(pageSlots.length).toBeLessThanOrEqual(geometry.labelsPerPage);

      for (const s of pageSlots) {
        expect(s.xMm).toBeGreaterThanOrEqual(geometry.marginLeftMm - 0.001);
        expect(s.yMm).toBeGreaterThanOrEqual(geometry.marginTopMm - 0.001);
        expect(s.xMm + s.widthMm).toBeLessThanOrEqual(geometry.pageWidthMm - geometry.marginRightMm + 0.01);
        expect(s.yMm + s.heightMm).toBeLessThanOrEqual(geometry.pageHeightMm - geometry.marginBottomMm + 0.01);
      }

      // Check pairwise non-overlap on the same page
      for (let i = 0; i < pageSlots.length; i += 1) {
        for (let j = i + 1; j < pageSlots.length; j += 1) {
          const a = pageSlots[i];
          const b = pageSlots[j];
          const separated =
            a.xMm + a.widthMm <= b.xMm + 0.001 ||
            b.xMm + b.widthMm <= a.xMm + 0.001 ||
            a.yMm + a.heightMm <= b.yMm + 0.001 ||
            b.yMm + b.heightMm <= a.yMm + 0.001;
          expect(separated).toBe(true);
        }
      }
    }
  }

  it('places 24 labels per A4 3x8 sheet with clean page break at label 25 and zero overlap', () => {
    const plan = computeLabelSheetPlan('a4_3x8', 25);
    expect(plan.geometry.pageWidthMm).toBe(210);
    expect(plan.geometry.pageHeightMm).toBe(297);
    expect(plan.geometry.labelsPerPage).toBe(24);
    expect(plan.pageCount).toBe(2);
    expect(plan.slots[23].pageIndex).toBe(0);
    expect(plan.slots[24].pageIndex).toBe(1);
    expect(plan.slots[24].row).toBe(0);
    expect(plan.slots[24].col).toBe(0);
    assertNoOverlapAndInBounds('a4_3x8', 25);
  });

  it('places 1 centered label per page for single-label mode', () => {
    const plan = computeLabelSheetPlan('single', 3);
    expect(plan.geometry.pageWidthMm).toBe(210);
    expect(plan.geometry.pageHeightMm).toBe(297);
    expect(plan.geometry.labelsPerPage).toBe(1);
    expect(plan.pageCount).toBe(3);
    expect(plan.slots.map((s) => s.pageIndex)).toEqual([0, 1, 2]);
    assertNoOverlapAndInBounds('single', 3);
  });

  it('places 1 full-bleed 50x25 mm label per page for thermal mode', () => {
    const plan = computeLabelSheetPlan('thermal_50x25', 4);
    expect(plan.geometry.pageWidthMm).toBe(50);
    expect(plan.geometry.pageHeightMm).toBe(25);
    expect(plan.geometry.labelsPerPage).toBe(1);
    expect(plan.pageCount).toBe(4);
    expect(plan.slots[0]).toMatchObject({ xMm: 0, yMm: 0, widthMm: 50, heightMm: 25, pageIndex: 0 });
    assertNoOverlapAndInBounds('thermal_50x25', 4);
  });

  it('places 40 labels per A4 4x10 sheet without overlap', () => {
    const plan = computeLabelSheetPlan('a4_4x10', 41);
    expect(plan.geometry.labelsPerPage).toBe(40);
    expect(plan.pageCount).toBe(2);
    assertNoOverlapAndInBounds('a4_4x10', 41);
  });

  it('enforces EAN-13 module width >= 0.33 mm, extended guard bars, 1+6+6 digits, and zero clipping across all layouts', () => {
    const longNameItem = {
      name: 'Extra Long Handwoven Combed Organic Cotton Industrial Twill Fabric Roll',
      sku: 'FAB-COT-001',
      barcode: '5012345678900',
      price: 250
    };

    for (const layout of ['a4_3x8', 'a4_4x10', 'single', 'thermal_50x25'] as const) {
      const geo = getLabelLayoutGeometry(layout);
      const model = buildLabelCardModel(longNameItem, {
        widthMm: geo.labelWidthMm,
        heightMm: geo.labelHeightMm,
        codeKind: 'barcode',
        showCutBorder: geo.showCutBorder
      });
      expect(model).not.toBeNull();
      expect(model!.format).toBe('EAN13');
      expect(model!.moduleWidthMm).toBeGreaterThanOrEqual(EAN13_MIN_MODULE_WIDTH_MM);
      expect(model!.titleText.text.endsWith('...')).toBe(true);
      // 1 leading digit + 6 left digits + 6 right digits = 13 aligned digit labels
      expect(model!.barcodeTexts).toHaveLength(13);
      expect(model!.barcodeTexts.map((d) => d.text).join('')).toBe('5012345678900');

      // Guard bars extend strictly lower than standard data bars
      const heights = new Set(model!.barcodeRects.map((r) => r.heightMm));
      expect(heights.size).toBe(2);
      const [minH, maxH] = [...heights].sort((a, b) => a - b);
      expect(maxH).toBeGreaterThan(minH);

      // Zero bars clipped outside label edges
      for (const rect of model!.barcodeRects) {
        expect(rect.xMm).toBeGreaterThanOrEqual(0);
        expect(rect.yMm).toBeGreaterThanOrEqual(0);
        expect(rect.xMm + rect.widthMm).toBeLessThanOrEqual(geo.labelWidthMm + 0.01);
        expect(rect.yMm + rect.heightMm).toBeLessThanOrEqual(geo.labelHeightMm + 0.01);
      }
    }
  });
});

describe('Embedded / sandboxed print context detection (stubbed window)', () => {
  it('prefers Print as primary in a normal top-level window', () => {
    const win: { self?: unknown; top?: unknown; print: () => void; frameElement: null } = {
      print: () => {},
      frameElement: null
    };
    win.self = win;
    win.top = win;

    const info = detectPrintEnvironment(win, false);
    expect(info.isEmbedded).toBe(false);
    expect(info.isSandboxedWithoutModals).toBe(false);
    expect(info.hasPrintApi).toBe(true);
    expect(info.preferPdfPrimary).toBe(false);
  });

  it('prefers Download PDF as primary inside an iframe (self !== top)', () => {
    const info = detectPrintEnvironment(
      { self: {}, top: {}, print: () => {}, frameElement: null },
      false
    );
    expect(info.isEmbedded).toBe(true);
    expect(info.preferPdfPrimary).toBe(true);
  });

  it('detects sandbox="allow-scripts" iframe without allow-modals', () => {
    const info = detectPrintEnvironment(
      {
        self: {},
        top: {},
        print: () => {},
        frameElement: { getAttribute: (name: string) => (name === 'sandbox' ? 'allow-scripts' : null) }
      },
      false
    );
    expect(info.isEmbedded).toBe(true);
    expect(info.isSandboxedWithoutModals).toBe(true);
    expect(info.preferPdfPrimary).toBe(true);
  });

  it('handles cross-origin top access throwing SecurityError and session print failure', () => {
    const crossOriginWin = {
      self: {},
      get top() {
        throw new Error('Blocked a frame with origin');
      },
      print: () => {}
    };
    expect(detectPrintEnvironment(crossOriginWin, false).isEmbedded).toBe(true);
    expect(detectPrintEnvironment(crossOriginWin, false).preferPdfPrimary).toBe(true);

    // Top-level window after failed print probe switches to PDF primary
    const topWin: { self?: unknown; top?: unknown; print: () => void } = { print: () => {} };
    topWin.self = topWin;
    topWin.top = topWin;
    expect(detectPrintEnvironment(topWin, true).preferPdfPrimary).toBe(true);
  });
});

describe('Filename sanitising & ZIP / PDF / Printable HTML outputs', () => {
  const SAFE_FILENAME_PATTERN = /^[A-Za-z0-9 ._-]+$/;

  it('sanitises SKUs and label filenames to only letters, digits, spaces, and . _ -', () => {
    const cases = [
      'FAB-COT-001',
      'SKU/2025\\Batch:01*?"<>|',
      '../../etc/passwd',
      '  .hidden..file.  ',
      'Item #42 (Cotton 100%)',
      'தமிழ்-SKU-01',
      ''
    ];

    for (const raw of cases) {
      const safe = sanitizeBarcodeFilename(raw);
      expect(safe.length).toBeGreaterThan(0);
      expect(SAFE_FILENAME_PATTERN.test(safe)).toBe(true);
      expect(safe.includes('..')).toBe(false);
      expect(safe.startsWith('.')).toBe(false);
    }

    const pdfName = buildLabelDownloadFilename('FAB-COT-001', 'label', 'pdf');
    expect(pdfName).toBe('FAB-COT-001 label.pdf');
    expect(SAFE_FILENAME_PATTERN.test(pdfName)).toBe(true);

    const dirtyName = buildLabelDownloadFilename('SKU/1:2*3', '50x25mm label', 'pdf');
    expect(SAFE_FILENAME_PATTERN.test(dirtyName)).toBe(true);
    expect(dirtyName.endsWith('.pdf')).toBe(true);
  });

  it('deduplicates colliding sanitised SKUs cleanly', () => {
    const names = buildUniqueZipFilenames(['SKU/01', 'SKU:01', 'SKU-01'], 'png');
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(3);
    for (const name of names) {
      expect(SAFE_FILENAME_PATTERN.test(name)).toBe(true);
      expect(name.endsWith('.png')).toBe(true);
    }
  });

  it('builds a valid JSZip archive named by sanitised SKU and skips N/A items', async () => {
    const sampleItems: InventoryItem[] = [
      ...INITIAL_INVENTORY.slice(0, 2),
      {
        ...INITIAL_INVENTORY[0],
        id: 'custom-slash',
        name: 'Special Roll',
        sku: 'ROLL/50% #A',
        barcode: 'ROLL-50-A'
      },
      {
        ...INITIAL_INVENTORY[0],
        id: 'no-bc',
        name: 'No Barcode Item',
        sku: 'NO-BC-1',
        barcode: 'N/A'
      }
    ];

    const result = await buildBarcodesZip(sampleItems, { kind: 'barcode', fileFormat: 'svg' });
    expect(result.exportedCount).toBe(3);
    expect(result.skippedCount).toBe(1);
    for (const name of result.filenames) {
      expect(SAFE_FILENAME_PATTERN.test(name)).toBe(true);
    }

    const loaded = await JSZip.loadAsync(result.blob);
    const entryNames = Object.keys(loaded.files);
    expect(entryNames).toHaveLength(3);
    const firstSvg = await loaded.files[entryNames[0]].async('string');
    expect(firstSvg).toContain('<svg');
  });

  it('generates true physical-size vector PDFs for Thermal 50x25 mm and A4 3x8 with repeated quantities', async () => {
    const item = INITIAL_INVENTORY[0];
    const renderItem = {
      name: item.name,
      sku: item.sku,
      barcode: item.barcode!,
      price: 250
    };

    // Thermal 50x25 mm: 3 copies -> 3 pages of exact 50x25 mm (141.73 x 70.87 pt)
    const thermalPdf = await buildLabelsPdf([renderItem, renderItem, renderItem], 'thermal_50x25', 'barcode');
    expect(thermalPdf.pageCount).toBe(3);
    expect(thermalPdf.labelCount).toBe(3);
    const thermalText = Buffer.from(thermalPdf.bytes).toString('latin1');
    expect(thermalText.startsWith('%PDF-')).toBe(true);
    // 50mm = 141.732pt, 25mm = 70.866pt
    const thermalBox = thermalText.match(/\/MediaBox \[0(?:\.0+)? 0(?:\.0+)? ([0-9.]+) ([0-9.]+)\]/);
    expect(thermalBox).not.toBeNull();
    expect(Number(thermalBox![1])).toBeCloseTo((50 * 72) / 25.4, 2);
    expect(Number(thermalBox![2])).toBeCloseTo((25 * 72) / 25.4, 2);
    expect(thermalText).toContain('/Count 3');

    // A4 3x8: 25 copies -> 2 pages of exact A4 (210mm x 297mm = 595.276 x 841.890 pt)
    const manyLabels = Array.from({ length: 25 }, () => renderItem);
    const a4Pdf = await buildLabelsPdf(manyLabels, 'a4_3x8', 'barcode');
    expect(a4Pdf.pageCount).toBe(2);
    expect(a4Pdf.labelCount).toBe(25);
    const a4Text = Buffer.from(a4Pdf.bytes).toString('latin1');
    expect(a4Text.startsWith('%PDF-')).toBe(true);
    const a4Box = a4Text.match(/\/MediaBox \[0(?:\.0+)? 0(?:\.0+)? ([0-9.]+) ([0-9.]+)\]/);
    expect(a4Box).not.toBeNull();
    expect(Number(a4Box![1])).toBeCloseTo((210 * 72) / 25.4, 2);
    expect(Number(a4Box![2])).toBeCloseTo((297 * 72) / 25.4, 2);
    expect(a4Text).toContain('/Count 2');
  });

  it('builds standalone printable HTML with exact @page dimensions and auto-print script', () => {
    const item = INITIAL_INVENTORY[0];
    const html = buildPrintableLabelSheetHtml(
      [{ name: item.name, sku: item.sku, barcode: item.barcode!, price: 250 }],
      'thermal_50x25',
      'barcode',
      'Thermal Test',
      true
    );
    expect(html).toContain('@page { size: 50mm 25mm; margin: 0; }');
    expect(html).toContain('window.print()');
    expect(html).toContain('<svg');
  });

  it('resolves item prices and clamps label copy quantities to [1, 200]', () => {
    expect(resolveItemLabelPrice(INITIAL_INVENTORY[0], INITIAL_SALES_ORDERS, INITIAL_PURCHASE_ORDERS)).toBe(250);
    expect(resolveItemLabelPrice(INITIAL_INVENTORY[2], INITIAL_SALES_ORDERS, INITIAL_PURCHASE_ORDERS)).toBe(8);
    expect(clampLabelQuantity(0)).toBe(1);
    expect(clampLabelQuantity(3.9)).toBe(3);
    expect(clampLabelQuantity(999)).toBe(200);
    expect(clampLabelQuantity(Number.NaN)).toBe(1);
    expect(buildLabelPrintCss('thermal_50x25')).toContain('size: 50mm 25mm');
  });
});

describe('Round-trip scan verification through Finder ZXing decoder & item resolver', () => {
  it('decodes unified label card SVGs (EAN-13 50x25mm, Code 128, QR) via ZXing MultiFormatReader and resolves the item in Finder', async () => {
    const {
      BarcodeFormat,
      BinaryBitmap,
      DecodeHintType,
      HybridBinarizer,
      MultiFormatReader,
      RGBLuminanceSource
    } = await import('@zxing/library');
    const { resolveItem } = await import('../src/rules/scanParsing');

    const rasterizeMmSvgLuminance = (svg: string, pxPerMm = 12): { width: number; height: number; lum: Uint8ClampedArray } => {
      const vbMatch = svg.match(/viewBox="0 0 (\d+(?:\.\d+)?) (\d+(?:\.\d+)?)"/);
      const vbW = Number(vbMatch?.[1] || 50);
      const vbH = Number(vbMatch?.[2] || 25);
      const width = Math.ceil(vbW * pxPerMm);
      const height = Math.ceil(vbH * pxPerMm);
      const lum = new Uint8ClampedArray(width * height);
      lum.fill(255);

      const rectRegex = /<rect\s+([^>]+)\/>/g;
      let m: RegExpExecArray | null;
      while ((m = rectRegex.exec(svg)) !== null) {
        const attrs = m[1];
        const fill = attrs.match(/fill="([^"]+)"/)?.[1] || '#000000';
        if (fill.toLowerCase() !== '#000000' && fill.toLowerCase() !== 'black') continue;
        const rx = Math.round(Number(attrs.match(/x="([^"]+)"/)?.[1] || 0) * pxPerMm);
        const ry = Math.round(Number(attrs.match(/y="([^"]+)"/)?.[1] || 0) * pxPerMm);
        const rw = Math.max(1, Math.round(Number(attrs.match(/width="([^"]+)"/)?.[1] || 0) * pxPerMm));
        const rh = Math.max(1, Math.round(Number(attrs.match(/height="([^"]+)"/)?.[1] || 0) * pxPerMm));
        for (let y = Math.max(0, ry); y < Math.min(height, ry + rh); y += 1) {
          for (let x = Math.max(0, rx); x < Math.min(width, rx + rw); x += 1) {
            lum[y * width + x] = 0;
          }
        }
      }
      return { width, height, lum };
    };

    const decodeImage = (width: number, height: number, lum: Uint8ClampedArray) => {
      const hints = new Map<unknown, unknown>();
      hints.set(DecodeHintType.POSSIBLE_FORMATS, [
        BarcodeFormat.EAN_13,
        BarcodeFormat.EAN_8,
        BarcodeFormat.UPC_A,
        BarcodeFormat.UPC_E,
        BarcodeFormat.CODE_128,
        BarcodeFormat.CODE_39,
        BarcodeFormat.QR_CODE
      ]);
      const reader = new MultiFormatReader();
      reader.setHints(hints as Map<import('@zxing/library').DecodeHintType, unknown>);
      const source = new RGBLuminanceSource(lum, width, height);
      const bitmap = new BinaryBitmap(new HybridBinarizer(source));
      return reader.decode(bitmap);
    };

    const targetItem = INITIAL_INVENTORY[0];

    // 1. Thermal 50x25 mm EAN-13 label card at 300 DPI (12 px/mm)
    const eanLabelSvg = renderLabelCardSvg(
      { name: targetItem.name, sku: targetItem.sku, barcode: targetItem.barcode!, price: 250 },
      'thermal_50x25',
      'barcode'
    );
    expect(eanLabelSvg).not.toBeNull();
    const eanImg = rasterizeMmSvgLuminance(eanLabelSvg!, 12);
    const eanResult = decodeImage(eanImg.width, eanImg.height, eanImg.lum);
    expect(eanResult.getText()).toBe(targetItem.barcode);
    expect(eanResult.getBarcodeFormat()).toBe(BarcodeFormat.EAN_13);
    const eanResolved = resolveItem(eanResult.getText(), INITIAL_INVENTORY);
    expect('item' in eanResolved).toBe(true);
    if ('item' in eanResolved) {
      expect(eanResolved.item.id).toBe(targetItem.id);
    }

    // 2. A4 3x8 Code 128 label card at 300 DPI
    const c128LabelSvg = renderLabelCardSvg(
      { name: targetItem.name, sku: targetItem.sku, barcode: targetItem.sku, price: 250 },
      'a4_3x8',
      'barcode'
    );
    expect(c128LabelSvg).not.toBeNull();
    const c128Img = rasterizeMmSvgLuminance(c128LabelSvg!, 12);
    const c128Result = decodeImage(c128Img.width, c128Img.height, c128Img.lum);
    expect(c128Result.getText()).toBe(targetItem.sku);
    expect(c128Result.getBarcodeFormat()).toBe(BarcodeFormat.CODE_128);
    const c128Resolved = resolveItem(c128Result.getText(), INITIAL_INVENTORY);
    expect('item' in c128Resolved).toBe(true);

    // 3. Single-label QR card (ECC M, 4-module quiet zone) at 300 DPI
    const qrLabelSvg = renderLabelCardSvg(
      { name: targetItem.name, sku: targetItem.sku, barcode: targetItem.barcode!, price: 250 },
      'single',
      'qr'
    );
    expect(qrLabelSvg).not.toBeNull();
    const qrImg = rasterizeMmSvgLuminance(qrLabelSvg!, 12);
    const qrResult = decodeImage(qrImg.width, qrImg.height, qrImg.lum);
    expect(qrResult.getText()).toBe(targetItem.barcode);
    expect(qrResult.getBarcodeFormat()).toBe(BarcodeFormat.QR_CODE);
    const qrResolved = resolveItem(qrResult.getText(), INITIAL_INVENTORY);
    expect('item' in qrResolved).toBe(true);
    if ('item' in qrResolved) {
      expect(qrResolved.item.id).toBe(targetItem.id);
    }
  });
});
