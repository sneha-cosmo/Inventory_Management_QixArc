import { describe, expect, it } from 'vitest';
import { replayLedger } from '../src/stock/ledger';
import { createStockManifest, manifestFingerprint, type StockItem, type StockPosition } from '../src/stock/model';
import { planIncomingStock } from '../src/stock/movements';
import {
  allocationPositionKey, executeAllocation, readAllocationBalances, type AllocationOperation, type AllocationResult, type AllocationState
} from '../src/rules/stockAllocation/contracts';
import { applyReservation, type ReservationCommand, type ReservationContext } from '../src/rules/stockAllocation/reservations';

const item: StockItem = { id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const businessDate = '2026-12-05';
const at = businessDate + 'T09:00:00Z';
const emptyState: AllocationState = { revision: 0, events: [], receipts: [] };
const reference = { draftId: 'draft-1', lineId: 'line-1', warehouseId: 'main' };

function lot(batchId: string | null, quantity: number, options: Partial<StockPosition> = {}): StockPosition {
  return {
    itemId: item.id, location: { kind: 'warehouse', warehouseId: 'main' }, batchId, quantity,
    manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false, ...options
  };
}

function context(positions = [
  lot('new', 3, { manufactureDate: '2026-02-01' }),
  lot('old', 2),
  lot('other-warehouse', 8, { location: { kind: 'warehouse', warehouseId: 'auxiliary' } }),
  lot('expired', 11, { expiryDate: businessDate }),
  lot('quarantine', 11, { quarantined: true }),
  lot('recalled', 11, { recalled: true }),
  lot('transit', 11, { location: { kind: 'transit', transferId: 'transfer' } })
]): ReservationContext {
  const manifest = createStockManifest('warehouse-stock', [item]);
  const movement = planIncomingStock('opening', positions, replayLedger([], manifest));
  const stock = replayLedger([{
    ...movement, ledgerId: manifest.ledgerId, manifestFingerprint: manifestFingerprint(manifest),
    id: 'opening', sequence: 1, status: 'committed',
    operation: { id: 'opening-operation', requestKey: 'opening-key' },
    metadata: { actorId: 'warehouse-user', reason: 'Opening stock', reference: 'opening', committedAt: at }
  }], manifest);
  return {
    stock, warehouseIds: ['main', 'auxiliary'], businessDate,
    draft: {
      id: reference.draftId, status: 'open',
      lines: [{ id: reference.lineId, itemId: item.id, quantity: 12 }, { id: 'another-line', itemId: item.id, quantity: 12 }]
    }
  };
}

function operation(state: AllocationState, id: string): AllocationOperation {
  return { id, actorId: 'operator', expectedRevision: state.revision, at };
}

function reserve(quantity: number, allowPartial = false): ReservationCommand {
  return { ...reference, kind: 'reserve', quantity, allowPartial };
}

function resultOrFail(result: AllocationResult): Extract<AllocationResult, { ok: true }> {
  if (result.ok === false) throw new Error(result.error);
  return result;
}

function apply(context: ReservationContext, command: ReservationCommand, state = emptyState, id = 'reserve-1') {
  return applyReservation(state, operation(state, id), true, context, command);
}

describe('stock reservations', () => {
  it('reserves in warehouse FIFO order without writing physical stock', () => {
    const source = context();
    const physical = JSON.stringify(source.stock.positions);
    const result = resultOrFail(apply(source, reserve(3)));
    expect(result.receipt.effect).toEqual({
      changes: [
        expect.objectContaining({ kind: 'reserve', position: { itemId: item.id, warehouseId: 'main', batchId: 'old' }, quantityUnits: 2000 }),
        expect.objectContaining({ kind: 'reserve', position: { itemId: item.id, warehouseId: 'main', batchId: 'new' }, quantityUnits: 1000 })
      ]
    });
    expect(result.state.events.map(event => event.operationId)).toEqual(['reserve-1', 'reserve-1']);
    expect(JSON.stringify(source.stock.positions)).toBe(physical);
  });

  it('rejects incomplete requests atomically and permits explicitly requested partial quantities', () => {
    const source = context();
    expect(apply(source, reserve(6))).toEqual({ ok: false, error: 'insufficientStock' });
    expect(emptyState).toEqual({ revision: 0, events: [], receipts: [] });
    const result = resultOrFail(apply(source, reserve(6, true)));
    expect(result.state.events.map(event => event.quantityUnits)).toEqual([2000, 3000]);
    expect(apply(source, { ...reserve(3), lineId: 'another-line' }, result.state, 'competing')).toEqual({
      ok: false, error: 'insufficientStock'
    });
    expect(apply(source, { ...reserve(3, true), lineId: 'another-line' }, result.state, 'nothing-left')).toEqual({
      ok: false, error: 'insufficientStock'
    });
  });

  it('enforces ordered quantity across warehouses and prevents duplicate reserve commands', () => {
    const source = context();
    const initial = resultOrFail(apply(source, reserve(5)));
    expect(apply(source, reserve(1), initial.state, 'duplicate')).toEqual({ ok: false, error: 'invalidTransition' });
    expect(apply(source, { ...reserve(8, true), warehouseId: 'auxiliary' }, initial.state, 'too-much')).toEqual({
      ok: false, error: 'invalidQuantity'
    });
    const result = resultOrFail(apply(source, { ...reserve(7), warehouseId: 'auxiliary' }, initial.state, 'second-location'));
    expect(result.receipt.effect.changes).toEqual([
      expect.objectContaining({ position: { itemId: item.id, warehouseId: 'auxiliary', batchId: 'other-warehouse' }, quantityUnits: 7000 })
    ]);
  });

  it('rejects invalid quantities and precision without rounding', () => {
    const source = context();
    for (const quantity of [0, -2, Number.NaN, Infinity]) {
      expect(apply(source, reserve(quantity))).toEqual({ ok: false, error: 'invalidQuantity' });
    }
    expect(apply(source, reserve(0.0001))).toEqual({ ok: false, error: 'invalidPrecision' });
    const result = resultOrFail(apply(source, reserve(0.125)));
    expect(result.state.events[0].quantityUnits).toBe(125);
  });

  it('rejects unknown or ambiguous draft, line, item, and warehouse identities', () => {
    const source = context();
    expect(apply(source, { ...reserve(1), draftId: 'absent' })).toEqual({ ok: false, error: 'invalidDraft' });
    expect(apply({ ...source, draft: { ...source.draft, status: 'posted' } }, reserve(1))).toEqual({
      ok: false, error: 'invalidDraft'
    });
    expect(apply(source, { ...reserve(1), lineId: 'absent' })).toEqual({ ok: false, error: 'invalidLine' });
    expect(apply({ ...source, draft: { ...source.draft, lines: [source.draft.lines[0], source.draft.lines[0]] } }, reserve(1))).toEqual({
      ok: false, error: 'invalidLine'
    });
    expect(apply({
      ...source, draft: { ...source.draft, lines: [{ ...source.draft.lines[0], itemId: 'absent' }] }
    }, reserve(1))).toEqual({ ok: false, error: 'invalidItem' });
    expect(apply(source, { ...reserve(1), warehouseId: 'absent' })).toEqual({ ok: false, error: 'invalidWarehouse' });
  });

  it('increases, partially reduces, and fully releases while preserving original events', () => {
    const source = context();
    const initial = resultOrFail(apply(source, reserve(1)));
    const increment: ReservationCommand = { ...reference, kind: 'increase', quantity: 3 };
    expect(apply(source, increment)).toEqual({ ok: false, error: 'invalidTransition' });
    const increased = resultOrFail(apply(source, increment, initial.state, 'increase'));
    const reduction: ReservationCommand = { ...reference, kind: 'reduce', quantity: 2.5 };
    const reduced = resultOrFail(apply(source, reduction, increased.state, 'reduce'));
    expect(reduced.receipt.effect.changes.map(change => [change.position.batchId, change.quantityUnits])).toEqual([
      ['new', 2000], ['old', 500]
    ]);
    expect(apply(source, { ...reduction, quantity: 2 }, reduced.state, 'reduce-too-far')).toEqual({
      ok: false, error: 'invalidQuantity'
    });
    const restricted = context([lot('old', 2, { recalled: true }), lot('new', 3)]);
    const released = resultOrFail(apply(restricted, { ...reference, kind: 'release' }, reduced.state, 'release'));
    expect(released.state.events.slice(0, initial.state.events.length)).toEqual(initial.state.events);
    expect(released.receipt.effect.changes).toEqual([
      expect.objectContaining({ kind: 'releaseReservation', quantityUnits: 1500, position: expect.objectContaining({ batchId: 'old' }) })
    ]);
    expect(readAllocationBalances(released.state.events).map(balance => [
      allocationPositionKey(balance.position), balance.reservedUnits, balance.committedUnits
    ])).toEqual([['["fabric","main","old"]', 0, 0], ['["fabric","main","new"]', 0, 0]]);
    expect(released.receipt.effect).not.toHaveProperty('issue');
    expect(apply(restricted, { ...reference, kind: 'release' }, released.state, 'release-again')).toEqual({
      ok: false, error: 'invalidTransition'
    });
  });


  it('blocks new holds when FIFO evidence is missing and still releases an existing hold', () => {
    const held = resultOrFail(apply(context(), reserve(2)));
    const ambiguous = context([lot(null, 3), lot(null, 4, { manufactureDate: '2026-02-02' })]);
    expect(apply(ambiguous, reserve(1))).toEqual({ ok: false, error: 'allocationConflict' });

    const unverified = context([lot('old', 2), lot('unknown-fifo', 4, { manufactureDate: null })]);
    expect(apply(unverified, { ...reference, kind: 'increase', quantity: 1 }, held.state, 'blocked-fifo')).toEqual({
      ok: false, error: 'allocationConflict'
    });
    const released = resultOrFail(apply(unverified, { ...reference, kind: 'release' }, held.state, 'release'));
    expect(released.receipt.effect.changes[0]).toMatchObject({ kind: 'releaseReservation', quantityUnits: 2000 });
  });


  it('rejects the second concurrent request, then rechecks capacity against the committed hold', () => {
    const source = context();
    const first = operation(emptyState, 'first-tab');
    const second = operation(emptyState, 'second-tab');
    const competing = { ...reserve(4), lineId: 'another-line' };
    const held = resultOrFail(applyReservation(emptyState, first, true, source, reserve(4)));
    expect(applyReservation(held.state, second, true, source, competing)).toEqual({ ok: false, error: 'stale' });
    expect(applyReservation(held.state, { ...second, expectedRevision: held.state.revision }, true, source, competing)).toEqual({
      ok: false, error: 'insufficientStock'
    });
    expect(held.state.events.reduce((total, event) => total + event.quantityUnits, 0)).toBe(4000);
  });

  it('rejects new reservations on a consumed draft even when a stale caller supplies it as open', () => {
    const source = context();
    const initial = resultOrFail(apply(source, reserve(2)));
    const change = initial.receipt.effect.changes[0];
    const posted = resultOrFail(executeAllocation(initial.state, operation(initial.state, 'post'), true, { kind: 'post' }, () => ({
      changes: [{ ...change, kind: 'commit' }, { ...change, kind: 'consume' }]
    })));
    expect(apply(source, { ...reserve(1), lineId: 'another-line' }, posted.state, 'try-reopen')).toEqual({
      ok: false, error: 'invalidDraft'
    });
  });

  it('replays the original effect, rejects conflicting retries and stale revisions, and enforces authorization', () => {
    const source = context();
    const request = operation(emptyState, 'initial');
    const initial = resultOrFail(applyReservation(emptyState, request, true, source, reserve(2)));
    const increased = resultOrFail(apply(source, { ...reference, kind: 'increase', quantity: 1 }, initial.state, 'increase'));
    expect(applyReservation(increased.state, request, true, source, reserve(2))).toEqual({
      ok: true, state: increased.state, receipt: initial.receipt, replayed: true
    });
    expect(applyReservation(increased.state, request, true, source, reserve(1))).toEqual({ ok: false, error: 'operationConflict' });
    expect(applyReservation(increased.state, { ...request, actorId: 'another' }, true, source, reserve(2))).toEqual({
      ok: false, error: 'operationConflict'
    });
    expect(applyReservation(increased.state, { ...request, id: 'stale' }, true, source, reserve(2))).toEqual({
      ok: false, error: 'stale'
    });
    expect(applyReservation(increased.state, request, false, source, reserve(2))).toEqual({ ok: false, error: 'denied' });
  });
});
