import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Barcode,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileDown,
  Info,
  Printer,
  QrCode
} from 'lucide-react';
import { Button } from '@/components/ui/button';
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
import { LOCALES, Language } from '../../locales';
import { AuditLogWriter, guardAction } from '../../rules/permissions';
import { useActionGate } from '../../hooks/useInventoryStore';
import {
  BarcodeCodeKind,
  buildLabelDownloadFilename,
  detectPrintEnvironment,
  getLabelLayoutGeometry,
  resolveItemLabelPrice,
  selectBarcodeFormat
} from '../../rules/barcodeGeneration';
import {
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

export interface BarcodeModalProps {
  item: InventoryItem | null;
  onClose: () => void;
  currentUser: Staff;
  language: Language;
  salesOrders?: ReadonlyArray<SalesOrder>;
  purchaseOrders?: ReadonlyArray<PurchaseOrder>;
  addAuditLog?: AuditLogWriter;
}

export function BarcodeModal({
  item,
  onClose,
  currentUser,
  language,
  salesOrders,
  purchaseOrders,
  addAuditLog
}: BarcodeModalProps) {
  const t = LOCALES[language];
  const [codeKind, setCodeKind] = useState<BarcodeCodeKind>('barcode');
  const [singlePrintLayout, setSinglePrintLayout] = useState<'single' | 'thermal_50x25'>('single');
  const [copied, setCopied] = useState(false);
  const [busyAction, setBusyAction] = useState<'pdf' | 'png' | 'svg' | 'print' | null>(null);
  const [sessionBlocked, setSessionBlocked] = useState<boolean>(() => isPrintBlockedInSession());
  const [dialogError, setDialogError] = useState<string | null>(null);
  const printableLabelRef = useRef<HTMLDivElement | null>(null);

  const exportGate = useActionGate(currentUser, 'exportBarcodeLabels', language);
  const envInfo = useMemo(
    () => detectPrintEnvironment(undefined, sessionBlocked),
    [sessionBlocked]
  );

  useEffect(() => {
    if (item) {
      setDialogError(null);
      setSessionBlocked(isPrintBlockedInSession());
    }
  }, [item]);

  const selection = useMemo(
    () => selectBarcodeFormat(item?.barcode),
    [item?.barcode]
  );

  const resolvedPrice = useMemo(
    () => (item ? resolveItemLabelPrice(item, salesOrders, purchaseOrders) : null),
    [item, salesOrders, purchaseOrders]
  );

  const formattedPrice =
    resolvedPrice !== null ? `₹${resolvedPrice.toLocaleString('en-IN')}` : t['barcode.priceNotSet'];

  const renderItem = useMemo<LabelRenderItem | null>(() => {
    if (!item || selection.isEmpty) return null;
    return {
      name: item.name,
      sku: item.sku,
      barcode: selection.normalizedValue,
      price: resolvedPrice
    };
  }, [item, selection, resolvedPrice]);

  const geometry = useMemo(
    () => getLabelLayoutGeometry(singlePrintLayout),
    [singlePrintLayout]
  );

  const labelModel = useMemo(() => {
    if (!renderItem) return null;
    return buildLabelCardModel(renderItem, {
      widthMm: geometry.labelWidthMm,
      heightMm: geometry.labelHeightMm,
      codeKind,
      showCutBorder: geometry.showCutBorder
    });
  }, [renderItem, geometry, codeKind]);

  const handleCopyNumber = async () => {
    if (selection.isEmpty) return;
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(selection.normalizedValue);
      } else if (typeof document !== 'undefined') {
        const textarea = document.createElement('textarea');
        textarea.value = selection.normalizedValue;
        textarea.style.position = 'fixed';
        textarea.style.opacity = '0';
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand('copy');
        document.body.removeChild(textarea);
      }
      setCopied(true);
      notify({
        variant: 'success',
        messageKey: 'toast.barcode.copied',
        params: { value: selection.normalizedValue }
      });
      globalThis.setTimeout(() => setCopied(false), 1800);
    } catch {
      notify({ variant: 'error', messageKey: 'toast.barcode.copyFailed' });
    }
  };

  const handleDownloadPdf = async () => {
    if (!item || !renderItem) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('pdf');
    try {
      const result = await buildLabelsPdf([renderItem], singlePrintLayout, codeKind);
      const suffix =
        singlePrintLayout === 'thermal_50x25'
          ? '50x25mm label'
          : codeKind === 'qr'
            ? 'qr label'
            : 'label';
      const filename = buildLabelDownloadFilename(item.sku || item.id, suffix, 'pdf');
      triggerBlobDownload(result.blob, filename);
      notify({
        variant: 'success',
        messageKey: 'toast.barcode.pdfDownloaded',
        params: { filename, count: 1 }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : t['toast.barcode.exportFailed'];
      setDialogError(msg);
      notify({ variant: 'error', messageKey: 'toast.barcode.exportFailed' });
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadSvg = () => {
    if (!item || !renderItem) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('svg');
    try {
      const svgContent = renderLabelCardSvg(renderItem, singlePrintLayout, codeKind);
      if (!svgContent) {
        throw new Error(t['toast.barcode.exportFailed']);
      }
      const filename = buildLabelDownloadFilename(
        item.sku || item.id,
        codeKind === 'qr' ? 'qr label' : 'label',
        'svg'
      );
      triggerBlobDownload(new Blob([svgContent], { type: 'image/svg+xml;charset=utf-8' }), filename);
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

  const handleDownloadPng = async () => {
    if (!item || !renderItem) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('png');
    try {
      const blob = await renderLabelCardPngBlob(renderItem, singlePrintLayout, codeKind, 300);
      if (!blob) {
        throw new Error(t['toast.barcode.exportFailed']);
      }
      const filename = buildLabelDownloadFilename(
        item.sku || item.id,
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

  const handleOpenPrintablePage = () => {
    if (!item || !renderItem) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    const result = openLabelPrintablePage(
      [renderItem],
      singlePrintLayout,
      codeKind,
      `${item.sku} - ${item.name}`
    );
    if (result.popupBlocked) {
      setDialogError(t['barcode.popupBlockedHelp']);
      notify({ variant: 'warning', messageKey: 'toast.barcode.popupBlocked' });
    } else if (!result.ok && result.error) {
      setDialogError(result.error);
      notify({ variant: 'error', messageKey: 'toast.barcode.printFailed' });
    }
  };

  const handlePrintLabel = async () => {
    if (!item || !renderItem) return;
    if (!guardAction({ user: currentUser, action: 'exportBarcodeLabels', addAuditLog, language })) {
      return;
    }

    setDialogError(null);
    setBusyAction('print');
    try {
      const result = await printElement(printableLabelRef.current, {
        title: `${item.sku} - ${item.name}`,
        extraCss: buildLabelPrintCss(singlePrintLayout)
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

  const formatLabel =
    codeKind === 'qr'
      ? t['barcode.modeQr']
      : selection.format === 'EAN13'
        ? 'EAN-13'
        : 'Code 128';

  return (
    <Dialog open={item !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="sm:max-w-[580px]">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Barcode className="w-5 h-5 text-indigo-600" />
            {t['barcode.modalTitle']}
          </DialogTitle>
          <DialogDescription>{t['barcode.modalSubtitle']}</DialogDescription>
        </DialogHeader>

        {item && (
          <div className="space-y-4 py-2">
            {envInfo.preferPdfPrimary && !selection.isEmpty && (
              <div className="flex items-start gap-2 rounded-xl border border-indigo-200 bg-indigo-50/70 px-3 py-2 text-xs text-indigo-950">
                <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <span>{t['barcode.embeddedPdfGuidance']}</span>
              </div>
            )}

            {/* Item Metadata Header */}
            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-wrap items-start justify-between gap-2">
              <div className="space-y-0.5 min-w-0">
                <p className="text-sm font-bold text-slate-900 truncate">{item.name}</p>
                <p className="text-xs font-mono text-slate-500">
                  SKU: <span className="font-semibold text-slate-700">{item.sku}</span>
                </p>
              </div>
              <div className="text-right space-y-1 shrink-0">
                <p className="text-sm font-extrabold text-indigo-700">{formattedPrice}</p>
                {!selection.isEmpty && (
                  <Badge variant="outline" className="bg-white text-[10px] font-semibold">
                    {formatLabel}
                  </Badge>
                )}
              </div>
            </div>

            {/* Barcode / QR Mode Switcher + Size */}
            {!selection.isEmpty && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="inline-flex rounded-xl bg-slate-100 p-1 border border-slate-200/70">
                  <button
                    type="button"
                    onClick={() => setCodeKind('barcode')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                      codeKind === 'barcode'
                        ? 'bg-white text-indigo-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <Barcode className="w-3.5 h-3.5" />
                    {t['barcode.modeBarcode']}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCodeKind('qr')}
                    className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition-colors cursor-pointer ${
                      codeKind === 'qr'
                        ? 'bg-white text-indigo-700 shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    <QrCode className="w-3.5 h-3.5" />
                    {t['barcode.modeQr']}
                  </button>
                </div>

                <div className="inline-flex items-center gap-1.5 text-xs text-slate-600">
                  <label htmlFor="single-label-layout" className="font-medium">
                    {t['barcode.printSizeLabel']}
                  </label>
                  <select
                    id="single-label-layout"
                    value={singlePrintLayout}
                    onChange={(e) => setSinglePrintLayout(e.target.value as 'single' | 'thermal_50x25')}
                    className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs font-semibold text-slate-700"
                  >
                    <option value="single">{t['barcode.layoutSingle']}</option>
                    <option value="thermal_50x25">{t['barcode.layoutThermal']}</option>
                  </select>
                </div>
              </div>
            )}

            {/* Unified WYSIWYG Label Preview */}
            <div className="rounded-2xl border border-slate-200 bg-slate-100/70 p-4 flex flex-col items-center justify-center min-h-[190px]">
              {!labelModel ? (
                <p className="text-sm text-slate-400 italic">{t['barcode.noBarcodeAvailable']}</p>
              ) : (
                <div ref={printableLabelRef} className="label-sheet-grid w-full flex justify-center">
                  <div
                    className={`barcode-label-card bg-white rounded-md shadow-xs overflow-hidden ${
                      singlePrintLayout === 'thermal_50x25' ? 'w-[280px]' : 'w-[380px] max-w-full'
                    }`}
                  >
                    <LabelCardSvg model={labelModel} className="w-full h-auto" />
                  </div>
                </div>
              )}
            </div>

            {dialogError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950"
              >
                <AlertCircle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>{dialogError}</span>
              </div>
            )}
          </div>
        )}

        <DialogFooter className="flex flex-wrap sm:justify-between gap-2">
          <Button
            type="button"
            variant="outline"
            disabled={selection.isEmpty}
            onClick={() => void handleCopyNumber()}
            className="rounded-xl text-xs font-bold"
          >
            {copied ? <Check className="w-3.5 h-3.5 mr-1.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 mr-1.5" />}
            {copied ? t['barcode.copied'] : t['barcode.copyNumber']}
          </Button>

          <div className="flex flex-wrap items-center gap-2">
            {exportGate.allowed ? (
              <>
                <Button
                  type="button"
                  variant="outline"
                  disabled={selection.isEmpty || busyAction !== null}
                  onClick={handleDownloadSvg}
                  className="rounded-xl text-xs font-bold"
                >
                  <FileCode2 className="w-3.5 h-3.5 mr-1.5" />
                  {t['barcode.downloadSvg']}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  disabled={selection.isEmpty || busyAction !== null}
                  onClick={() => void handleDownloadPng()}
                  className="rounded-xl text-xs font-bold"
                >
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  {t['barcode.downloadPng']}
                </Button>
                {envInfo.preferPdfPrimary ? (
                  <>
                    <Button
                      type="button"
                      variant="outline"
                      disabled={selection.isEmpty || busyAction !== null}
                      onClick={handleOpenPrintablePage}
                      className="rounded-xl text-xs font-bold"
                    >
                      <ExternalLink className="w-3.5 h-3.5 mr-1.5" />
                      {t.openPrintablePage}
                    </Button>
                    <Button
                      type="button"
                      disabled={selection.isEmpty || busyAction !== null}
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
                      disabled={selection.isEmpty || busyAction !== null}
                      onClick={() => void handleDownloadPdf()}
                      className="rounded-xl text-xs font-bold border-indigo-200 text-indigo-700 hover:bg-indigo-50"
                    >
                      <FileDown className="w-3.5 h-3.5 mr-1.5" />
                      {t['barcode.downloadPdf']}
                    </Button>
                    <Button
                      type="button"
                      disabled={selection.isEmpty || busyAction !== null}
                      onClick={() => void handlePrintLabel()}
                      className="rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                    >
                      <Printer className="w-3.5 h-3.5 mr-1.5" />
                      {t['barcode.printLabel']}
                    </Button>
                  </>
                )}
              </>
            ) : (
              <div className="relative group inline-flex items-center gap-2" title={exportGate.reason}>
                <Button type="button" variant="outline" disabled className="rounded-xl text-xs font-bold opacity-60 cursor-not-allowed">
                  <FileCode2 className="w-3.5 h-3.5 mr-1.5" />
                  {t['barcode.downloadSvg']}
                </Button>
                <Button type="button" variant="outline" disabled className="rounded-xl text-xs font-bold opacity-60 cursor-not-allowed">
                  <Download className="w-3.5 h-3.5 mr-1.5" />
                  {t['barcode.downloadPng']}
                </Button>
                <Button type="button" disabled className="rounded-xl bg-indigo-600 text-white text-xs font-bold opacity-60 cursor-not-allowed">
                  <FileDown className="w-3.5 h-3.5 mr-1.5" />
                  {t['barcode.downloadPdf']}
                </Button>
                <div className="absolute right-0 bottom-full mb-1.5 hidden group-hover:block z-50 w-64 p-2 bg-slate-900 text-white text-[11px] rounded-lg shadow-lg text-center pointer-events-none">
                  {exportGate.reason}
                </div>
              </div>
            )}
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
