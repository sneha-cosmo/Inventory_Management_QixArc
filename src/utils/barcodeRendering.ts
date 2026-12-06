/**
 * Unified client-side barcode & QR label renderer.
 *
 * ONE geometry model (`buildLabelCardModel`) powers:
 *  - Dialog live preview (React SVG)
 *  - Download SVG (single label / standalone code)
 *  - Download PNG (single label / ZIP export at >= 300 DPI)
 *  - Download PDF (true vector jsPDF at exact physical mm: A4 3x8, A4 4x10, Single, Thermal 50x25 mm)
 *  - Open printable page (standalone new-tab HTML with exact @page CSS and auto-print)
 */

import JsBarcode from 'jsbarcode';
import JSZip from 'jszip';
import QRCode from 'qrcode';
import type { InventoryItem } from '../types';
import {
  BarcodeCodeKind,
  BarcodeSymbology,
  EAN13_MIN_MODULE_WIDTH_MM,
  LabelPrintLayout,
  QR_ERROR_CORRECTION_LEVEL,
  QR_QUIET_ZONE_MODULES,
  buildUniqueZipFilenames,
  computeLabelSheetPlan,
  encodeEan13Pattern,
  getLabelLayoutGeometry,
  selectBarcodeFormat,
  truncateLabelText
} from '../rules/barcodeGeneration';
import { formatPdfRs } from './documentPdf';

export const BARCODE_FONT_STACK =
  "'OCR-B', 'OCRB', 'OCR B', ui-monospace, 'SFMono-Regular', Menlo, Monaco, Consolas, monospace";

export interface BarcodeSvgOptions {
  width?: number;
  height?: number;
  fontSize?: number;
  margin?: number;
  displayValue?: boolean;
  background?: string;
  lineColor?: string;
  textMargin?: number;
}

export interface RenderedBarcodeSvg {
  svg: string;
  format: BarcodeSymbology;
  value: string;
  width: number;
  height: number;
}

export interface LabelRenderItem {
  name: string;
  sku: string;
  barcode: string;
  price: number | null;
}

export interface LabelRectPrimitive {
  xMm: number;
  yMm: number;
  widthMm: number;
  heightMm: number;
}

export interface LabelTextPrimitive {
  text: string;
  xMm: number;
  yMm: number;
  fontSizeMm: number;
  anchor: 'start' | 'middle' | 'end';
  bold?: boolean;
  monospace?: boolean;
}

export interface LabelCardModel {
  widthMm: number;
  heightMm: number;
  showCutBorder: boolean;
  format: BarcodeSymbology | 'QR';
  moduleWidthMm: number;
  titleText: LabelTextPrimitive;
  barcodeRects: LabelRectPrimitive[];
  barcodeTexts: LabelTextPrimitive[];
  skuText: LabelTextPrimitive;
  priceText: LabelTextPrimitive | null;
  value: string;
}

interface JsBarcodeEncodingChunk {
  data: string;
  text?: string;
}

interface JsBarcodeObjectOutput {
  encodings?: JsBarcodeEncodingChunk[];
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function roundMm(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Encodes a non-EAN-13 value using JsBarcode's Code 128 encoder into a raw bitstring.
 */
export function encodeCode128Bits(value: string): string {
  const out: JsBarcodeObjectOutput = {};
  JsBarcode(out, value, {
    format: 'CODE128',
    displayValue: false
  });
  return (out.encodings ?? []).map((chunk) => chunk.data).join('');
}

/**
 * Computes pure millimeter vector primitives for a complete printed/previewed label card
 * (Item Name + EAN-13/Code128/QR + SKU + Price), guaranteeing zero clipping and
 * EAN-13 module width >= 0.33 mm.
 */
export function buildLabelCardModel(
  item: LabelRenderItem,
  options: {
    widthMm: number;
    heightMm: number;
    codeKind: BarcodeCodeKind;
    showCutBorder?: boolean;
    currencyStyle?: 'symbol' | 'pdf';
  }
): LabelCardModel | null {
  const selection = selectBarcodeFormat(item.barcode);
  if (selection.isEmpty || !selection.format) {
    return null;
  }

  const widthMm = options.widthMm;
  const heightMm = options.heightMm;
  const showCutBorder = options.showCutBorder ?? false;
  const currencyStyle = options.currencyStyle ?? 'symbol';

  const isCompact = heightMm <= 27 || widthMm <= 52;
  const padX = isCompact ? 1.5 : widthMm >= 80 ? 3.5 : 2.2;
  const padTop = isCompact ? 1.1 : heightMm >= 40 ? 2.6 : 1.6;
  const padBottom = isCompact ? 1.0 : heightMm >= 40 ? 2.4 : 1.4;

  const innerWidth = widthMm - padX * 2;
  const titleFontSizeMm = isCompact ? 2.3 : heightMm >= 40 ? 3.8 : 2.8;
  const metaFontSizeMm = isCompact ? 2.0 : heightMm >= 40 ? 3.1 : 2.3;

  // Approximate character capacity to truncate cleanly with ellipsis before edge clipping
  const maxTitleChars = Math.max(12, Math.floor(innerWidth / (titleFontSizeMm * 0.56)));
  const maxSkuChars = Math.max(10, Math.floor((innerWidth * 0.62) / (metaFontSizeMm * 0.6)));

  const titleBaselineY = padTop + titleFontSizeMm * 0.85;
  const metaBaselineY = heightMm - padBottom - metaFontSizeMm * 0.15;

  const codeZoneTop = titleBaselineY + (isCompact ? 0.9 : 1.8);
  const codeZoneBottom = metaBaselineY - metaFontSizeMm - (isCompact ? 0.8 : 1.6);
  const codeZoneHeight = Math.max(8, codeZoneBottom - codeZoneTop);

  const barcodeRects: LabelRectPrimitive[] = [];
  const barcodeTexts: LabelTextPrimitive[] = [];
  let moduleWidthMm = EAN13_MIN_MODULE_WIDTH_MM;
  let resolvedFormat: BarcodeSymbology | 'QR' = selection.format;

  if (options.codeKind === 'qr') {
    resolvedFormat = 'QR';
    const qr = QRCode.create(selection.normalizedValue, {
      errorCorrectionLevel: QR_ERROR_CORRECTION_LEVEL
    });
    const matrixSize = qr.modules.size;
    const totalModules = matrixSize + QR_QUIET_ZONE_MODULES * 2;
    const digitFontMm = isCompact ? 1.8 : heightMm >= 40 ? 2.7 : 2.1;
    const availQrHeight = Math.max(6, codeZoneHeight - digitFontMm - 0.9);
    const qrSideMm = Math.min(innerWidth * 0.72, availQrHeight);
    moduleWidthMm = qrSideMm / totalModules;

    const originX = (widthMm - qrSideMm) / 2;
    const originY = codeZoneTop;

    for (let y = 0; y < matrixSize; y += 1) {
      let x = 0;
      while (x < matrixSize) {
        if (qr.modules.get(y, x)) {
          const startX = x;
          while (x < matrixSize && qr.modules.get(y, x)) {
            x += 1;
          }
          barcodeRects.push({
            xMm: roundMm(originX + (startX + QR_QUIET_ZONE_MODULES) * moduleWidthMm),
            yMm: roundMm(originY + (y + QR_QUIET_ZONE_MODULES) * moduleWidthMm),
            widthMm: roundMm((x - startX) * moduleWidthMm),
            heightMm: roundMm(moduleWidthMm)
          });
        } else {
          x += 1;
        }
      }
    }

    barcodeTexts.push({
      text: truncateLabelText(selection.normalizedValue, Math.max(14, Math.floor(innerWidth / (digitFontMm * 0.62)))),
      xMm: roundMm(widthMm / 2),
      yMm: roundMm(originY + qrSideMm + digitFontMm * 0.95),
      fontSizeMm: digitFontMm,
      anchor: 'middle',
      monospace: true
    });
  } else if (selection.format === 'EAN13') {
    const pattern = encodeEan13Pattern(selection.normalizedValue);
    if (!pattern) return null;

    resolvedFormat = 'EAN13';
    // Guarantee >= 0.33 mm module width while fitting cleanly inside innerWidth
    const maxFittingModW = innerWidth / pattern.totalModules;
    const capModW = widthMm >= 80 ? 0.56 : widthMm >= 58 ? 0.44 : 0.39;
    moduleWidthMm = Math.max(EAN13_MIN_MODULE_WIDTH_MM, Math.min(capModW, maxFittingModW));

    const totalBarcodeWidth = pattern.totalModules * moduleWidthMm;
    const originX = Math.max(0.4, (widthMm - totalBarcodeWidth) / 2);

    const digitFontMm = Math.min(
      isCompact ? 2.4 : heightMm >= 40 ? 3.8 : 2.8,
      moduleWidthMm * 6.8
    );
    const guardExtensionMm = Math.max(1.2, digitFontMm * 0.65);
    const dataBarHeight = Math.max(5.5, codeZoneHeight - digitFontMm - 0.7);
    const guardBarHeight = dataBarHeight + guardExtensionMm;
    const digitBaselineY = codeZoneTop + dataBarHeight + digitFontMm * 0.92;

    const isGuardModule = (moduleIndex: number): boolean => {
      const { left, center, right } = pattern.guardModuleRanges;
      return (
        (moduleIndex >= left[0] && moduleIndex < left[1]) ||
        (moduleIndex >= center[0] && moduleIndex < center[1]) ||
        (moduleIndex >= right[0] && moduleIndex < right[1])
      );
    };

    // Merge contiguous same-height '1' runs into crisp vector rectangles
    let idx = 0;
    while (idx < pattern.totalModules) {
      if (pattern.fullModules[idx] === '1') {
        const guard = isGuardModule(idx);
        const runStart = idx;
        while (
          idx < pattern.totalModules &&
          pattern.fullModules[idx] === '1' &&
          isGuardModule(idx) === guard
        ) {
          idx += 1;
        }
        barcodeRects.push({
          xMm: roundMm(originX + runStart * moduleWidthMm),
          yMm: roundMm(codeZoneTop),
          widthMm: roundMm((idx - runStart) * moduleWidthMm),
          heightMm: roundMm(guard ? guardBarHeight : dataBarHeight)
        });
      } else {
        idx += 1;
      }
    }

    // Standard GS1 EAN-13 human-readable layout:
    // 1st digit outside left quiet zone, 6 left digits centered under left half,
    // 6 right digits centered under right half.
    const leftGuardStart = pattern.guardModuleRanges.left[0];
    const leftDataStart = pattern.guardModuleRanges.left[1];
    const rightDataStart = pattern.guardModuleRanges.center[1];

    // Leading digit sits cleanly inside the left quiet zone before the left guard bar
    barcodeTexts.push({
      text: pattern.firstDigit,
      xMm: roundMm(originX + (leftGuardStart - 4.5) * moduleWidthMm),
      yMm: roundMm(digitBaselineY),
      fontSizeMm: roundMm(digitFontMm),
      anchor: 'middle',
      monospace: true
    });

    // Left 6 digits: each aligned directly under its 7-module bar group
    for (let i = 0; i < 6; i += 1) {
      barcodeTexts.push({
        text: pattern.leftDigits[i],
        xMm: roundMm(originX + (leftDataStart + (i + 0.5) * 7) * moduleWidthMm),
        yMm: roundMm(digitBaselineY),
        fontSizeMm: roundMm(digitFontMm),
        anchor: 'middle',
        monospace: true
      });
    }

    // Right 6 digits: each aligned directly under its 7-module bar group
    for (let i = 0; i < 6; i += 1) {
      barcodeTexts.push({
        text: pattern.rightDigits[i],
        xMm: roundMm(originX + (rightDataStart + (i + 0.5) * 7) * moduleWidthMm),
        yMm: roundMm(digitBaselineY),
        fontSizeMm: roundMm(digitFontMm),
        anchor: 'middle',
        monospace: true
      });
    }
  } else {
    // Code 128 for non-EAN-13 values (10-module quiet zones on left & right)
    resolvedFormat = 'CODE128';
    const quietModules = 10;
    const rawBits = encodeCode128Bits(selection.normalizedValue);
    const totalModules = rawBits.length + quietModules * 2;
    const maxFittingModW = innerWidth / Math.max(1, totalModules);
    const capModW = widthMm >= 80 ? 0.45 : 0.34;
    moduleWidthMm = Math.min(capModW, maxFittingModW);

    const totalBarcodeWidth = totalModules * moduleWidthMm;
    const originX = (widthMm - totalBarcodeWidth) / 2;

    const digitFontMm = isCompact ? 2.1 : heightMm >= 40 ? 3.2 : 2.5;
    const barHeight = Math.max(5.5, codeZoneHeight - digitFontMm - 0.8);
    const digitBaselineY = codeZoneTop + barHeight + digitFontMm * 0.92;

    let runStart = -1;
    for (let i = 0; i <= rawBits.length; i += 1) {
      const bit = i < rawBits.length ? rawBits[i] : '0';
      if (bit === '1' && runStart === -1) {
        runStart = i;
      } else if (bit !== '1' && runStart !== -1) {
        barcodeRects.push({
          xMm: roundMm(originX + (quietModules + runStart) * moduleWidthMm),
          yMm: roundMm(codeZoneTop),
          widthMm: roundMm((i - runStart) * moduleWidthMm),
          heightMm: roundMm(barHeight)
        });
        runStart = -1;
      }
    }

    barcodeTexts.push({
      text: truncateLabelText(
        selection.normalizedValue,
        Math.max(14, Math.floor(innerWidth / (digitFontMm * 0.6)))
      ),
      xMm: roundMm(widthMm / 2),
      yMm: roundMm(digitBaselineY),
      fontSizeMm: roundMm(digitFontMm),
      anchor: 'middle',
      monospace: true
    });
  }

  const formattedPrice =
    item.price !== null && Number.isFinite(item.price)
      ? currencyStyle === 'pdf'
        ? formatPdfRs(item.price, item.price % 1 === 0 ? 0 : 2)
        : `₹${item.price.toLocaleString('en-IN')}`
      : null;

  return {
    widthMm,
    heightMm,
    showCutBorder,
    format: resolvedFormat,
    moduleWidthMm: roundMm(moduleWidthMm),
    titleText: {
      text: truncateLabelText(item.name, maxTitleChars),
      xMm: roundMm(widthMm / 2),
      yMm: roundMm(titleBaselineY),
      fontSizeMm: roundMm(titleFontSizeMm),
      anchor: 'middle',
      bold: true
    },
    barcodeRects,
    barcodeTexts,
    skuText: {
      text: truncateLabelText(item.sku, maxSkuChars),
      xMm: roundMm(padX),
      yMm: roundMm(metaBaselineY),
      fontSizeMm: roundMm(metaFontSizeMm),
      anchor: 'start',
      monospace: true
    },
    priceText: formattedPrice
      ? {
          text: formattedPrice,
          xMm: roundMm(widthMm - padX),
          yMm: roundMm(metaBaselineY),
          fontSizeMm: roundMm(metaFontSizeMm),
          anchor: 'end',
          bold: true
        }
      : null,
    value: selection.normalizedValue
  };
}

/**
 * Serializes a LabelCardModel to standalone crisp SVG markup (physical mm dimensions).
 */
export function renderLabelCardModelToSvg(model: LabelCardModel): string {
  const { widthMm, heightMm, showCutBorder, titleText, barcodeRects, barcodeTexts, skuText, priceText } = model;

  const borderMarkup = showCutBorder
    ? `<rect x="0.15" y="0.15" width="${roundMm(widthMm - 0.3)}" height="${roundMm(heightMm - 0.3)}" rx="0.8" fill="none" stroke="#cbd5e1" stroke-width="0.25" />`
    : '';

  const rectMarkup = barcodeRects
    .map(
      (r) =>
        `<rect x="${r.xMm}" y="${r.yMm}" width="${r.widthMm}" height="${r.heightMm}" fill="#000000" />`
    )
    .join('');

  const textMarkup = barcodeTexts
    .map(
      (t) =>
        `<text x="${t.xMm}" y="${t.yMm}" text-anchor="${t.anchor}" font-family="${escapeXml(BARCODE_FONT_STACK)}" font-size="${t.fontSizeMm}" fill="#000000">${escapeXml(t.text)}</text>`
    )
    .join('');

  const priceMarkup = priceText
    ? `<text x="${priceText.xMm}" y="${priceText.yMm}" text-anchor="end" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" font-weight="700" font-size="${priceText.fontSizeMm}" fill="#0f172a">${escapeXml(priceText.text)}</text>`
    : '';

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${widthMm}mm" height="${heightMm}mm" viewBox="0 0 ${widthMm} ${heightMm}" shape-rendering="crispEdges">`,
    `<rect x="0" y="0" width="${widthMm}" height="${heightMm}" fill="#ffffff" />`,
    borderMarkup,
    `<text x="${titleText.xMm}" y="${titleText.yMm}" text-anchor="middle" font-family="ui-sans-serif, system-ui, -apple-system, sans-serif" font-weight="700" font-size="${titleText.fontSizeMm}" fill="#0f172a">${escapeXml(titleText.text)}</text>`,
    rectMarkup,
    textMarkup,
    `<text x="${skuText.xMm}" y="${skuText.yMm}" text-anchor="start" font-family="${escapeXml(BARCODE_FONT_STACK)}" font-size="${skuText.fontSizeMm}" fill="#334155">${escapeXml(skuText.text)}</text>`,
    priceMarkup,
    `</svg>`
  ].join('');
}

/**
 * Convenience helper to render a full label card SVG directly for a layout.
 */
export function renderLabelCardSvg(
  item: LabelRenderItem,
  layout: LabelPrintLayout,
  codeKind: BarcodeCodeKind
): string | null {
  const geo = getLabelLayoutGeometry(layout);
  const model = buildLabelCardModel(item, {
    widthMm: geo.labelWidthMm,
    heightMm: geo.labelHeightMm,
    codeKind,
    showCutBorder: geo.showCutBorder
  });
  return model ? renderLabelCardModelToSvg(model) : null;
}

/**
 * Renders a standalone barcode SVG (EAN-13 with proper quiet zones, extended guard bars,
 * and standard 1+6+6 aligned digits; or Code 128 for non-EAN-13 values).
 */
export function renderBarcodeSvg(
  rawValue: string | null | undefined,
  options: BarcodeSvgOptions = {}
): RenderedBarcodeSvg | null {
  const selection = selectBarcodeFormat(rawValue);
  if (selection.isEmpty || !selection.format) {
    return null;
  }

  const modW = options.width ?? 2.4;
  const barHeight = options.height ?? 72;
  const fontSize = options.fontSize ?? Math.round(modW * 6.5);
  const displayValue = options.displayValue ?? true;
  const background = options.background ?? '#ffffff';
  const lineColor = options.lineColor ?? '#000000';
  const marginY = options.margin ?? 12;

  if (selection.format === 'EAN13') {
    const pattern = encodeEan13Pattern(selection.normalizedValue);
    if (!pattern) return null;

    const totalWidth = Math.ceil(pattern.totalModules * modW);
    const guardExtra = displayValue ? Math.ceil(fontSize * 0.55) : 0;
    const textHeight = displayValue ? Math.ceil(fontSize + 6) : 0;
    const totalHeight = Math.ceil(marginY * 2 + barHeight + textHeight);

    const isGuard = (i: number): boolean => {
      const { left, center, right } = pattern.guardModuleRanges;
      return (
        (i >= left[0] && i < left[1]) ||
        (i >= center[0] && i < center[1]) ||
        (i >= right[0] && i < right[1])
      );
    };

    const rects: string[] = [];
    let idx = 0;
    while (idx < pattern.totalModules) {
      if (pattern.fullModules[idx] === '1') {
        const g = isGuard(idx);
        const start = idx;
        while (idx < pattern.totalModules && pattern.fullModules[idx] === '1' && isGuard(idx) === g) {
          idx += 1;
        }
        rects.push(
          `<rect x="${roundMm(start * modW)}" y="${marginY}" width="${roundMm((idx - start) * modW)}" height="${g ? barHeight + guardExtra : barHeight}" fill="${escapeXml(lineColor)}" />`
        );
      } else {
        idx += 1;
      }
    }

    const texts: string[] = [];
    if (displayValue) {
      const baselineY = roundMm(marginY + barHeight + fontSize * 0.95);
      const leftGuardStart = pattern.guardModuleRanges.left[0];
      const leftDataStart = pattern.guardModuleRanges.left[1];
      const rightDataStart = pattern.guardModuleRanges.center[1];

      texts.push(
        `<text x="${roundMm((leftGuardStart - 4.5) * modW)}" y="${baselineY}" text-anchor="middle" font-family="${escapeXml(BARCODE_FONT_STACK)}" font-size="${fontSize}" fill="${escapeXml(lineColor)}">${pattern.firstDigit}</text>`
      );
      for (let i = 0; i < 6; i += 1) {
        texts.push(
          `<text x="${roundMm((leftDataStart + (i + 0.5) * 7) * modW)}" y="${baselineY}" text-anchor="middle" font-family="${escapeXml(BARCODE_FONT_STACK)}" font-size="${fontSize}" fill="${escapeXml(lineColor)}">${pattern.leftDigits[i]}</text>`
        );
      }
      for (let i = 0; i < 6; i += 1) {
        texts.push(
          `<text x="${roundMm((rightDataStart + (i + 0.5) * 7) * modW)}" y="${baselineY}" text-anchor="middle" font-family="${escapeXml(BARCODE_FONT_STACK)}" font-size="${fontSize}" fill="${escapeXml(lineColor)}">${pattern.rightDigits[i]}</text>`
        );
      }
    }

    const svg = [
      `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}" shape-rendering="crispEdges">`,
      `<rect x="0" y="0" width="${totalWidth}" height="${totalHeight}" fill="${escapeXml(background)}" />`,
      ...rects,
      ...texts,
      `</svg>`
    ].join('');

    return {
      svg,
      format: 'EAN13',
      value: pattern.code,
      width: totalWidth,
      height: totalHeight
    };
  }

  // Code 128
  const quietModules = 10;
  const bits = encodeCode128Bits(selection.normalizedValue);
  const totalModules = bits.length + quietModules * 2;
  const totalWidth = Math.ceil(totalModules * modW);
  const textHeight = displayValue ? Math.ceil(fontSize + 6) : 0;
  const totalHeight = Math.ceil(marginY * 2 + barHeight + textHeight);

  const rects: string[] = [];
  let runStart = -1;
  for (let i = 0; i <= bits.length; i += 1) {
    const bit = i < bits.length ? bits[i] : '0';
    if (bit === '1' && runStart === -1) {
      runStart = i;
    } else if (bit !== '1' && runStart !== -1) {
      rects.push(
        `<rect x="${roundMm((quietModules + runStart) * modW)}" y="${marginY}" width="${roundMm((i - runStart) * modW)}" height="${barHeight}" fill="${escapeXml(lineColor)}" />`
      );
      runStart = -1;
    }
  }

  const textMarkup = displayValue
    ? `<text x="${roundMm(totalWidth / 2)}" y="${roundMm(marginY + barHeight + fontSize * 0.95)}" text-anchor="middle" font-family="${escapeXml(BARCODE_FONT_STACK)}" font-size="${fontSize}" fill="${escapeXml(lineColor)}">${escapeXml(selection.normalizedValue)}</text>`
    : '';

  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="${totalHeight}" viewBox="0 0 ${totalWidth} ${totalHeight}" shape-rendering="crispEdges">`,
    `<rect x="0" y="0" width="${totalWidth}" height="${totalHeight}" fill="${escapeXml(background)}" />`,
    ...rects,
    textMarkup,
    `</svg>`
  ].join('');

  return {
    svg,
    format: 'CODE128',
    value: selection.normalizedValue,
    width: totalWidth,
    height: totalHeight
  };
}

/**
 * Renders a crisp QR code SVG with ECC Level M and a 4-module quiet zone.
 */
export async function renderQrSvg(
  rawValue: string | null | undefined,
  size = 240
): Promise<string | null> {
  const selection = selectBarcodeFormat(rawValue);
  if (selection.isEmpty) return null;

  return QRCode.toString(selection.normalizedValue, {
    type: 'svg',
    width: size,
    margin: QR_QUIET_ZONE_MODULES,
    errorCorrectionLevel: QR_ERROR_CORRECTION_LEVEL,
    color: {
      dark: '#000000',
      light: '#ffffff'
    }
  });
}

/**
 * Renders a QR code PNG Blob with ECC Level M and a 4-module quiet zone.
 */
export async function renderQrPngBlob(
  rawValue: string | null | undefined,
  size = 480
): Promise<Blob | null> {
  const selection = selectBarcodeFormat(rawValue);
  if (selection.isEmpty) return null;

  const dataUrl = await QRCode.toDataURL(selection.normalizedValue, {
    width: size,
    margin: QR_QUIET_ZONE_MODULES,
    errorCorrectionLevel: QR_ERROR_CORRECTION_LEVEL,
    color: {
      dark: '#000000',
      light: '#ffffff'
    }
  });
  const response = await fetch(dataUrl);
  return response.blob();
}

/**
 * Rasterizes an SVG markup string to a high-DPI PNG Blob via HTMLCanvasElement.
 * Defaults to 300+ DPI (12 px/mm for millimeter SVGs).
 */
export async function svgMarkupToPngBlob(
  svgMarkup: string,
  pixelWidth?: number,
  pixelHeight?: number,
  scale = 3,
  paddingPx = 12
): Promise<Blob> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    throw new Error('Canvas PNG export requires a browser environment.');
  }

  const svgBlob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Failed to decode SVG for PNG export.'));
      image.src = url;
    });

    const targetW = pixelWidth ?? Math.ceil((img.naturalWidth || img.width || 300) * scale);
    const targetH = pixelHeight ?? Math.ceil((img.naturalHeight || img.height || 120) * scale);

    const canvas = document.createElement('canvas');
    canvas.width = targetW + paddingPx * 2;
    canvas.height = targetH + paddingPx * 2;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Unable to acquire 2D canvas context.');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, paddingPx, paddingPx, targetW, targetH);

    const blob = await new Promise<Blob | null>((resolve) => {
      canvas.toBlob(resolve, 'image/png');
    });
    if (!blob) {
      throw new Error('Failed to encode PNG blob.');
    }
    return blob;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Renders a single label card to a >= 300 DPI PNG Blob (12 px/mm = 304.8 DPI).
 */
export async function renderLabelCardPngBlob(
  item: LabelRenderItem,
  layout: LabelPrintLayout,
  codeKind: BarcodeCodeKind,
  dpi = 300
): Promise<Blob | null> {
  const geo = getLabelLayoutGeometry(layout);
  const svg = renderLabelCardSvg(item, layout, codeKind);
  if (!svg) return null;

  const pxPerMm = Math.max(12, dpi / 25.4);
  const pixelWidth = Math.ceil(geo.labelWidthMm * pxPerMm);
  const pixelHeight = Math.ceil(geo.labelHeightMm * pxPerMm);
  return svgMarkupToPngBlob(svg, pixelWidth, pixelHeight, 1, 0);
}

/**
 * Renders a standalone barcode or QR code PNG Blob (used by ZIP bulk export).
 */
export async function renderCodePngBlob(
  rawValue: string | null | undefined,
  kind: BarcodeCodeKind = 'barcode'
): Promise<Blob | null> {
  if (kind === 'qr') {
    return renderQrPngBlob(rawValue, 480);
  }
  const rendered = renderBarcodeSvg(rawValue, {
    width: 3,
    height: 96,
    fontSize: 19,
    margin: 18,
    displayValue: true,
    background: '#ffffff',
    lineColor: '#000000'
  });
  if (!rendered) return null;
  return svgMarkupToPngBlob(rendered.svg, rendered.width * 2, rendered.height * 2, 1, 16);
}

/**
 * Generates a true-vector, true-physical-size PDF of barcode/QR labels using jsPDF.
 * - Thermal 50x25 mm -> exact 50 x 25 mm landscape pages (1 label per page)
 * - A4 3x8 / A4 4x10 -> exact 210 x 297 mm portrait A4 grid sheets
 * - Single label -> exact 210 x 297 mm portrait A4 with 1 centered 90 x 48 mm label per page
 *
 * Uses the exact same `buildLabelCardModel` geometry as the dialog preview, SVG, PNG, and print page.
 */
export async function buildLabelsPdf(
  labels: ReadonlyArray<LabelRenderItem>,
  layout: LabelPrintLayout,
  codeKind: BarcodeCodeKind
): Promise<{ blob: Blob; bytes: Uint8Array; pageCount: number; labelCount: number }> {
  const { jsPDF } = await import('jspdf');
  const plan = computeLabelSheetPlan(layout, labels.length);
  const { geometry, slots } = plan;

  const doc = new jsPDF({
    orientation: geometry.orientation,
    unit: 'mm',
    format:
      layout === 'thermal_50x25'
        ? [geometry.pageWidthMm, geometry.pageHeightMm]
        : [geometry.pageWidthMm, geometry.pageHeightMm],
    compress: true
  });

  const MM_TO_PT = 72 / 25.4;

  let currentPage = 0;

  for (const slot of slots) {
    const label = labels[slot.index];
    if (slot.pageIndex > currentPage) {
      while (currentPage < slot.pageIndex) {
        doc.addPage([geometry.pageWidthMm, geometry.pageHeightMm], geometry.orientation);
        currentPage += 1;
      }
    }

    const model = buildLabelCardModel(label, {
      widthMm: slot.widthMm,
      heightMm: slot.heightMm,
      codeKind,
      showCutBorder: geometry.showCutBorder,
      currencyStyle: 'pdf'
    });
    if (!model) continue;

    // Pure white label background
    doc.setFillColor(255, 255, 255);
    doc.rect(slot.xMm, slot.yMm, slot.widthMm, slot.heightMm, 'F');

    if (model.showCutBorder) {
      doc.setDrawColor(203, 213, 225);
      doc.setLineWidth(0.2);
      doc.rect(slot.xMm, slot.yMm, slot.widthMm, slot.heightMm, 'S');
    }

    // Item name
    doc.setTextColor(15, 23, 42);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(model.titleText.fontSizeMm * MM_TO_PT);
    doc.text(
      model.titleText.text,
      slot.xMm + model.titleText.xMm,
      slot.yMm + model.titleText.yMm,
      { align: 'center' }
    );

    // Pure black vector barcode / QR bars
    doc.setFillColor(0, 0, 0);
    for (const r of model.barcodeRects) {
      doc.rect(slot.xMm + r.xMm, slot.yMm + r.yMm, r.widthMm, r.heightMm, 'F');
    }

    // Human-readable barcode digits (monospace Courier aligned 1+6+6 for EAN-13)
    doc.setTextColor(0, 0, 0);
    doc.setFont('courier', 'normal');
    for (const t of model.barcodeTexts) {
      doc.setFontSize(t.fontSizeMm * MM_TO_PT);
      doc.text(t.text, slot.xMm + t.xMm, slot.yMm + t.yMm, {
        align: t.anchor === 'middle' ? 'center' : t.anchor === 'end' ? 'right' : 'left'
      });
    }

    // Bottom metadata: SKU (left) + Price (right)
    doc.setTextColor(51, 65, 85);
    doc.setFont('courier', 'normal');
    doc.setFontSize(model.skuText.fontSizeMm * MM_TO_PT);
    doc.text(model.skuText.text, slot.xMm + model.skuText.xMm, slot.yMm + model.skuText.yMm, {
      align: 'left'
    });

    if (model.priceText) {
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(model.priceText.fontSizeMm * MM_TO_PT);
      doc.text(
        model.priceText.text,
        slot.xMm + model.priceText.xMm,
        slot.yMm + model.priceText.yMm,
        { align: 'right' }
      );
    }
  }

  const arrayBuffer = doc.output('arraybuffer');
  const bytes = new Uint8Array(arrayBuffer);
  const blob = new Blob([bytes], { type: 'application/pdf' });

  return {
    blob,
    bytes,
    pageCount: Math.max(1, plan.pageCount),
    labelCount: labels.length
  };
}

/**
 * Builds the standalone HTML document for "Open printable page" using the exact same
 * unified SVG label cards and exact physical @page millimeter geometry.
 */
export function buildPrintableLabelSheetHtml(
  labels: ReadonlyArray<LabelRenderItem>,
  layout: LabelPrintLayout,
  codeKind: BarcodeCodeKind,
  title: string,
  autoPrint = true
): string {
  const plan = computeLabelSheetPlan(layout, labels.length);
  const { geometry, slots, pageCount } = plan;

  const pagesMarkup: string[] = [];
  for (let pageIdx = 0; pageIdx < pageCount; pageIdx += 1) {
    const pageSlots = slots.filter((s) => s.pageIndex === pageIdx);
    const itemsHtml = pageSlots
      .map((slot) => {
        const label = labels[slot.index];
        const model = buildLabelCardModel(label, {
          widthMm: slot.widthMm,
          heightMm: slot.heightMm,
          codeKind,
          showCutBorder: geometry.showCutBorder
        });
        if (!model) return '';
        const svg = renderLabelCardModelToSvg(model);
        return `<div class="label-slot" style="left:${slot.xMm}mm;top:${slot.yMm}mm;width:${slot.widthMm}mm;height:${slot.heightMm}mm;">${svg}</div>`;
      })
      .join('');

    pagesMarkup.push(
      `<section class="print-page" style="width:${geometry.pageWidthMm}mm;height:${geometry.pageHeightMm}mm;">${itemsHtml}</section>`
    );
  }

  const autoPrintScript = autoPrint
    ? `<script>
(function () {
  function trigger() {
    var imgs = Array.prototype.slice.call(document.images || []);
    var pending = imgs.filter(function (img) { return !img.complete; });
    function runPrint() {
      setTimeout(function () {
        try { window.focus(); window.print(); } catch (e) {}
      }, 150);
    }
    if (pending.length === 0) {
      runPrint();
      return;
    }
    var remaining = pending.length;
    var done = false;
    function one() {
      remaining -= 1;
      if (!done && remaining <= 0) {
        done = true;
        runPrint();
      }
    }
    pending.forEach(function (img) {
      img.addEventListener('load', one, { once: true });
      img.addEventListener('error', one, { once: true });
    });
    setTimeout(function () {
      if (!done) { done = true; runPrint(); }
    }, 1500);
  }
  if (document.readyState === 'complete') { trigger(); }
  else { window.addEventListener('load', trigger, { once: true }); }
})();
</script>`
    : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8" />',
    `  <title>${escapeXml(title)}</title>`,
    '  <style>',
    `    @page { size: ${geometry.pageWidthMm}mm ${geometry.pageHeightMm}mm; margin: 0; }`,
    '    * { box-sizing: border-box; }',
    '    html, body { margin: 0; padding: 0; background: #f1f5f9; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-family: ui-sans-serif, system-ui, -apple-system, sans-serif; }',
    '    .toolbar { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 16px; background: #0f172a; color: #ffffff; font-size: 13px; }',
    '    .toolbar button { background: #4f46e5; color: #ffffff; border: 0; border-radius: 8px; padding: 7px 14px; font-weight: 700; cursor: pointer; font-size: 12px; }',
    '    .pages { display: flex; flex-direction: column; align-items: center; gap: 12px; padding: 16px; }',
    '    .print-page { position: relative; background: #ffffff; box-shadow: 0 2px 10px rgba(15,23,42,0.12); overflow: hidden; page-break-after: always; break-after: page; }',
    '    .print-page:last-child { page-break-after: auto; break-after: auto; }',
    '    .label-slot { position: absolute; overflow: hidden; }',
    '    .label-slot svg { display: block; width: 100%; height: 100%; }',
    '    @media print {',
    '      html, body { background: #ffffff; }',
    '      .toolbar { display: none !important; }',
    '      .pages { display: block; padding: 0; gap: 0; }',
    '      .print-page { box-shadow: none; margin: 0; }',
    '    }',
    '  </style>',
    '</head>',
    '<body>',
    `  <div class="toolbar"><span>${escapeXml(title)}</span><button type="button" onclick="window.print()">Print</button></div>`,
    `  <div class="pages">${pagesMarkup.join('')}</div>`,
    autoPrintScript,
    '</body>',
    '</html>'
  ].join('\n');
}

export interface OpenPrintablePageResult {
  ok: boolean;
  popupBlocked: boolean;
  error?: string;
}

/**
 * Opens the label sheet in a new browser tab via window.open and triggers print()
 * automatically after load. Detects popup blockers cleanly without throwing.
 */
export function openLabelPrintablePage(
  labels: ReadonlyArray<LabelRenderItem>,
  layout: LabelPrintLayout,
  codeKind: BarcodeCodeKind,
  title: string
): OpenPrintablePageResult {
  if (typeof window === 'undefined') {
    return { ok: false, popupBlocked: false, error: 'Window is unavailable.' };
  }

  try {
    const html = buildPrintableLabelSheetHtml(labels, layout, codeKind, title, true);
    const popup = window.open('', '_blank');
    if (!popup || popup.closed) {
      return { ok: false, popupBlocked: true };
    }
    popup.document.open();
    popup.document.write(html);
    popup.document.close();
    return { ok: true, popupBlocked: false };
  } catch (err) {
    return {
      ok: false,
      popupBlocked: false,
      error: err instanceof Error ? err.message : String(err)
    };
  }
}

/**
 * Triggers a client-side browser file download for a Blob.
 */
export function triggerBlobDownload(blob: Blob, filename: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  globalThis.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1500);
}

export interface ZipExportResult {
  blob: Blob;
  exportedCount: number;
  skippedCount: number;
  filenames: string[];
}

/**
 * Packages barcodes (or QR codes) for a list of inventory items into a ZIP archive.
 * Files are named by sanitised SKU (only letters, digits, spaces, `.`, `_`, `-`).
 */
export async function buildBarcodesZip(
  items: ReadonlyArray<InventoryItem>,
  options: {
    kind?: BarcodeCodeKind;
    fileFormat?: 'png' | 'svg';
  } = {}
): Promise<ZipExportResult> {
  const kind = options.kind ?? 'barcode';
  const fileFormat = options.fileFormat ?? 'png';

  const validItems: InventoryItem[] = [];
  let skippedCount = 0;

  for (const item of items) {
    if (selectBarcodeFormat(item.barcode).isEmpty) {
      skippedCount += 1;
    } else {
      validItems.push(item);
    }
  }

  const filenames = buildUniqueZipFilenames(
    validItems.map((item) => item.sku || item.id),
    fileFormat
  );

  const zip = new JSZip();

  for (let i = 0; i < validItems.length; i += 1) {
    const item = validItems[i];
    const filename = filenames[i];

    if (fileFormat === 'svg') {
      const svgContent =
        kind === 'qr'
          ? await renderQrSvg(item.barcode, 240)
          : renderBarcodeSvg(item.barcode, {
              width: 2.5,
              height: 84,
              fontSize: 16,
              margin: 16,
              displayValue: true
            })?.svg ?? null;
      if (svgContent) {
        zip.file(filename, svgContent);
      }
    } else {
      const pngBlob = await renderCodePngBlob(item.barcode, kind);
      if (pngBlob) {
        zip.file(filename, pngBlob);
      }
    }
  }

  const blob = await zip.generateAsync({ type: 'blob' });
  return {
    blob,
    exportedCount: validItems.length,
    skippedCount,
    filenames
  };
}

/**
 * Generates layout-specific @page CSS passed to printElement() for direct iframe printing.
 */
export function buildLabelPrintCss(layout: LabelPrintLayout): string {
  const geo = getLabelLayoutGeometry(layout);

  if (layout === 'thermal_50x25') {
    return `
@page {
  size: 50mm 25mm;
  margin: 0;
}
html, body {
  width: 50mm !important;
  margin: 0 !important;
  padding: 0 !important;
  background: #ffffff !important;
}
.invpredict-print-root {
  width: 50mm !important;
  max-width: 50mm !important;
  margin: 0 !important;
  padding: 0 !important;
}
.label-sheet-grid {
  display: block !important;
  width: 50mm !important;
}
.barcode-label-card {
  width: 50mm !important;
  height: 25mm !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  overflow: hidden !important;
  page-break-after: always;
  break-after: page;
  page-break-inside: avoid;
  break-inside: avoid;
}
.barcode-label-card:last-child {
  page-break-after: auto;
  break-after: auto;
}
.barcode-label-card svg {
  display: block !important;
  width: 50mm !important;
  height: 25mm !important;
}
`.trim();
  }

  if (layout === 'single') {
    return `
@page {
  size: 210mm 297mm;
  margin: 15mm;
}
.label-sheet-grid {
  display: flex !important;
  flex-direction: column !important;
  align-items: center !important;
}
.barcode-label-card {
  width: 90mm !important;
  height: 48mm !important;
  margin: 0 auto !important;
  padding: 0 !important;
  border: none !important;
  page-break-after: always;
  break-after: page;
  page-break-inside: avoid;
  break-inside: avoid;
}
.barcode-label-card:last-child {
  page-break-after: auto;
  break-after: auto;
}
.barcode-label-card svg {
  display: block !important;
  width: 90mm !important;
  height: 48mm !important;
}
`.trim();
  }

  return `
@page {
  size: ${geo.pageWidthMm}mm ${geo.pageHeightMm}mm;
  margin: ${geo.marginTopMm}mm ${geo.marginRightMm}mm ${geo.marginBottomMm}mm ${geo.marginLeftMm}mm;
}
html, body {
  width: ${geo.pageWidthMm}mm !important;
  margin: 0 !important;
  padding: 0 !important;
  background: #ffffff !important;
}
.label-sheet-grid {
  display: grid !important;
  grid-template-columns: repeat(${geo.columns}, ${geo.labelWidthMm}mm) !important;
  column-gap: ${geo.gapXMm}mm !important;
  row-gap: ${geo.gapYMm}mm !important;
  width: 100% !important;
}
.barcode-label-card {
  width: ${geo.labelWidthMm}mm !important;
  height: ${geo.labelHeightMm}mm !important;
  margin: 0 !important;
  padding: 0 !important;
  border: none !important;
  overflow: hidden !important;
  page-break-inside: avoid;
  break-inside: avoid;
}
.barcode-label-card svg {
  display: block !important;
  width: ${geo.labelWidthMm}mm !important;
  height: ${geo.labelHeightMm}mm !important;
}
`.trim();
}
