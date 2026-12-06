import type { InventoryItem, PurchaseOrder } from '../types';
import { calculateReorderLevel } from './stock';

export const DEFAULT_COVER_DAYS = 14;

export function reorderLevel(item: InventoryItem): number {
  return calculateReorderLevel(item.dailyConsumption, item.leadTime, item.safetyStock);
}

export function onOrderQuantity(itemId: string, orders: PurchaseOrder[]): number {
  let total = 0;
  for (const po of orders) {
    if (po.status !== 'pending' && po.status !== 'partially_received') continue;
    for (const line of po.items) {
      if (line.itemId !== itemId) continue;
      total += Math.max(0, line.quantity - (line.receivedQuantity ?? 0));
    }
  }
  return total;
}

export function hasDraftPoFor(itemId: string, orders: PurchaseOrder[]): boolean {
  return orders.some((po) => po.status === 'draft' && po.items.some((l) => l.itemId === itemId));
}

export function suggestOrderQuantity(
  item: InventoryItem,
  onOrderQty: number,
  coverDays: number = DEFAULT_COVER_DAYS,
): number {
  const safeCoverDays = Number.isFinite(coverDays) ? Math.max(0, coverDays) : DEFAULT_COVER_DAYS;
  const target = reorderLevel(item) + safeCoverDays * item.dailyConsumption;
  return Math.max(0, Math.ceil(target - item.currentStock - onOrderQty));
}

export interface SupplierSuggestion {
  supplierId: string;
  rate: number;
}

export function suggestSupplier(itemId: string, orders: PurchaseOrder[]): SupplierSuggestion | null {
  let best: { date: string; supplierId: string; rate: number } | null = null;
  for (const po of orders) {
    if (po.status === 'cancelled') continue;
    const line = po.items.find((l) => l.itemId === itemId);
    if (!line) continue;
    if (!best || po.date > best.date) {
      best = { date: po.date, supplierId: po.supplierId, rate: line.rate };
    }
  }
  return best ? { supplierId: best.supplierId, rate: best.rate } : null;
}

export type DraftPoBlockReason = 'not_below_reorder' | 'draft_exists' | 'covered_by_open_po';

export function draftPoBlockReason(item: InventoryItem, orders: PurchaseOrder[]): DraftPoBlockReason | null {
  if (hasDraftPoFor(item.id, orders)) return 'draft_exists';
  if (item.currentStock > reorderLevel(item)) return 'not_below_reorder';
  const qty = suggestOrderQuantity(item, onOrderQuantity(item.id, orders));
  return qty === 0 ? 'covered_by_open_po' : null;
}

export function isValidDraftPoInput(supplierId: string, quantity: number, rate: number): boolean {
  if (!supplierId || supplierId.trim().length === 0) return false;
  if (!Number.isInteger(quantity) || quantity < 1) return false;
  if (!Number.isFinite(rate) || rate < 0) return false;
  return true;
}
