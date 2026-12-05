import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Barcode,
  Download,
  ExternalLink,
  FileCode2,
  FileDown,
  Info,
  Printer,
  QrCode
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import type { InventoryItem, PurchaseOrder, SalesOrder, Staff } from '../../types';
import { LOCALES, Language, formatLocaleMessage } from '../../locales';
import { AuditLogWriter, guardAction } from '../../rules/permissions';
import { useActionGate } from '../../hooks/useInventoryStore';
import {
  BarcodeCodeKind,
  LabelPrintLayout,
  buildLabelDownloadFilename,
  clampLabelQuantity,
  computeLabelSheetPlan,
  detectPrintEnvironment,
  getLabelLayoutGeometry,
  resolveItemLabelPrice,
  selectBarcodeFormat
} from '../../rules/barcodeGeneration';
import {
  LabelCardModel,
  LabelRenderItem,
  buildLabelCardModel,
  buildLabelPrintCss,
  buildLabelsPdf,
  openLabelPrintablePage,
  renderLabelCardPngBlob,
  renderLabelCardSvg,
  triggerBlobDownload
} from '../../utils/barcodeRendering';
import {
  isPrintBlockedInSession,
  markPrintBlockedInSession,
  printElement
} from '../../utils/printElement';
import { notify } from '../../utils/toastBus';
import { LabelCardSvg } from './BarcodeDisplay';

export interface PrintLabelsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  items: ReadonlyArray<InventoryItem>;
  currentUser: Staff;
  language: Language;
  salesOrders?: ReadonlyArray<SalesOrder>;
  purchaseOrders?: ReadonlyArray<PurchaseOrder>;
  addAuditLog?: AuditLogWriter;
}

interface ExpandedLabelEntry {
  key: string;
  item: InventoryItem;
  renderItem: LabelRenderItem;
  model: LabelCardModel;
}

export function PrintLabelsDialog({
  open,
  onOpenChange,
  items,
  currentUser,
  language,
  salesOrders,
  purchaseOrders,
  addAuditLog
}: PrintLabelsDialogProps) {
  const t = LOCALES[language];
  const exportGate = useActionGate(currentUser, 'exportBarcodeLabels', language);

  const [layout, setLayout] = useState<LabelPrintLayout>('a4_3x8');
  const [codeKind, setCodeKind] = useState<BarcodeCodeKind>('barcode');
  const [defaultQty, setDefaultQty] = useState<number>(1);
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [busyAction, setBusyAction] = useState<'pdf' | 'png' | 'svg' | 'print' | null>(null);
  const [sessionBlocked, setSessionBlocked] = useState<boolean>(() => isPrintBlockedInSession());
  const [dialogError, setDialogError] = useState<string | null>(null);

  const printSheetRef = useRef<HTMLDivElement | null>(null);

  const envInfo = useMemo(
    () => detectPrintEnvironment(undefined, sessionBlocked),
    [sessionBlocked]
  );

  const geometry = useMemo(() => getLabelLayoutGeometry(layout), [layout]);

  const printableItems = useMemo(
    () => items.filter((item) => !selectBarcodeFormat(item.barcode).isEmpty),
    [items]
  );

  const skippedCount = items.length - printableItems.length;

  useEffect(() => {
    if (!open) return;
    setDialogError(null);
    setSessionBlocked(isPrintBlockedInSession());
    setQuantities((prev) => {
      const next: Record<string, number> = {};
      for (const item of printableItems) {
        next[item.id] = prev[item.id] ?? defaultQty;
      }
      return next;
    });
  }, [open, printableItems, defaultQty]);

  const applyDefaultQuantityToAll = (rawValue: number) => {
    const qty = clampLabelQuantity(rawValue);
    setDefaultQty(qty);
    const next: Record<string, number> = {};
    for (const item of printableItems) {
      next[item.id] = qty;
    }
    setQuantities(next);
  };

  const expandedLabels = useMemo<ExpandedLabelEntry[]>(() => {
    const result: ExpandedLabelEntry[] = [];
    for (const item of printableItems) {
      const selection = selectBarcodeFormat(item.barcode);
      if (selection.isEmpty) continue;
      const qty = clampLabelQuantity(quantities[item.id] ?? defaultQty);
      const price = resolveItemLabelPrice(item, salesOrders, purchaseOrders);
      const renderItem: LabelRenderItem = {
        name: item.name,
        sku: item.sku,
        barcode: selection.normalizedValue,
        price
      };
      const model = buildLabelCardModel(renderItem, {
        widthMm: geometry.labelWidthMm,
        heightMm: geometry.labelHeightMm,
        codeKind,
        showCutBorder: geometry.showCutBorder
      });
      if (!model) continue;

      for (let copy = 0; copy < qty; copy += 1) {
        result.push({
          key: `${item.id}-${copy}`,
          item,
          renderItem,
          model
        });
      }
    }
    return result;
  }, [printableItems, quantities, defaultQty, salesOrders, purchaseOrders, geometry, codeKind]);

  const sheetPlan = useMemo(
    () => computeLabelSheetPlan(layout, expandedLabels.length),
    [layout, expandedLabels.length]
  );

  const singleLabelCandidate = expandedLabels[0] ?? null;

  const pdfFilename = useMemo(() => {
    if (printableItems.length === 1) {
      const suffix =
        layout === 'thermal_50x25'
          ? '50x25mm label'
          : codeKind === 'qr'
            ? 'qr label'
            : 'label';
      return buildLabelDownloadFilename(printableItems[0].sku || printableItems[0].id, suffix, 'pdf');
    }
    const suffix = layout === 'thermal_50x25' ? '50x25mm labels' : 'barcode labels';
    return buildLabelDownloadFilename('InvPredict', suffix, 'pdf');
  }, [printableItems, layout, codeKind]);

  const handleDownloadPdf = async () => {
    if (expandedLabels.length === 0) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('pdf');
    try {
      const result = await buildLabelsPdf(
        expandedLabels.map((e) => e.renderItem),
        layout,
        codeKind
      );
      triggerBlobDownload(result.blob, pdfFilename);
      notify({
        variant: 'success',
        messageKey: 'toast.barcode.pdfDownloaded',
        params: { filename: pdfFilename, count: result.labelCount }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : t['toast.barcode.exportFailed'];
      setDialogError(msg);
      notify({ variant: 'error', messageKey: 'toast.barcode.exportFailed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSinglePng = async () => {
    if (!singleLabelCandidate) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('png');
    try {
      const pngLayout: LabelPrintLayout =
        layout === 'thermal_50x25' ? 'thermal_50x25' : 'single';
      const blob = await renderLabelCardPngBlob(singleLabelCandidate.renderItem, pngLayout, codeKind, 300);
      if (!blob) {
        throw new Error(t['toast.barcode.exportFailed']);
      }
      const filename = buildLabelDownloadFilename(
        singleLabelCandidate.item.sku || singleLabelCandidate.item.id,
        codeKind === 'qr' ? 'qr label' : 'label',
        'png'
      );
      triggerBlobDownload(blob, filename);
      notify({
        variant: 'success',
        messageKey: 'toast.barcode.downloaded',
        params: { filename }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : t['toast.barcode.exportFailed'];
      setDialogError(msg);
      notify({ variant: 'error', messageKey: 'toast.barcode.exportFailed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSingleSvg = () => {
    if (!singleLabelCandidate) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('svg');
    try {
      const svgLayout: LabelPrintLayout =
        layout === 'thermal_50x25' ? 'thermal_50x25' : 'single';
      const svg = renderLabelCardSvg(singleLabelCandidate.renderItem, svgLayout, codeKind);
      if (!svg) {
        throw new Error(t['toast.barcode.exportFailed']);
      }
      const filename = buildLabelDownloadFilename(
        singleLabelCandidate.item.sku || singleLabelCandidate.item.id,
        codeKind === 'qr' ? 'qr label' : 'label',
        'svg'
      );
      triggerBlobDownload(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), filename);
      notify({
        variant: 'success',
        messageKey: 'toast.barcode.downloaded',
        params: { filename }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : t['toast.barcode.exportFailed'];
      setDialogError(msg);
      notify({ variant: 'error', messageKey: 'toast.barcode.exportFailed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPrintablePage = () => {
    if (expandedLabels.length === 0) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    const result = openLabelPrintablePage(
      expandedLabels.map((e) => e.renderItem),
      layout,
      codeKind,
      `InvPredict Barcode Labels (${expandedLabels.length})`
    );
    if (result.popupBlocked) {
      setDialogError(t['barcode.popupBlockedHelp']);
      notify({ variant: 'warning', messageKey: 'toast.barcode.popupBlocked' });
    } else if (!result.ok && result.error) {
      setDialogError(result.error);
      notify({ variant: 'error', messageKey: 'toast.barcode.printFailed' });
    }
  };

  const handlePrintDirect = async () => {
    if (expandedLabels.length === 0) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('print');
    try {
      const result = await printElement(printSheetRef.current, {
        title: `InvPredict Barcode Labels (${expandedLabels.length})`,
        extraCss: buildLabelPrintCss(layout)
      });
      if (result.blocked) {
        markPrintBlockedInSession();
        setSessionBlocked(true);
        setDialogError(t['barcode.printFallbackNote']);
        notify({ variant: 'info', messageKey: 'toast.barcode.printBlockedFallback' });
      } else if (!result.ok) {
        setDialogError(result.reason || t['toast.barcode.printFailed']);
        notify({ variant: 'error', messageKey: 'toast.barcode.printFailed' });
      }
    } catch (err) {
      markPrintBlockedInSession();
      setSessionBlocked(true);
      const message = err instanceof Error ? err.message : t['toast.barcode.printFailed'];
      setDialogError(message);
      notify({ variant: 'error', messageKey: 'toast.barcode.printFailed' });
    } finally {
      setBusyAction(null);
    }
  };

  const previewGridClass =
    layout === 'a4_4x10'
      ? 'grid grid-cols-2 sm:grid-cols-4 gap-2'
      : layout === 'a4_3x8'
        ? 'grid grid-cols-1 sm:grid-cols-3 gap-2.5'
        : layout === 'thermal_50x25'
          ? 'flex flex-wrap justify-center gap-3'
          : 'flex flex-col items-center gap-3';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[820px] max-h-[92vh] flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Printer className="w-5 h-5 text-indigo-600" />
            {t['barcode.printSheetTitle']}
          </DialogTitle>
          <DialogDescription>{t['barcode.printSheetSubtitle']}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4 overflow-y-auto pr-1 py-1">
          {/* Embedded / sandboxed context helpful guidance (never a dead-end blocker) */}
          {envInfo.preferPdfPrimary && (
            <div className="flex items-start gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3.5 py-2.5 text-xs text-indigo-950">
              <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
              <span>{t['barcode.embeddedPdfGuidance']}</span>
            </div>
          )}

          {/* Controls Row */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5">
            <div className="space-y-1.5">
              <Label htmlFor="label-sheet-layout" className="text-xs font-bold text-slate-700">
                {t['barcode.layoutField']}
              </Label>
              <select
                id="label-sheet-layout"
                value={layout}
                onChange={(e) => setLayout(e.target.value as LabelPrintLayout)}
                className="w-full h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-semibold text-slate-800"
              >
                <option value="a4_3x8">{t['barcode.layoutA4_3x8']}</option>
                <option value="a4_4x10">{t['barcode.layoutA4_4x10']}</option>
                <option value="single">{t['barcode.layoutSingle']}</option>
                <option value="thermal_50x25">{t['barcode.layoutThermal']}</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <Label className="text-xs font-bold text-slate-700">{t['barcode.codeTypeField']}</Label>
              <div className="inline-flex w-full rounded-lg bg-white p-0.5 border border-slate-200 h-9">
                <button
                  type="button"
                  onClick={() => setCodeKind('barcode')}
                  className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md text-xs font-bold cursor-pointer ${
                    codeKind === 'barcode'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Barcode className="w-3.5 h-3.5" />
                  {t['barcode.modeBarcode']}
                </button>
                <button
                  type="button"
                  onClick={() => setCodeKind('qr')}
                  className={`flex-1 inline-flex items-center justify-center gap-1 rounded-md text-xs font-bold cursor-pointer ${
                    codeKind === 'qr'
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <QrCode className="w-3.5 h-3.5" />
                  {t['barcode.modeQr']}
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="label-qty-all" className="text-xs font-bold text-slate-700">
                {t['barcode.qtyPerItemField']}
              </Label>
              <Input
                id="label-qty-all"
                type="number"
                min={1}
                max={200}
                value={defaultQty}
                onChange={(e) => applyDefaultQuantityToAll(Number(e.target.value))}
                className="h-9 bg-white text-xs font-bold"
              />
            </div>
          </div>

          {skippedCount > 0 && (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
              {formatLocaleMessage(language, 'barcode.skippedNoBarcodeNotice', { count: skippedCount })}
            </div>
          )}

          {/* Per-item Quantity Controls */}
          {printableItems.length > 0 && (
            <div className="rounded-xl border border-slate-200 bg-white divide-y divide-slate-100 max-h-36 overflow-y-auto">
              {printableItems.map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-slate-800 truncate">{item.name}</p>
                    <p className="text-[11px] font-mono text-slate-500">
                      {item.sku} · {item.barcode}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <Label htmlFor={`qty-${item.id}`} className="text-[11px] text-slate-500">
                      {t['barcode.copiesShort']}
                    </Label>
                    <Input
                      id={`qty-${item.id}`}
                      type="number"
                      min={1}
                      max={200}
                      value={quantities[item.id] ?? defaultQty}
                      onChange={(e) => {
                        const qty = clampLabelQuantity(Number(e.target.value));
                        setQuantities((prev) => ({ ...prev, [item.id]: qty }));
                      }}
                      className="w-16 h-7 text-xs font-bold text-center"
                    />
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Unified WYSIWYG Preview Area (exact same geometry as PDF, PNG, SVG, Print Page) */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-slate-700">{t['barcode.previewHeading']}</span>
              <div className="flex items-center gap-2">
                <Badge variant="outline" className="text-[11px] font-semibold bg-slate-50">
                  {geometry.pageWidthMm}×{geometry.pageHeightMm} mm
                </Badge>
                <Badge variant="outline" className="text-[11px] font-semibold bg-slate-50">
                  {formatLocaleMessage(language, 'barcode.totalLabelsAndPages', {
                    count: expandedLabels.length,
                    pages: Math.max(1, sheetPlan.pageCount)
                  })}
                </Badge>
              </div>
            </div>

            {expandedLabels.length === 0 ? (
              <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-400">
                {t['barcode.noPrintableSelected']}
              </div>
            ) : (
              <div className="rounded-xl border border-slate-200 bg-slate-100/80 p-3 max-h-[300px] overflow-y-auto">
                <div ref={printSheetRef} className={`label-sheet-grid ${previewGridClass}`}>
                  {expandedLabels.map((entry) => (
                    <div
                      key={entry.key}
                      className={`barcode-label-card bg-white rounded-md shadow-2xs overflow-hidden ${
                        layout === 'thermal_50x25'
                          ? 'w-[220px] border border-slate-200'
                          : layout === 'single'
                            ? 'w-[340px] max-w-full border border-slate-200'
                            : 'w-full'
                      }`}
                    >
                      <LabelCardSvg model={entry.model} className="w-full h-auto" />
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {dialogError && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950"
            >
              <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <span>{dialogError}</span>
            </div>
          )}
        </div>

        <DialogFooter className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
          {/* Left side: single-label PNG/SVG + Close */}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              className="rounded-xl text-xs font-bold"
            >
              {t.closeDialog}
            </Button>
            {exportGate.allowed && singleLabelCandidate && (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busyAction !== null}
                  onClick={() => void handleDownloadSinglePng()}
                  className="rounded-xl text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  {t['barcode.downloadPng']}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busyAction !== null}
                  onClick={handleDownloadSingleSvg}
                  className="rounded-xl text-xs font-bold"
                >
                  <FileCode2 className="w-3.5 h-3.5 mr-1.5" />
                  {t['barcode.downloadSvg']}
                </Button>
              </>
            )}
          </div>

          {/* Right side: adaptive primary button (Download PDF when embedded/blocked, Print when available) */}
          {exportGate.allowed ? (
            <div className="flex flex-wrap items-center gap-2">
              {envInfo.preferPdfPrimary ? (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={expandedLabels.length === 0 || busyAction !== null}
                    onClick={handleOpenPrintablePage}
                    className="rounded-xl text-xs font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                    {t.openPrintablePage}
                  </Button>
                  <Button
                    type="button"
                    disabled={expandedLabels.length === 0 || busyAction !== null}
                    onClick={() => void handleDownloadPdf()}
                    className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                  >
                    <FileDown className="w-3.5 h-3.5 mr-1.5" />
                    {busyAction === 'pdf' ? t['barcode.buildingPdf'] : t['barcode.downloadPdf']}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={expandedLabels.length === 0 || busyAction !== null}
                    onClick={handleOpenPrintablePage}
                    className="rounded-xl text-xs font-bold"
                  >
                    <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                    {t.openPrintablePage}
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    disabled={expandedLabels.length === 0 || busyAction !== null}
                    onClick={() => void handleDownloadPdf()}
                    className="rounded-xl text-xs font-bold border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                  >
                    <FileDown className="w-3.5 h-3.5 mr-1.5" />
                    {busyAction === 'pdf' ? t['barcode.buildingPdf'] : t['barcode.downloadPdf']}
                  </Button>
                  <Button
                    type="button"
                    disabled={expandedLabels.length === 0 || busyAction !== null}
                    onClick={() => void handlePrintDirect()}
                    className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                  >
                    <Printer className="w-3.5 h-3.5 mr-1.5" />
                    {formatLocaleMessage(language, 'barcode.printLabelsCount', {
                      count: expandedLabels.length
                    })}
                  </Button>
                </>
              )}
            </div>
          ) : (
            <div className="relative group inline-block" title={exportGate.reason}>
              <Button
                type="button"
                disabled
                className="rounded-xl bg-indigo-600 text-white text-xs font-bold opacity-60 cursor-not-allowed"
              >
                <FileDown className="w-3.5 h-3.5 mr-1.5" />
                {t['barcode.downloadPdf']}
              </Button>
              <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                {exportGate.reason}
              </div>
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
