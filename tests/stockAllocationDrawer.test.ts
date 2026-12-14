import { describe, expect, it } from 'vitest';
import { createSeedData } from '../src/constants';
import type { AllocationBalance } from '../src/rules/stockAllocation/contracts';
import { allocationOptions, allocationQuantity, sumAllocation } from '../src/rules/stockAllocation/drawerView';
import type { PersistedSalesDraft } from '../src/rules/stockAllocation/salesDrafts';

const seed = createSeedData();
const item = seed.inventory[0];
const other = seed.inventory[1];
const warehouse = seed.warehouses[0];
const policy = JSON.stringify([item.unit, 'measurable', 3]);
const balance: AllocationBalance = {
  allocationId: 'test-binding', draftId: 'draft', lineId: 'line',
  position: { itemId: item.id, warehouseId: warehouse.id, batchId: null },
  policyKey: policy, reservedUnits: 750, committedUnits: 0, consumedUnits: 0, releasedUnits: 0
};

describe('stock allocation drawer view', () => {
  it('keeps a warehouse scoped to its recorded items and historical allocations', () => {
    expect(allocationOptions({ kind: 'item', id: other.id }, seed.inventory, [], [balance])
      .map(option => option.id)).toEqual([other.id]);
    expect(allocationOptions({ kind: 'warehouse', id: warehouse.id }, seed.inventory,
      [{ itemId: other.id, warehouseId: warehouse.id, quantity: 12 }], [balance])
      .map(option => option.id)).toEqual([item.id, other.id]);
    expect(allocationOptions({ kind: 'warehouse', id: 'unrelated' }, seed.inventory, [], [balance])).toEqual([]);
  });

  it('preserves draft line and warehouse identity while grouping repeated posted item quantities', () => {
    const draft: PersistedSalesDraft = {
      id: 'draft', status: 'open', actorId: seed.staff[0].id, customerId: seed.customers[0].id,
      lines: [
        { id: 'line-one', itemId: item.id, rate: 123, quantity: 2, warehouseId: warehouse.id },
        { id: 'line-two', itemId: item.id, rate: 123, quantity: 3 }
      ]
    };
    expect(allocationOptions({ kind: 'draft', id: draft.id }, seed.inventory, [], [], draft)
      .map(({ id, ordered, warehouseId }) => ({ id, ordered, warehouseId }))).toEqual([
      { id: 'line-one', ordered: 2, warehouseId: warehouse.id }, { id: 'line-two', ordered: 3, warehouseId: undefined }
    ]);
    const order = { ...seed.salesOrders[0], items: [
      { itemId: item.id, quantity: 2, rate: 123 }, { itemId: item.id, quantity: 3, rate: 123 }
    ] };
    expect(allocationOptions({ kind: 'order', id: order.id }, seed.inventory, [], [], undefined, order))
      .toEqual([{ id: item.id, item, ordered: 5 }]);
  });

  it('keeps held quantities exact and reports incompatible precision as unavailable', () => {
    expect(sumAllocation([balance, { ...balance, reservedUnits: 1250 }], 'reservedUnits', item.unit)).toBe(2);
    expect(sumAllocation([balance], 'committedUnits', item.unit)).toBe(0);
    const indivisible = JSON.stringify([item.unit, 'indivisible', 0]);
    expect(sumAllocation([balance, { ...balance, policyKey: indivisible }], 'reservedUnits', item.unit)).toBeUndefined();
    expect(allocationQuantity(1, JSON.stringify([item.unit, 'indivisible', 2]), item.unit)).toBeUndefined();
  });
});
