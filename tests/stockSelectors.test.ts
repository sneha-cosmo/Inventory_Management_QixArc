import { describe, expect, it } from 'vitest';
import { createStockManifest, manifestFingerprint } from '../src/stock/model';
import { replayLedger } from '../src/stock/ledger';
import type { StockItem, StockPosition, StockProjection } from '../src/stock/model';
import {
  selectAvailableStock, selectBatchStock, selectExpiredStock, selectInTransitStock,
  selectPhysicalStock, selectQuarantinedStock, selectRecalledStock, selectRestrictedStock,
  selectUnbatchedStock, selectUnknownExpiryStock, selectWarehouseStock,
  selectPhysicallyEligibleStock, selectExecutableStock, getWarehouseAllocationReadiness
} from '../src/stock/selectors';

const item: StockItem = { id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const day = '2026-12-05';
function p(batchId: string | null, quantity: number, override: Partial<StockPosition> = {}): StockPosition {
  return { itemId: item.id, location: { kind: 'warehouse', warehouseId: 'wh-1' }, batchId,
    manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false, quantity, ...override };
}
const projection: StockProjection = { ledgerId: 'ledger', throughSequence: 1, positions: [
  p('available', 10), p(null, 5), p('expired', 3, { expiryDate: day }),
  p('recalled', 4, { recalled: true }), p('quarantined', 6, { quarantined: true }),
  p('unknown', 7, { expiryDate: null }), p('overlap', 2, { expiryDate: day, recalled: true, quarantined: true }),
  p('other-wh', 8, { location: { kind: 'warehouse', warehouseId: 'wh-2' } }),
  p('transit', 9, { location: { kind: 'transit', transferId: 'transfer-1' } }),
  p('other-item', 99, { itemId: 'buttons' })
] };


function fixtureContext(positions: readonly StockPosition[]) {
  const manifest = createStockManifest('ledger', [item, { ...item, id: 'buttons' }]);
  return replayLedger(positions.length ? [{
    id: 'opening', ledgerId: 'ledger', sequence: 1, status: 'committed', kind: 'opening',
    manifestFingerprint: manifestFingerprint(manifest),
    operation: { id: 'opening', requestKey: 'opening' },
    metadata: { actorId: 'admin', reason: 'Fixture', reference: 'fixture', committedAt: '2026-12-05T00:00:00Z' },
    entries: positions.map(({ quantity, ...position }) => ({ position, delta: quantity }))
  }] : [], manifest);
}

describe('stock selectors', () => {
  it('M2 distinguishes eligible from executable quantity and blocks ambiguous warehouse FIFO', () => {
    const context = fixtureContext([p('known', 10), p('unknown-date', 1, { manufactureDate: null }),
      p('other-warehouse', 4, { location: { kind: 'warehouse', warehouseId: 'wh-2' } })]);
    expect(selectPhysicallyEligibleStock(context, item, day)).toBe(15);
    expect(selectAvailableStock(context, item, day)).toBe(4);
    expect(selectExecutableStock(context, item, day, { warehouseId: 'wh-1' })).toBe(0);
    const readiness = getWarehouseAllocationReadiness(context, item, 'wh-1', day);
    expect(readiness).toMatchObject({ physicallyEligibleQuantity: 11, executableQuantity: 0,
      blockers: [{ code: 'unknown_manufacture_date', batchId: 'unknown-date' }] });
    expect(Object.isFrozen(readiness.blockers[0])).toBe(true);
    expect(selectPhysicalStock(context, item)).toBe(15);
    expect(selectRestrictedStock(context, item, day)).toBe(0);
  });
  it('M2 does not let already-restricted unknown manufacturing dates block eligible goods', () => {
    for (const restriction of [{ recalled: true }, { quarantined: true }, { expiryDate: day }, { expiryDate: null }]) {
      const context = fixtureContext([p('known', 10), p('held', 1, { manufactureDate: null, ...restriction })]);
      expect(selectExecutableStock(context, item, day)).toBe(10);
      expect(getWarehouseAllocationReadiness(context, item, 'wh-1', day).blockers).toEqual([]);
    }
  });
  it('keeps physical and available stock separate with overlapping restrictions', () => {
    expect(selectPhysicalStock(fixtureContext(projection.positions), item)).toBe(45);
    expect(selectAvailableStock(fixtureContext(projection.positions), item, day)).toBe(23);
    expect(selectRestrictedStock(fixtureContext(projection.positions), item, day)).toBe(22);
    expect(selectPhysicalStock(fixtureContext(projection.positions), item)).toBe(selectAvailableStock(fixtureContext(projection.positions), item, day) + selectRestrictedStock(fixtureContext(projection.positions), item, day));
  });
  it('projects warehouse, batch and unbatched balances without other items or transit', () => {
    expect(selectWarehouseStock(fixtureContext(projection.positions), item, 'wh-1')).toBe(37);
    expect(selectWarehouseStock(fixtureContext(projection.positions), item, 'missing')).toBe(0);
    expect(selectBatchStock(fixtureContext(projection.positions), item, 'available')).toBe(10);
    expect(selectBatchStock(fixtureContext(projection.positions), item, 'available', 'wh-2')).toBe(0);
    expect(selectUnbatchedStock(fixtureContext(projection.positions), item)).toBe(5);
  });
  it('includes expired goods physically and blocks them starting on their expiry date', () => {
    expect(selectExpiredStock(fixtureContext(projection.positions), item, day)).toBe(5);
    expect(selectExpiredStock(fixtureContext(projection.positions), item, '2026-12-04')).toBe(0);
    expect(selectAvailableStock(fixtureContext(projection.positions), item, '2026-12-04')).toBe(26);
    expect(selectPhysicalStock(fixtureContext(projection.positions), item)).toBe(45);
  });
  it('reports recalled, quarantined and unknown-expiry quantities separately', () => {
    expect(selectRecalledStock(fixtureContext(projection.positions), item)).toBe(6);
    expect(selectQuarantinedStock(fixtureContext(projection.positions), item)).toBe(8);
    expect(selectUnknownExpiryStock(fixtureContext(projection.positions), item)).toBe(7);
    expect(selectAvailableStock(fixtureContext(projection.positions), item, day, { warehouseId: 'wh-1' })).toBe(15);
  });
  it('keeps transit separate, with optional transfer filter', () => {
    expect(selectInTransitStock(fixtureContext(projection.positions), item)).toBe(9);
    expect(selectInTransitStock(fixtureContext(projection.positions), item, 'missing')).toBe(0);
    expect(selectBatchStock(fixtureContext(projection.positions), item, 'transit')).toBe(0);
  });
  it('blocks unbatched stock with unknown expiry too', () => {
    const snapshot = { ...projection, positions: [p(null, 5, { expiryDate: null })] };
    expect(selectUnbatchedStock(fixtureContext(snapshot.positions), item)).toBe(5);
    expect(selectAvailableStock(fixtureContext(snapshot.positions), item, day)).toBe(0);
    expect(selectUnknownExpiryStock(fixtureContext(snapshot.positions), item)).toBe(5);
  });
  it('sums decimals in integer minor units without drift or mutations', () => {
    const snapshot = { ...projection, positions: [p('a', 0.1), p('b', 0.2)] };
    const before = structuredClone(snapshot);
    expect(selectPhysicalStock(fixtureContext(snapshot.positions), item)).toBe(0.3);
    expect(snapshot).toEqual(before);
  });
  it('requires a valid explicit business date even for empty stock', () => {
    expect(() => selectAvailableStock(fixtureContext([]), item, '2026-02-30')).toThrow();
    expect(() => selectExpiredStock(fixtureContext(projection.positions), item, '')).toThrow();
  });
});
