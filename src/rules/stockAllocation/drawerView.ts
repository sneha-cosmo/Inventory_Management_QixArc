import type { InventoryItem, SalesOrder, StockLevel } from '../../types';
import type { AllocationBalance } from './contracts';
import type { PersistedSalesDraft } from './salesDrafts';

export type AllocationScope =
  | { readonly kind: 'item'; readonly id: string }
  | { readonly kind: 'warehouse'; readonly id: string }
  | { readonly kind: 'draft'; readonly id: string }
  | { readonly kind: 'order'; readonly id: string };

export function allocationQuantity(units: number, policyKey: string, unit: string): number | undefined {
  try {
    const policy: unknown = JSON.parse(policyKey);
    if (!Array.isArray(policy) || policy[0] !== unit || !Number.isSafeInteger(units) ||
        (policy[1] !== 'measurable' && policy[1] !== 'indivisible') ||
        !Number.isInteger(policy[2]) || policy[2] < 0 || policy[2] > 6 ||
        (policy[1] === 'indivisible' && policy[2] !== 0)) return undefined;
    return units / 10 ** policy[2];
  } catch {
    return undefined;
  }
}

export function sumAllocation(
  balances: readonly AllocationBalance[], kind: 'reservedUnits' | 'committedUnits', unit: string
): number | undefined {
  const active = balances.filter(balance => balance[kind] > 0);
  if (!active.length) return 0;
  const policy = active[0].policyKey;
  if (active.some(row => row.policyKey !== policy)) return undefined;
  return allocationQuantity(active.reduce((sum, balance) => sum + balance[kind], 0), policy, unit);
}

export function allocationOptions(
  scope: AllocationScope, inventory: readonly InventoryItem[], levels: readonly StockLevel[],
  balances: readonly AllocationBalance[], draft?: PersistedSalesDraft, order?: SalesOrder
): Array<{ id: string; item: InventoryItem; ordered?: number; warehouseId?: string }> {
  const items = new Map(inventory.map(item => [item.id, item]));
  if (scope.kind === 'draft') {
    return (draft?.lines ?? []).flatMap(line => {
      const item = items.get(line.itemId);
      return item ? [{ id: line.id, item, ordered: line.quantity, warehouseId: line.warehouseId }] : [];
    });
  }
  if (scope.kind === 'order') {
    const ordered = new Map<string, number>();
    for (const line of order?.items ?? []) ordered.set(line.itemId, (ordered.get(line.itemId) ?? 0) + line.quantity);
    return [...ordered].flatMap(([id, quantity]) => {
      const item = items.get(id);
      return item ? [{ id, item, ordered: quantity }] : [];
    });
  }
  if (scope.kind === 'item') {
    const item = items.get(scope.id);
    return item ? [{ id: item.id, item }] : [];
  }
  const warehouseItems = new Set([
    ...levels.filter(row => row.warehouseId === scope.id).map(row => row.itemId),
    ...balances.filter(row => row.position.warehouseId === scope.id).map(row => row.position.itemId)
  ]);
  return inventory.filter(item => warehouseItems.has(item.id)).map(item => ({ id: item.id, item }));
}
