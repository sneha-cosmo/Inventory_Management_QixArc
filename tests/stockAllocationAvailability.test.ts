import { describe, expect, it } from 'vitest';
import { replayLedger } from '../src/stock/ledger';
import {
  createStockManifest, manifestFingerprint,
  type StockItem, type StockMovement, type StockMovementPlan, type StockPosition, type ValidatedLedgerContext
} from '../src/stock/model';
import { planBatchRecall, planStockIssue } from '../src/stock/movements';
import { projectItemAllocation, projectWarehouseAllocation } from '../src/rules/stockAllocation/availability';
import {
  allocationIdFor, allocationPolicyKey, allocationPositionKey, type AllocationBalance
} from '../src/rules/stockAllocation/contracts';

const item: StockItem = { id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const wholeItem: StockItem = { id: 'buttons', unit: 'pcs', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } };
const day = '2026-12-05';
const manifest = createStockManifest('ledger', [item, wholeItem]);

function lot(batchId: string | null, quantity: number, overrides: Partial<StockPosition> = {}): StockPosition {
  return {
    itemId: item.id, location: { kind: 'warehouse', warehouseId: 'wh-1' }, batchId, quantity,
    manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false, ...overrides
  };
}

function movement(plan: StockMovementPlan, sequence: number): StockMovement {
  const id = 'movement-' + sequence;
  return {
    ...plan, id, sequence, ledgerId: manifest.ledgerId, status: 'committed',
    manifestFingerprint: manifestFingerprint(manifest), operation: { id, requestKey: id },
    metadata: { actorId: 'stock', reason: 'Fixture', reference: 'test', committedAt: '2026-12-05T00:00:00Z' }
  };
}

function stock(...positions: readonly StockPosition[]): ValidatedLedgerContext {
  const opening = movement({
    kind: 'opening',
    entries: positions.map(({ quantity, ...position }) => ({ position, delta: quantity }))
  }, 1);
  return replayLedger(positions.length === 0 ? [] : [opening], manifest);
}

function addMovement(context: ValidatedLedgerContext, plan: StockMovementPlan): ValidatedLedgerContext {
  return replayLedger([...context.history, movement(plan, context.throughSequence + 1)], manifest);
}

function hold(
  batchId: string | null,
  reservedUnits: number,
  committedUnits = 0,
  warehouseId = 'wh-1',
  draftId = 'draft-1',
  stockItem = item
): AllocationBalance {
  const position = { itemId: stockItem.id, warehouseId, batchId };
  const lineId = 'line-1';
  return {
    allocationId: allocationIdFor(draftId, lineId, position), draftId, lineId, position,
    policyKey: allocationPolicyKey(stockItem), reservedUnits, committedUnits, releasedUnits: 0, consumedUnits: 0
  };
}

describe('allocation availability', () => {
  it('projects independent warehouse and batch scopes in policy units with transit separate', () => {
    const context = stock(lot('shared', 9), lot(null, 1),
      lot('shared', 8, { location: { kind: 'warehouse', warehouseId: 'wh-2' } }),
      lot('transit', 5, { location: { kind: 'transit', transferId: 'transfer' } }),
      lot('buttons-lot', 77, { itemId: wholeItem.id }));
    const balances = [hold('shared', 2_000, 1_000), hold(null, 500), hold('shared', 4_000, 0, 'wh-2'),
      hold('buttons-lot', 10, 0, 'wh-1', 'draft-buttons', wholeItem)];
    const view = projectItemAllocation(context, item, day, balances);
    expect(view.totals).toEqual({
      physicalUnits: 18_000, physicallyEligibleUnits: 18_000, executableUnits: 18_000, restrictedUnits: 0,
      reservedUnits: 6_500, committedUnits: 1_000, availableUnits: 10_500
    });
    expect(view.inTransitUnits).toBe(5_000);
    expect(view.warehouses.map(w => [w.warehouseId, w.totals.availableUnits])).toEqual([['wh-1', 6_500], ['wh-2', 4_000]]);
    expect(view.batches.map(w => [w.batchId, w.totals.physicalUnits, w.totals.reservedUnits, w.totals.committedUnits]))
      .toEqual([['shared', 17_000, 6_000, 1_000], [null, 1_000, 500, 0]]);
    expect(view.conflicts).toEqual([]);
  });

  it('uses the existing deterministic FIFO order and subtracts reserved and committed quantities once', () => {
    const context = stock(lot(null, 4), lot('old-b', 3), lot('old-a', 2),
      lot('newer', 5, { manufactureDate: '2026-02-01' }));
    const allocations = [hold('old-a', 1_000), hold('old-a', 0, 1_000, 'wh-1', 'draft-other'), hold('old-b', 500)];
    const initial = structuredClone(allocations);
    const obtained = projectWarehouseAllocation(context, item, 'wh-1', day, allocations);
    expect(obtained.allocatable.map(s => [s.position.batchId, s.quantityUnits]))
      .toEqual([['old-b', 2_500], ['newer', 5_000], [null, 4_000]]);
    expect(obtained.executableByPosition.get(allocationPositionKey(allocations[0].position))?.quantity).toBe(2);
    expect(obtained.totals).toMatchObject({ reservedUnits: 1_500, committedUnits: 1_000, availableUnits: 11_500 });
    expect(allocations).toEqual(initial);
    expect(Object.isFrozen(allocations[0])).toBe(false);
    expect(context.positions.reduce((sum, position) => sum + position.quantity, 0)).toBe(14);
  });

  it('excludes overlapping restrictions as a union and keeps active holds for currently restricted stock', () => {
    const context = stock(lot('ok', 10), lot('expired', 3, { expiryDate: day }),
      lot('recalled', 4, { recalled: true }), lot('damaged-in-quarantine', 6, { quarantined: true }),
      lot('unknown-expiry', 2, { expiryDate: null }),
      lot('overlap', 5, { recalled: true, quarantined: true, expiryDate: day }),
      lot('transit', 20, { location: { kind: 'transit', transferId: 'transfer' } }));
    const view = projectItemAllocation(context, item, day, [hold('overlap', 2_000), hold('ok', 1_000, 3_000)]);
    expect(view.totals).toEqual({
      physicalUnits: 30_000, physicallyEligibleUnits: 10_000, executableUnits: 10_000, restrictedUnits: 20_000,
      reservedUnits: 3_000, committedUnits: 3_000, availableUnits: 6_000
    });
    expect(view.inTransitUnits).toBe(20_000);
    expect(view.conflicts).toEqual([expect.objectContaining({
      position: { itemId: item.id, warehouseId: 'wh-1', batchId: 'overlap' },
      code: 'position_restricted', heldUnits: 2_000, executableUnits: 0, shortageUnits: 2_000
    })]);
  });

  it('distinguishes warehouse-wide FIFO blockers from restricted units and never borrows another warehouse', () => {
    const context = stock(lot('known', 5), lot('unknown-date', 1, { manufactureDate: null }),
      lot('right', 9, { location: { kind: 'warehouse', warehouseId: 'wh-2' } }));
    const view = projectItemAllocation(context, item, day, [hold('known', 2_000), hold('unavailable', 1_000, 0, 'wh-3')]);
    expect(view.totals).toMatchObject({
      physicalUnits: 15_000, physicallyEligibleUnits: 15_000, executableUnits: 9_000, availableUnits: 9_000, restrictedUnits: 0
    });
    const [first, second, third] = view.warehouses;
    expect(first.fifoBlockedBatchIds).toEqual(['unknown-date']);
    expect(first.allocatable).toEqual([]);
    expect(first.conflicts).toEqual([expect.objectContaining({ code: 'fifo_blocked', shortageUnits: 2_000 })]);
    expect(second.totals.availableUnits).toBe(9_000);
    expect(third.conflicts).toEqual([expect.objectContaining({ code: 'position_missing', shortageUnits: 1_000 })]);
  });

  it('blocks the full FIFO warehouse when more than one physical position shares a stable binding', () => {
    const context = stock(lot(null, 4), lot(null, 3, { manufactureDate: '2026-03-01' }), lot('batch', 2));
    const binding = hold(null, 2_000);
    const view = projectWarehouseAllocation(context, item, 'wh-1', day, [binding, hold('batch', 1_000)]);
    expect(view.totals).toMatchObject({ executableUnits: 9_000, availableUnits: 0, reservedUnits: 3_000 });
    expect(view.executableByPosition.has(allocationPositionKey(binding.position))).toBe(false);
    expect(view.executableByPosition.size).toBe(0);
    expect(view.allocatable).toEqual([]);
    expect(view.conflicts).toEqual(expect.arrayContaining([
      expect.objectContaining({ code: 'ambiguous_position', shortageUnits: 2_000 }),
      expect.objectContaining({ code: 'fifo_blocked', shortageUnits: 1_000 })
    ]));
  });

  it('retains the exact executable part when another part of the same batch is quarantined', () => {
    const context = stock(lot('lot', 3), lot('lot', 4, { quarantined: true }));
    const binding = hold('lot', 4_000);
    const view = projectWarehouseAllocation(context, item, 'wh-1', day, [binding]);
    expect(view.executableByPosition.get(allocationPositionKey(binding.position))?.quantity).toBe(3);
    expect(view.totals).toMatchObject({ physicalUnits: 7_000, restrictedUnits: 4_000, reservedUnits: 4_000, availableUnits: 0 });
    expect(view.conflicts).toEqual([expect.objectContaining({
      code: 'insufficient_backing', executableUnits: 3_000, shortageUnits: 1_000
    })]);
  });

  it('shows shortages after a physical correction, preserves them across a recall, and does not reallocate', () => {
    const initial = stock(lot('held', 5), lot('unrelated', 8));
    const balances = [hold('held', 0, 4_000)];
    const corrected = addMovement(initial, planStockIssue(initial, item.id, 'wh-1', 3, day));
    const correctedView = projectWarehouseAllocation(corrected, item, 'wh-1', day, balances);
    expect(correctedView.totals).toMatchObject({ physicalUnits: 10_000, committedUnits: 4_000, availableUnits: 8_000 });
    expect(correctedView.conflicts).toEqual([expect.objectContaining({ code: 'insufficient_backing', shortageUnits: 2_000 })]);
    const recalled = addMovement(corrected, planBatchRecall(corrected, 'held'));
    const recallView = projectWarehouseAllocation(recalled, item, 'wh-1', day, balances);
    expect(recallView.totals).toMatchObject({ physicalUnits: 10_000, restrictedUnits: 2_000, committedUnits: 4_000, availableUnits: 8_000 });
    expect(recallView.conflicts).toEqual([expect.objectContaining({ code: 'position_restricted', shortageUnits: 4_000 })]);
    expect(recallView.allocatable.map(slice => slice.position.batchId)).toEqual(['unrelated']);
  });

  it('holds the same available stock after converting a reservation and ignores terminal quantities', () => {
    const context = stock(lot('lot', 0.3));
    const original = hold('lot', 100);
    const reserved = projectItemAllocation(context, item, day, [original]);
    const committed = projectItemAllocation(context, item, day, [hold('lot', 0, 100)]);
    expect(reserved.totals).toMatchObject({ physicalUnits: 300, reservedUnits: 100, committedUnits: 0, availableUnits: 200 });
    expect(committed.totals).toMatchObject({ physicalUnits: 300, reservedUnits: 0, committedUnits: 100, availableUnits: 200 });
    const terminal = { ...original, reservedUnits: 0, releasedUnits: 70, consumedUnits: 30 };
    expect(projectItemAllocation(context, item, day, [terminal]).totals.availableUnits).toBe(300);
  });

  it('uses indivisible units and rejects a stale policy token or malformed quantities', () => {
    const context = stock(lot('specific', 7, { itemId: wholeItem.id }));
    const valid = hold('specific', 2, 1, 'wh-1', 'draft', wholeItem);
    expect(projectItemAllocation(context, wholeItem, day, [valid]).totals.availableUnits).toBe(4);
    expect(() => projectItemAllocation(context, wholeItem, day, [{ ...valid, policyKey: allocationPolicyKey(item) }]))
      .toThrow(expect.objectContaining({ code: 'policy_mismatch' }));
    expect(() => projectItemAllocation(context, wholeItem, day, [{ ...valid, reservedUnits: 0.5 }]))
      .toThrow(expect.objectContaining({ code: 'invalid_quantity' }));
    expect(() => projectItemAllocation(context, wholeItem, 'bad date', []))
      .toThrow(expect.objectContaining({ code: 'invalid_date' }));
  });
});
