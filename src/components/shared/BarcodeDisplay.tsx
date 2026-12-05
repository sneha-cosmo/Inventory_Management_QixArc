import React, { useMemo } from 'react';
import QRCode from 'qrcode';
import {
  BarcodeCodeKind,
  QR_ERROR_CORRECTION_LEVEL,
  QR_QUIET_ZONE_MODULES,
  encodeEan13Pattern,
  selectBarcodeFormat
} from '../../rules/barcodeGeneration';
import {
  BARCODE_FONT_STACK,
  LabelCardModel,
  encodeCode128Bits
} from '../../utils/barcodeRendering';

export interface BarcodeDisplayProps {
  value: string;
  mode?: BarcodeCodeKind;
  variant?: 'compact' | 'large' | 'label';
  onClick?: () => void;
  className?: string;
}

interface QrMatrixSvgData {
  viewBoxSize: number;
  pathD: string;
}

function buildQrSvgData(value: string, quietZone = QR_QUIET_ZONE_MODULES): QrMatrixSvgData | null {
  try {
    const qr = QRCode.create(value, { errorCorrectionLevel: QR_ERROR_CORRECTION_LEVEL });
    const size = qr.modules.size;
    const viewBoxSize = size + quietZone * 2;
    const parts: string[] = [];

    for (let y = 0; y < size; y += 1) {
      let x = 0;
      while (x < size) {
        if (qr.modules.get(y, x)) {
          const startX = x;
          while (x < size && qr.modules.get(y, x)) {
            x += 1;
          }
          const runLen = x - startX;
          parts.push(`M${startX + quietZone} ${y + quietZone}h${runLen}v1h-${runLen}z`);
        } else {
          x += 1;
        }
      }
    }

    return {
      viewBoxSize,
      pathD: parts.join('')
    };
  } catch {
    return null;
  }
}

/**
 * Pure React SVG renderer for a unified LabelCardModel.
 * Shares 100% of its geometry with Download SVG, Download PNG, Download PDF, and Open printable page.
 */
export function LabelCardSvg({
  model,
  className = ''
}: {
  model: LabelCardModel;
  className?: string;
}) {
  const { widthMm, heightMm, showCutBorder, titleText, barcodeRects, barcodeTexts, skuText, priceText } = model;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox={`0 0 ${widthMm} ${heightMm}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label={`${titleText.text} (${skuText.text}) barcode ${model.value}`}
      className={`block bg-white select-none ${className}`}
    >
      <rect x={0} y={0} width={widthMm} height={heightMm} fill="#ffffff" />
      {showCutBorder && (
        <rect
          x={0.15}
          y={0.15}
          width={widthMm - 0.3}
          height={heightMm - 0.3}
          rx={0.8}
          fill="none"
          stroke="#cbd5e1"
          strokeWidth={0.25}
        />
      )}
      <text
        x={titleText.xMm}
        y={titleText.yMm}
        textAnchor="middle"
        fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
        fontWeight={700}
        fontSize={titleText.fontSizeMm}
        fill="#0f172a"
      >
        {titleText.text}
      </text>
      {barcodeRects.map((r, i) => (
        <rect
          key={i}
          x={r.xMm}
          y={r.yMm}
          width={r.widthMm}
          height={r.heightMm}
          fill="#000000"
        />
      ))}
      {barcodeTexts.map((t, i) => (
        <text
          key={i}
          x={t.xMm}
          y={t.yMm}
          textAnchor={t.anchor}
          fontFamily={BARCODE_FONT_STACK}
          fontSize={t.fontSizeMm}
          fill="#000000"
        >
          {t.text}
        </text>
      ))}
      <text
        x={skuText.xMm}
        y={skuText.yMm}
        textAnchor="start"
        fontFamily={BARCODE_FONT_STACK}
        fontSize={skuText.fontSizeMm}
        fill="#334155"
      >
        {skuText.text}
      </text>
      {priceText && (
        <text
          x={priceText.xMm}
          y={priceText.yMm}
          textAnchor="end"
          fontFamily="ui-sans-serif, system-ui, -apple-system, sans-serif"
          fontWeight={700}
          fontSize={priceText.fontSizeMm}
          fill="#0f172a"
        >
          {priceText.text}
        </text>
      )}
    </svg>
  );
}

export function BarcodeDisplay({
  value,
  mode = 'barcode',
  variant = 'compact',
  onClick,
  className = ''
}: BarcodeDisplayProps) {
  const selection = useMemo(() => selectBarcodeFormat(value), [value]);

  const dims = useMemo(() => {
    if (variant === 'large') {
      return { modW: 2.3, barH: 76, fontSize: 14.5, marginY: 10, qrSize: 196 };
    }
    if (variant === 'label') {
      return { modW: 1.5, barH: 36, fontSize: 10, marginY: 4, qrSize: 68 };
    }
    return { modW: 1.25, barH: 26, fontSize: 8.5, marginY: 3, qrSize: 56 };
  }, [variant]);

  const qrData = useMemo(() => {
    if (selection.isEmpty || mode !== 'qr') return null;
    return buildQrSvgData(selection.normalizedValue, QR_QUIET_ZONE_MODULES);
  }, [selection, mode]);

  const barcodeVector = useMemo(() => {
    if (selection.isEmpty || mode !== 'barcode') return null;

    if (selection.format === 'EAN13') {
      const pattern = encodeEan13Pattern(selection.normalizedValue);
      if (!pattern) return null;

      const { modW, barH, fontSize, marginY } = dims;
      const totalWidth = Math.ceil(pattern.totalModules * modW);
      const guardExtra = Math.ceil(fontSize * 0.55);
      const totalHeight = Math.ceil(marginY * 2 + barH + fontSize + 5);

      const isGuard = (i: number): boolean => {
        const { left, center, right } = pattern.guardModuleRanges;
        return (
          (i >= left[0] && i < left[1]) ||
          (i >= center[0] && i < center[1]) ||
          (i >= right[0] && i < right[1])
        );
      };

      const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
      let idx = 0;
      while (idx < pattern.totalModules) {
        if (pattern.fullModules[idx] === '1') {
          const g = isGuard(idx);
          const start = idx;
          while (idx < pattern.totalModules && pattern.fullModules[idx] === '1' && isGuard(idx) === g) {
            idx += 1;
          }
          rects.push({
            x: start * modW,
            y: marginY,
            w: (idx - start) * modW,
            h: g ? barH + guardExtra : barH
          });
        } else {
          idx += 1;
        }
      }

      const baselineY = marginY + barH + fontSize * 0.95;
      const leftGuardStart = pattern.guardModuleRanges.left[0];
      const leftDataStart = pattern.guardModuleRanges.left[1];
      const rightDataStart = pattern.guardModuleRanges.center[1];

      const digits: Array<{ text: string; x: number; y: number }> = [
        { text: pattern.firstDigit, x: (leftGuardStart - 4.5) * modW, y: baselineY }
      ];
      for (let i = 0; i < 6; i += 1) {
        digits.push({
          text: pattern.leftDigits[i],
          x: (leftDataStart + (i + 0.5) * 7) * modW,
          y: baselineY
        });
      }
      for (let i = 0; i < 6; i += 1) {
        digits.push({
          text: pattern.rightDigits[i],
          x: (rightDataStart + (i + 0.5) * 7) * modW,
          y: baselineY
        });
      }

      return { totalWidth, totalHeight, rects, digits, fontSize };
    }

    // Code 128
    try {
      const quietModules = 10;
      const bits = encodeCode128Bits(selection.normalizedValue);
      const { modW, barH, fontSize, marginY } = dims;
      const totalWidth = Math.ceil((bits.length + quietModules * 2) * modW);
      const totalHeight = Math.ceil(marginY * 2 + barH + fontSize + 5);

      const rects: Array<{ x: number; y: number; w: number; h: number }> = [];
      let runStart = -1;
      for (let i = 0; i <= bits.length; i += 1) {
        const bit = i < bits.length ? bits[i] : '0';
        if (bit === '1' && runStart === -1) {
          runStart = i;
        } else if (bit !== '1' && runStart !== -1) {
          rects.push({
            x: (quietModules + runStart) * modW,
            y: marginY,
            w: (i - runStart) * modW,
            h: barH
          });
          runStart = -1;
        }
      }

      return {
        totalWidth,
        totalHeight,
        rects,
        digits: [
          {
            text: selection.normalizedValue,
            x: totalWidth / 2,
            y: marginY + barH + fontSize * 0.95
          }
        ],
        fontSize
      };
    } catch {
      return null;
    }
  }, [selection, mode, dims]);

  if (selection.isEmpty) {
    return <span className="text-[10px] text-gray-400 italic">No Barcode</span>;
  }

  const interactiveClass = onClick
    ? 'cursor-pointer hover:ring-2 hover:ring-indigo-300 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500'
    : '';

  if (mode === 'qr') {
    if (!qrData) {
      return (
        <span className="font-mono text-xs text-slate-600" title={`QR: ${selection.normalizedValue}`}>
          {selection.normalizedValue}
        </span>
      );
    }

    const content = (
      <div
        className={`inline-flex flex-col items-center gap-1 rounded-md bg-white p-1.5 ${interactiveClass} ${className}`}
        title={`QR (${selection.normalizedValue})`}
      >
        <svg
          xmlns="http://www.w3.org/2000/svg"
          width={dims.qrSize}
          height={dims.qrSize}
          viewBox={`0 0 ${qrData.viewBoxSize} ${qrData.viewBoxSize}`}
          shapeRendering="crispEdges"
          role="img"
          aria-label={`QR code ${selection.normalizedValue}`}
          className="block max-w-full h-auto"
        >
          <rect x={0} y={0} width={qrData.viewBoxSize} height={qrData.viewBoxSize} fill="#ffffff" />
          <path d={qrData.pathD} fill="#000000" />
        </svg>
        <span className="font-mono text-[10px] text-slate-700 tracking-tight">
          {selection.normalizedValue}
        </span>
      </div>
    );

    if (onClick) {
      return (
        <button type="button" onClick={onClick} className="inline-flex text-left">
          {content}
        </button>
      );
    }
    return content;
  }

  if (!barcodeVector) {
    return (
      <span className="font-mono text-xs text-slate-600" title={`Barcode: ${selection.normalizedValue}`}>
        {selection.normalizedValue}
      </span>
    );
  }

  const svgNode = (
    <div
      className={`inline-flex flex-col items-start rounded-md bg-white ${
        variant === 'compact' ? 'max-w-[175px] overflow-hidden' : ''
      } ${interactiveClass} ${className}`}
      title={`${selection.format === 'EAN13' ? 'EAN-13' : 'Code 128'}: ${selection.normalizedValue}`}
    >
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={barcodeVector.totalWidth}
        height={barcodeVector.totalHeight}
        viewBox={`0 0 ${barcodeVector.totalWidth} ${barcodeVector.totalHeight}`}
        shapeRendering="crispEdges"
        role="img"
        aria-label={`${selection.format === 'EAN13' ? 'EAN-13' : 'Code 128'} barcode ${selection.normalizedValue}`}
        className={variant === 'compact' ? 'max-w-full h-auto block' : 'max-w-full h-auto block mx-auto'}
      >
        <rect x={0} y={0} width={barcodeVector.totalWidth} height={barcodeVector.totalHeight} fill="#ffffff" />
        {barcodeVector.rects.map((r, i) => (
          <rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill="#000000" />
        ))}
        {barcodeVector.digits.map((d, i) => (
          <text
            key={i}
            x={d.x}
            y={d.y}
            textAnchor="middle"
            fontFamily={BARCODE_FONT_STACK}
            fontSize={barcodeVector.fontSize}
            fill="#000000"
          >
            {d.text}
          </text>
        ))}
      </svg>
    </div>
  );

  if (onClick) {
    return (
      <button type="button" onClick={onClick} className="inline-flex text-left">
        {svgNode}
      </button>
    );
  }

  return svgNode;
}
