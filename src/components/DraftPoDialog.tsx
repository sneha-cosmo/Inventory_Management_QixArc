import React, { useEffect, useMemo, useRef, useState } from 'react';
import { FilePlus2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import type { InventoryItem, PurchaseOrder, Supplier } from '../types';
import { LOCALES, Language } from '../locales';
import {
  DEFAULT_COVER_DAYS,
  DraftPoBlockReason,
  draftPoBlockReason,
  isValidDraftPoInput,
  onOrderQuantity,
  reorderLevel,
  suggestOrderQuantity,
  suggestSupplier
} from '../rules/reorderPo';

export function getDraftPoBlockTooltip(reason: DraftPoBlockReason, language: Language = 'en'): string {
  const t = LOCALES[language] || LOCALES.en;
  switch (reason) {
    case 'draft_exists':
      return t.draftPoBlockedDraftExists;
    case 'covered_by_open_po':
      return t.draftPoBlockedCoveredByOpenPo;
    case 'not_below_reorder':
      return t.draftPoBlockedNotBelowReorder;
  }
}

export interface DraftPoDialogProps {
  item: InventoryItem | null;
  suppliers: Supplier[];
  purchaseOrders: PurchaseOrder[];
  language?: Language;
  onClose: () => void;
  onCreateDraftPo: (
    itemId: string,
    supplierId: string,
    quantity: number,
    rate: number
  ) => string | null;
}

export function DraftPoDialog({
  item,
  suppliers,
  purchaseOrders,
  language = 'en',
  onClose,
  onCreateDraftPo
}: DraftPoDialogProps) {
  const t = LOCALES[language] || LOCALES.en;
  const supplierSelectRef = useRef<HTMLSelectElement | null>(null);

  const [supplierId, setSupplierId] = useState('');
  const [coverDaysInput, setCoverDaysInput] = useState(String(DEFAULT_COVER_DAYS));
  const [quantityInput, setQuantityInput] = useState('');
  const [rateInput, setRateInput] = useState('');

  const itemReorderLevel = useMemo(() => (item ? reorderLevel(item) : 0), [item]);
  const itemOnOrderQty = useMemo(
    () => (item ? onOrderQuantity(item.id, purchaseOrders) : 0),
    [item, purchaseOrders]
  );
  const blockReason = useMemo(
    () => (item ? draftPoBlockReason(item, purchaseOrders) : null),
    [item, purchaseOrders]
  );

  // Pre-fill values whenever the dialog opens for a new item
  useEffect(() => {
    if (!item) return;
    const suggestion = suggestSupplier(item.id, purchaseOrders);
    const hasSuggestedSupplier = Boolean(
      suggestion && suppliers.some(s => s.id === suggestion.supplierId)
    );
    const onOrder = onOrderQuantity(item.id, purchaseOrders);
    const suggestedQty = suggestOrderQuantity(item, onOrder, DEFAULT_COVER_DAYS);

    setSupplierId(hasSuggestedSupplier && suggestion ? suggestion.supplierId : '');
    setCoverDaysInput(String(DEFAULT_COVER_DAYS));
    setQuantityInput(suggestedQty > 0 ? String(suggestedQty) : '');
    setRateInput(suggestion ? String(suggestion.rate) : '');

    const frameId = requestAnimationFrame(() => {
      supplierSelectRef.current?.focus();
    });
    return () => cancelAnimationFrame(frameId);
  }, [item, purchaseOrders, suppliers]);

  const handleCoverDaysChange = (nextValue: string) => {
    setCoverDaysInput(nextValue);
    if (!item) return;
    const parsedDays = Number(nextValue);
    if (nextValue.trim() !== '' && Number.isFinite(parsedDays) && parsedDays >= 0) {
      const recomputed = suggestOrderQuantity(item, itemOnOrderQty, parsedDays);
      setQuantityInput(recomputed > 0 ? String(recomputed) : '0');
    }
  };

  const parsedQty = quantityInput.trim() === '' ? NaN : Number(quantityInput);
  const parsedRate = rateInput.trim() === '' ? NaN : Number(rateInput);
  const supplierExists = suppliers.some(s => s.id === supplierId);
  const canSubmit = Boolean(
    item &&
      blockReason === null &&
      supplierExists &&
      isValidDraftPoInput(supplierId, parsedQty, parsedRate)
  );
  const estimatedTotal =
    Number.isFinite(parsedQty) && parsedQty >= 0 && Number.isFinite(parsedRate) && parsedRate >= 0
      ? parsedQty * parsedRate
      : 0;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!item || !canSubmit) return;
    onCreateDraftPo(item.id, supplierId, parsedQty, parsedRate);
  };

  return (
    <Dialog
      open={Boolean(item)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        role="dialog"
        aria-modal="true"
        className="w-[calc(100vw-1.5rem)] max-w-md sm:max-w-md max-h-[90vh] overflow-y-auto overflow-x-hidden p-4 sm:p-5"
      >
        {item && (
          <form onSubmit={handleSubmit} className="space-y-4 min-w-0">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-base font-bold text-slate-900 pr-6">
                <FilePlus2 className="text-indigo-600 w-5 h-5 shrink-0" />
                <span className="truncate">{t.draftPoTitle}</span>
              </DialogTitle>
              <DialogDescription className="text-xs text-slate-500">
                {t.draftPoDescription}
              </DialogDescription>
            </DialogHeader>

            {/* Read-only context summary matching ReceiveGoodsDialog style */}
            <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <span className="text-slate-500 shrink-0">{t.itemMaster}:</span>
                <span className="font-bold text-slate-900 text-right truncate">
                  {item.name} ({item.sku})
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.draftPoCurrentStock}:</span>
                <span className="font-bold text-slate-900">
                  {item.currentStock} {item.unit}
                </span>
              </div>
              <div className="flex justify-between gap-2">
                <span className="text-slate-500">{t.draftPoReorderLevel}:</span>
                <span className="font-bold text-slate-900">
                  {itemReorderLevel} {item.unit}
                </span>
              </div>
              <div className="flex justify-between gap-2 border-t border-slate-200 pt-1.5 text-indigo-700">
                <span className="font-semibold">{t.draftPoOnOrder}:</span>
                <span className="font-black">
                  {itemOnOrderQty} {item.unit}
                </span>
              </div>
            </div>

            {blockReason && (
              <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-xs font-medium">
                {getDraftPoBlockTooltip(blockReason, language)}
              </div>
            )}

            <div className="space-y-3">
              <div className="space-y-1.5">
                <Label htmlFor="draft-po-supplier" className="text-xs font-semibold text-slate-700">
                  {t.draftPoSupplier}
                </Label>
                <select
                  ref={supplierSelectRef}
                  id="draft-po-supplier"
                  className="w-full h-10 rounded-md border border-input bg-background px-3 py-2 text-sm min-w-0"
                  value={supplierId}
                  onChange={(e) => setSupplierId(e.target.value)}
                  required
                >
                  <option value="">{t.draftPoChooseSupplier}</option>
                  {suppliers.map(s => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="draft-po-cover-days" className="text-xs font-semibold text-slate-700">
                  {t.draftPoCoverDays}
                </Label>
                <Input
                  id="draft-po-cover-days"
                  type="number"
                  min="0"
                  step="1"
                  className="h-10 w-full"
                  value={coverDaysInput}
                  onChange={(e) => handleCoverDaysChange(e.target.value)}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="draft-po-quantity" className="text-xs font-semibold text-slate-700">
                    {t.draftPoQuantity}
                  </Label>
                  <Input
                    id="draft-po-quantity"
                    type="number"
                    min="1"
                    step="1"
                    className="h-10 w-full"
                    value={quantityInput}
                    onChange={(e) => setQuantityInput(e.target.value)}
                    required
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="draft-po-rate" className="text-xs font-semibold text-slate-700">
                    {t.draftPoRate}
                  </Label>
                  <Input
                    id="draft-po-rate"
                    type="number"
                    min="0"
                    step="any"
                    className="h-10 w-full"
                    value={rateInput}
                    onChange={(e) => setRateInput(e.target.value)}
                    required
                  />
                </div>
              </div>

              <div className="flex items-center justify-between px-3 py-2 rounded-lg bg-indigo-50/70 border border-indigo-100 text-xs">
                <span className="font-semibold text-indigo-900">{t.draftPoEstimatedTotal}</span>
                <span className="font-extrabold text-indigo-700">
                  ₹{estimatedTotal.toLocaleString()}
                </span>
              </div>
            </div>

            <DialogFooter className="gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                onClick={onClose}
                className="h-10 w-full sm:w-auto rounded-xl font-semibold"
              >
                {t.cancel}
              </Button>
              <Button
                type="submit"
                disabled={!canSubmit}
                className="h-10 w-full sm:w-auto bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl font-bold disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {t.draftPoCreate}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
