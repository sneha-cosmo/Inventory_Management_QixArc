import { describe, expect, it } from 'vitest';
import { createStockManifest, manifestFingerprint, type StockItem, type StockMovement, type StockPosition } from '../src/stock/model';
import { replayLedger, validateProjectionConsistency } from '../src/stock/ledger';
import { allocateWarehouseStock, planStockIssue } from '../src/stock/movements';
import {
  getWarehouseAllocationReadiness, selectAvailableStock, selectBatchStock, selectExecutableStock,
  selectExpiredStock, selectInTransitStock, selectPhysicalStock, selectPhysicallyEligibleStock,
  selectQuarantinedStock, selectRecalledStock, selectRestrictedStock, selectUnbatchedStock,
  selectUnknownExpiryStock, selectWarehouseStock
} from '../src/stock/selectors';

const kg: StockItem = { id: 'grain', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const pcs: StockItem = { id: 'bolts', unit: 'pcs', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } };
const manifest = createStockManifest('projection-invariants', [kg, pcs]);
const day = '2026-12-05';

// Explicit synthetic source records, not projections calculated by the implementation.
function position(batchId: string | null, quantity: number, overrides: Partial<StockPosition> = {}): StockPosition {
  return { itemId: kg.id, batchId, quantity, location: { kind: 'warehouse', warehouseId: 'a' },
    manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false, ...overrides };
}
const positions = [
  position('old-b', 1), position('old-a', 2), position('new', 3, { manufactureDate: '2026-02-01' }),
  position(null, 1.5, { manufactureDate: '2020-01-01' }),
  position('expired', 4, { expiryDate: day }), position('recall', 2, { recalled: true }),
  position('quarantine', 3, { quarantined: true }), position('unknown-expiry', 5, { expiryDate: null }),
  position('overlap', 6, { expiryDate: day, recalled: true, quarantined: true }),
  position('unknown-mfg', 7, { manufactureDate: null }),
  position('b-old', 1.25, { location: { kind: 'warehouse', warehouseId: 'b' } }),
  position('b-new', 2.25, { location: { kind: 'warehouse', warehouseId: 'b' }, manufactureDate: '2026-02-01' }),
  position(null, 0.5, { location: { kind: 'warehouse', warehouseId: 'b' } }),
  position('transit', 8, { location: { kind: 'transit', transferId: 'transfer' } }),
  position('pcs-lot', 6, { itemId: pcs.id }),
  position(null, 4, { itemId: pcs.id, location: { kind: 'warehouse', warehouseId: 'b' } }),
  position('pcs-transit', 2, { itemId: pcs.id, location: { kind: 'transit', transferId: 'transfer' } })
];
const opening: StockMovement = {
  id: 'open', ledgerId: manifest.ledgerId, sequence: 1, status: 'committed', kind: 'opening',
  manifestFingerprint: manifestFingerprint(manifest), operation: { id: 'open-op', requestKey: 'open-request' },
  metadata: { actorId: 'test-admin', reason: 'Explicit projection fixture', reference: 'fixture', committedAt: '2026-12-05T10:00:00Z' },
  entries: positions.map(({ quantity, ...key }) => ({ position: key, delta: quantity }))
};

describe('projection and executable allocation invariants', () => {
  it.each([
    { item: kg, a: 34.5, b: 4, physical: 38.5, eligible: 18.5, restricted: 20, executable: 4, transit: 8 },
    { item: pcs, a: 6, b: 4, physical: 10, eligible: 10, restricted: 0, executable: 10, transit: 2 }
  ])('agrees across item, warehouse, lot and restriction projections for $item.unit', expected => {
    const context = replayLedger([opening], manifest);
    const { item } = expected;
    expect(selectWarehouseStock(context, item, 'a')).toBe(expected.a);
    expect(selectWarehouseStock(context, item, 'b')).toBe(expected.b);
    expect(selectPhysicalStock(context, item)).toBe(expected.physical);
    expect(selectPhysicalStock(context, item)).toBe(selectWarehouseStock(context, item, 'a') + selectWarehouseStock(context, item, 'b'));
    for (const warehouseId of ['a', 'b']) {
      const batchIds = [...new Set(positions.filter(p => p.itemId === item.id && p.location.kind === 'warehouse' &&
        p.location.warehouseId === warehouseId && p.batchId !== null).map(p => p.batchId!))];
      const batched = batchIds.reduce((sum, id) => sum + selectBatchStock(context, item, id, warehouseId), 0);
      expect(selectWarehouseStock(context, item, warehouseId)).toBe(batched + selectUnbatchedStock(context, item, warehouseId));
    }
    expect(selectPhysicallyEligibleStock(context, item, day)).toBe(expected.eligible);
    expect(selectRestrictedStock(context, item, day)).toBe(expected.restricted);
    expect(selectPhysicalStock(context, item)).toBe(selectPhysicallyEligibleStock(context, item, day) + selectRestrictedStock(context, item, day));
    expect(selectAvailableStock(context, item, day)).toBe(expected.executable);
    expect(selectExecutableStock(context, item, day)).toBeLessThanOrEqual(expected.eligible);
    expect(selectInTransitStock(context, item, 'transfer')).toBe(expected.transit);
    expect(selectBatchStock(context, item, item.id === kg.id ? 'transit' : 'pcs-transit')).toBe(0);
  });

  it('counts restricted positions once while retaining overlapping reason totals', () => {
    const context = replayLedger([opening], manifest);
    expect(selectExpiredStock(context, kg, day)).toBe(10);
    expect(selectRecalledStock(context, kg)).toBe(8);
    expect(selectQuarantinedStock(context, kg)).toBe(9);
    expect(selectUnknownExpiryStock(context, kg)).toBe(5);
    expect(selectRestrictedStock(context, kg, day)).toBe(20);
    expect(selectExpiredStock(context, kg, day) + selectRecalledStock(context, kg) +
      selectQuarantinedStock(context, kg) + selectUnknownExpiryStock(context, kg)).toBe(32);
  });

  it('isolates FIFO verification blockers by both item and selected warehouse', () => {
    const context = replayLedger([opening], manifest);
    expect(getWarehouseAllocationReadiness(context, kg, 'a', day)).toEqual({ itemId: kg.id, warehouseId: 'a',
      physicallyEligibleQuantity: 14.5, executableQuantity: 0, blockers: [{ code: 'unknown_manufacture_date', batchId: 'unknown-mfg' }] });
    expect(getWarehouseAllocationReadiness(context, kg, 'b', day)).toEqual({ itemId: kg.id, warehouseId: 'b',
      physicallyEligibleQuantity: 4, executableQuantity: 4, blockers: [] });
    expect(getWarehouseAllocationReadiness(context, pcs, 'a', day)).toMatchObject({ physicallyEligibleQuantity: 6, executableQuantity: 6, blockers: [] });
    expect(selectExecutableStock(context, kg, day, { warehouseId: 'a', batchId: 'old-a' })).toBe(0);
    expect(() => allocateWarehouseStock(context, kg.id, 'a', 0.001, day))
      .toThrow(expect.objectContaining({ code: 'unknown_manufacture_date' }));
    expect(allocateWarehouseStock(context, pcs.id, 'a', 6, day).positions).toEqual([position('pcs-lot', 6, { itemId: pcs.id })]);
  });

  it.each([
    { item: kg, warehouseId: 'b', expected: [['b-old', 1.25], ['b-new', 2.25], [null, 0.5]], quantity: 4, remainder: 34.5 },
    { item: pcs, warehouseId: 'a', expected: [['pcs-lot', 6]], quantity: 6, remainder: 4 },
    { item: pcs, warehouseId: 'b', expected: [[null, 4]], quantity: 4, remainder: 6 }
  ])('can execute exactly the advertised quantity for $item.unit in $warehouseId', test => {
    const context = replayLedger([opening], manifest);
    const original = JSON.stringify(context);
    expect(selectExecutableStock(context, test.item, day, { warehouseId: test.warehouseId })).toBe(test.quantity);
    const allocation = allocateWarehouseStock(context, test.item.id, test.warehouseId, test.quantity, day);
    expect(allocation.positions.map(p => [p.batchId, p.quantity])).toEqual(test.expected);
    expect(allocation.positions.every(p => p.itemId === test.item.id && p.location.kind === 'warehouse' && p.location.warehouseId === test.warehouseId)).toBe(true);
    const plan = planStockIssue(context, test.item.id, test.warehouseId, test.quantity, day);
    expect(plan.entries.map(e => [e.position.batchId, -e.delta])).toEqual(test.expected);
    const sale: StockMovement = { ...opening, ...plan, id: 'sale', sequence: 2,
      operation: { id: 'sale-op', requestKey: 'sale-request' } };
    const after = replayLedger([opening, sale], manifest);
    expect(selectPhysicalStock(after, test.item)).toBe(test.remainder);
    expect(selectWarehouseStock(after, test.item, test.warehouseId)).toBe(0);
    expect(selectInTransitStock(after, test.item)).toBe(test.item.id === kg.id ? 8 : 2);
    expect(selectPhysicalStock(after, test.item.id === kg.id ? pcs : kg)).toBe(test.item.id === kg.id ? 10 : 38.5);
    expect(() => validateProjectionConsistency(after, [opening, sale], manifest)).not.toThrow();
    expect(JSON.stringify(context)).toBe(original);
  });

  it('orders eligible manufacturing dates and deterministic batch ties before even older unbatched stock', () => {
    const entries = opening.entries.filter(e => e.position.batchId !== 'unknown-mfg');
    const context = replayLedger([{ ...opening, entries }], manifest);
    const allocation = allocateWarehouseStock(context, kg.id, 'a', 7, day);
    expect(allocation.positions.map(p => [p.batchId, p.quantity])).toEqual([['old-a', 2], ['old-b', 1], ['new', 3], [null, 1]]);
    expect(selectExecutableStock(context, kg, day, { warehouseId: 'a' })).toBe(7.5);
    const reversed = replayLedger([{ ...opening, entries: [...entries].reverse() }], manifest);
    expect(allocateWarehouseStock(reversed, kg.id, 'a', 7, day)).toEqual(allocation);
    expect(allocation.positions.every(p => !p.recalled && !p.quarantined && p.expiryDate !== null && p.expiryDate > day)).toBe(true);
  });

  it.each([
    { date: '2026-12-04', executable: 3, expired: 0 },
    { date: '2026-12-05', executable: 0, expired: 3 },
    { date: '2026-12-06', executable: 0, expired: 3 }
  ])('changes availability, not physical stock, on $date', test => {
    const expiring: StockMovement = { ...opening, entries: [
      { position: position('expiry-batch', 2, { expiryDate: day }), delta: 2 },
      { position: position(null, 1, { expiryDate: day }), delta: 1 }
    ] };
    const context = replayLedger([expiring], manifest);
    expect(selectPhysicalStock(context, kg)).toBe(3);
    expect(selectExpiredStock(context, kg, test.date)).toBe(test.expired);
    expect(selectExecutableStock(context, kg, test.date)).toBe(test.executable);
    if (test.executable) expect(allocateWarehouseStock(context, kg.id, 'a', 3, test.date).positions.map(p => p.quantity)).toEqual([2, 1]);
    else expect(() => planStockIssue(context, kg.id, 'a', 0.001, test.date)).toThrow(expect.objectContaining({ code: 'insufficient_stock' }));
    expect(context.history).toEqual([expiring]);
  });

  it.each([
    { item: kg, warehouse: 'a', quantity: 1, code: 'unknown_manufacture_date' },
    { item: kg, warehouse: 'b', quantity: 4.001, code: 'insufficient_stock' },
    { item: pcs, warehouse: 'a', quantity: 7, code: 'insufficient_stock' },
    { item: pcs, warehouse: 'b', quantity: 0.5, code: 'quantity_precision' },
    { item: kg, warehouse: '', quantity: 1, code: 'warehouse_required' },
    { item: kg, warehouse: 'missing', quantity: 1, code: 'insufficient_stock' }
  ])('rejects $code for $item.unit without consuming or borrowing stock', test => {
    const history = structuredClone([opening]);
    const context = replayLedger(history, manifest);
    const historyBefore = structuredClone(history), contextBefore = JSON.stringify(context);
    expect(() => allocateWarehouseStock(context, test.item.id, test.warehouse, test.quantity, day)).toThrow(expect.objectContaining({ code: test.code }));
    expect(() => planStockIssue(context, test.item.id, test.warehouse, test.quantity, day)).toThrow(expect.objectContaining({ code: test.code }));
    expect(history).toEqual(historyBefore);
    expect(JSON.stringify(context)).toBe(contextBefore);
    expect(allocateWarehouseStock(context, kg.id, 'b', 4, day).positions.map(p => p.quantity)).toEqual([1.25, 2.25, 0.5]);
    expect(selectPhysicalStock(context, kg)).toBe(38.5);
    expect(selectPhysicalStock(context, pcs)).toBe(10);
  });

  it('keeps returned allocations detached and deeply immutable', () => {
    const input = structuredClone([opening]);
    const context = replayLedger(input, manifest);
    const allocation = allocateWarehouseStock(context, kg.id, 'b', 4, day);
    expect(Object.isFrozen(allocation)).toBe(true);
    expect(Object.isFrozen(allocation.positions)).toBe(true);
    expect(Object.isFrozen(allocation.positions[0].location)).toBe(true);
    expect(Reflect.set(allocation.positions[0], 'quantity', 999)).toBe(false);
    const source = context.positions.find(p => p.batchId === 'b-old')!;
    expect(allocation.positions[0]).not.toBe(source);
    expect(allocation.positions[0].location).not.toBe(source.location);
    expect(Reflect.set(input[0].entries[0], 'delta', 999)).toBe(true);
    expect(selectPhysicalStock(context, kg)).toBe(38.5);
    expect(allocation.positions.map(p => p.quantity)).toEqual([1.25, 2.25, 0.5]);
  });
});
