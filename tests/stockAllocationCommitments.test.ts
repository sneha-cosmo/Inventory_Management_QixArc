import { describe, expect, it } from 'vitest';
import {
  createStockManifest, manifestFingerprint,
  type StockItem, type StockMovementEntry, type StockPosition, type ValidatedLedgerContext
} from '../src/stock/model';
import { replayLedger } from '../src/stock/ledger';
import { projectWarehouseAllocation } from '../src/rules/stockAllocation/availability';
import {
  allocationIdFor, allocationPolicyKey, AllocationError, executeAllocation, readAllocationBalances,
  type AllocationChange, type AllocationDraft, type AllocationErrorCode, type AllocationOperation,
  type AllocationPosition, type AllocationResult, type AllocationState
} from '../src/rules/stockAllocation/contracts';
import {
  executeOptionASaleIssue, planCommitReservation, planConsumeCommitment, planDirectCommitment,
  planReleaseCommitment, type OptionASaleIssueRequest
} from '../src/rules/stockAllocation/commitments';

const item: StockItem = { id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const ledgerId = 'allocation-stock';
const manifest = createStockManifest(ledgerId, [item]);
const businessDate = '2026-12-05';
const at = '2026-12-05T10:00:00Z';
const openingState: AllocationState = { revision: 0, events: [], receipts: [] };
const primaryLine = { id: 'line-a', itemId: item.id, quantity: 50 };
const draft: AllocationDraft = { id: 'draft-a', status: 'open', lines: [primaryLine] };
const mainNew: AllocationPosition = { itemId: item.id, warehouseId: 'main', batchId: 'new' };
const mainOld: AllocationPosition = { ...mainNew, batchId: 'old' };
const context = { businessDate, warehouseIds: ['main', 'east'] };

function batch(batchId: string, quantity: number, overrides: Partial<StockPosition> = {}): StockPosition {
  return {
    itemId: item.id, location: { kind: 'warehouse', warehouseId: 'main' }, batchId, quantity,
    manufactureDate: batchId === 'old' ? '2026-01-01' : '2026-02-01', expiryDate: '2027-01-01',
    recalled: false, quarantined: false, ...overrides
  };
}

function physical(positions = [batch('old', 40), batch('new', 60)]): ValidatedLedgerContext {
  return replayLedger([{
    id: 'opening', ledgerId, sequence: 1, status: 'committed', kind: 'opening',
    manifestFingerprint: manifestFingerprint(manifest),
    operation: { id: 'opening', requestKey: 'opening' },
    metadata: { actorId: 'manager', reason: 'Test opening', reference: 'fixture', committedAt: at },
    entries: positions.map(({ quantity, ...position }) => ({ position, delta: quantity }))
  }], manifest);
}

function applyIssue(stock: ValidatedLedgerContext, entries: readonly StockMovementEntry[]): ValidatedLedgerContext {
  return replayLedger([...stock.history, {
    id: 'issue', ledgerId, sequence: stock.throughSequence + 1, status: 'committed', kind: 'issue',
    manifestFingerprint: stock.manifestFingerprint, operation: { id: 'issue', requestKey: 'issue' },
    metadata: { actorId: 'manager', reason: 'Test issue', reference: 'order-a', committedAt: at },
    entries
  }], stock.manifest);
}

function operation(id: string, expectedRevision: number): AllocationOperation {
  return { id, actorId: 'manager', expectedRevision, at };
}

function reservation(draftId: string, lineId: string, position: AllocationPosition, quantityUnits: number): AllocationChange {
  return {
    kind: 'reserve', allocationId: allocationIdFor(draftId, lineId, position),
    draftId, lineId, position, policyKey: allocationPolicyKey(item), quantityUnits
  };
}

function success(result: AllocationResult) {
  if (result.ok === false) throw Error('Expected allocation success: ' + result.error);
  return result;
}

function reserve(...changes: AllocationChange[]): AllocationState {
  return success(executeAllocation(openingState, operation('setup', 0), true, { kind: 'fixture' }, () => ({ changes }))).state;
}

function saleRequest(stock = physical()): OptionASaleIssueRequest {
  return { ...context, draft, stock, orderId: 'order-a', lines: [{ lineId: primaryLine.id, warehouseId: 'main' }] };
}

function assertError(result: AllocationResult, error: AllocationErrorCode) {
  expect(result).toEqual({ ok: false, error });
}

describe('commitment primitives', () => {
  it('partially converts a reservation without changing physical or available stock', () => {
    const stock = physical();
    const reserved = reservation(draft.id, primaryLine.id, mainNew, 30000);
    const before = readAllocationBalances([reserved]);
    const effect = planCommitReservation({
      ...context, draft, stock, lineId: primaryLine.id, allocationId: reserved.allocationId, quantity: 20
    }, before);
    const after = readAllocationBalances([reserved, ...effect.changes]);
    expect(effect.issue).toBeUndefined();
    expect(after[0]).toMatchObject({ reservedUnits: 10000, committedUnits: 20000 });
    expect(projectWarehouseAllocation(stock, item, 'main', businessDate, before).totals)
      .toMatchObject({ physicalUnits: 100000, availableUnits: 70000 });
    expect(projectWarehouseAllocation(stock, item, 'main', businessDate, after).totals)
      .toMatchObject({ physicalUnits: 100000, availableUnits: 70000 });
  });

  it('allows direct commitment only within unallocated demand and executable stock', () => {
    const stock = physical();
    const existing = reservation(draft.id, primaryLine.id, mainOld, 30000);
    const balances = readAllocationBalances([existing]);
    const request = { ...context, draft, stock, lineId: primaryLine.id, warehouseId: 'main', quantity: 15 };
    const effect = planDirectCommitment(request, balances);
    expect(effect.issue).toBeUndefined();
    expect(effect.changes).toMatchObject([
      { kind: 'directCommit', position: mainOld, quantityUnits: 10000 },
      { kind: 'directCommit', position: mainNew, quantityUnits: 5000 }
    ]);
    const after = readAllocationBalances([existing, ...effect.changes]);
    expect(() => planDirectCommitment({ ...request, quantity: 6 }, after))
      .toThrow(new AllocationError('invalidTransition'));
    expect(() => planDirectCommitment({ ...request, warehouseId: 'missing' }, balances))
      .toThrow(new AllocationError('invalidWarehouse'));
    expect(() => planDirectCommitment({ ...request, quantity: 0.0001 }, balances))
      .toThrow(new AllocationError('invalidPrecision'));
  });

  it('plans partial consumption at the exact held lot and leaves availability unchanged after issue', () => {
    const stock = physical();
    const reserved = reservation(draft.id, primaryLine.id, mainNew, 30000);
    const committed = { ...reserved, kind: 'commit' as const };
    const balances = readAllocationBalances([reserved, committed]);
    const effect = planConsumeCommitment({
      ...context, draft, stock, lineId: primaryLine.id, allocationId: reserved.allocationId, quantity: 10
    }, balances);
    const after = readAllocationBalances([reserved, committed, ...effect.changes]);
    expect(effect.issue).toMatchObject([{ position: { batchId: 'new', location: { warehouseId: 'main' } }, delta: -10 }]);
    const issued = applyIssue(stock, effect.issue ?? []);
    expect(after[0]).toMatchObject({ committedUnits: 20000, consumedUnits: 10000 });
    expect(projectWarehouseAllocation(issued, item, 'main', businessDate, after).totals)
      .toMatchObject({ physicalUnits: 90000, availableUnits: 70000 });
  });

  it('allows partial and full release after recall without issuing stock', () => {
    const stock = physical([batch('new', 60, { recalled: true })]);
    const reserved = reservation(draft.id, primaryLine.id, mainNew, 30000);
    const committed = { ...reserved, kind: 'commit' as const };
    const request = { ...context, draft, stock, lineId: primaryLine.id, allocationId: reserved.allocationId, quantity: 12 };
    const partial = planReleaseCommitment(request, readAllocationBalances([reserved, committed]));
    const released = [...partial.changes];
    const final = planReleaseCommitment({ ...request, quantity: 18 }, readAllocationBalances([reserved, committed, ...released]));
    expect(partial.issue).toBeUndefined();
    expect(final.issue).toBeUndefined();
    expect(readAllocationBalances([reserved, committed, ...released, ...final.changes])[0])
      .toMatchObject({ reservedUnits: 0, committedUnits: 0, releasedUnits: 30000, consumedUnits: 0 });
    expect(stock.positions[0].quantity).toBe(60);
  });

  it('rejects release above a balance, a missing line, and consumption against cancelled demand', () => {
    const stock = physical();
    const reserved = reservation(draft.id, primaryLine.id, mainNew, 30000);
    const committed = { ...reserved, kind: 'commit' as const };
    const balances = readAllocationBalances([reserved, committed]);
    const request = { ...context, draft, stock, lineId: primaryLine.id, allocationId: reserved.allocationId, quantity: 10 };
    expect(() => planReleaseCommitment({ ...request, quantity: 31 }, balances)).toThrow(new AllocationError('invalidTransition'));
    expect(() => planConsumeCommitment({ ...request, lineId: 'missing' }, balances)).toThrow(new AllocationError('invalidLine'));
    expect(() => planConsumeCommitment({ ...request, draft: { ...draft, status: 'cancelled' } }, balances))
      .toThrow(new AllocationError('invalidDraft'));
  });
});

describe('Option A sale issue plan', () => {
  it('consumes bound lots and only residual FIFO, leaving no active commitments or physical write', () => {
    const stock = physical();
    const allocations = reserve(
      reservation('other-draft', 'other-line', mainOld, 25000),
      reservation(draft.id, primaryLine.id, mainNew, 30000)
    );
    const result = success(executeOptionASaleIssue(allocations, operation('sale-a', 1), true, saleRequest(stock)));
    expect(result.receipt.effect.changes.map(change => [change.kind, change.position.batchId, change.quantityUnits])).toEqual([
      ['commit', 'new', 30000], ['consume', 'new', 30000],
      ['directCommit', 'old', 15000], ['consume', 'old', 15000],
      ['directCommit', 'new', 5000], ['consume', 'new', 5000]
    ]);
    expect(result.receipt.effect.issue).toMatchObject([
      { position: { batchId: 'new', location: { warehouseId: 'main' } }, delta: -35 },
      { position: { batchId: 'old', location: { warehouseId: 'main' } }, delta: -15 }
    ]);
    expect(readAllocationBalances(result.state.events)).toMatchObject([
      { draftId: 'other-draft', reservedUnits: 25000 },
      { draftId: draft.id, reservedUnits: 0, committedUnits: 0, consumedUnits: 35000 },
      { draftId: draft.id, reservedUnits: 0, committedUnits: 0, consumedUnits: 15000 }
    ]);
    expect(stock.positions.reduce((sum, position) => sum + position.quantity, 0)).toBe(100);
    expect(allocations.events).toHaveLength(2);
    const issued = applyIssue(stock, result.receipt.effect.issue ?? []);
    expect(projectWarehouseAllocation(issued, item, 'main', businessDate, readAllocationBalances(result.state.events)).totals)
      .toMatchObject({ physicalUnits: 50000, availableUnits: 25000, committedUnits: 0 });
  });

  it('requires full coverage across duplicate-item lines and reserves each shared physical unit only once', () => {
    const request = saleRequest(physical([batch('old', 10), batch('east', 25, { location: { kind: 'warehouse', warehouseId: 'east' } })]));
    const duplicateDraft = {
      ...draft, lines: [{ ...primaryLine, quantity: 6 }, { ...primaryLine, id: 'line-b', quantity: 6 }]
    };
    const bothInMain = [...request.lines, { lineId: 'line-b', warehouseId: 'main' }];
    assertError(executeOptionASaleIssue(openingState, operation('post', 0), true, {
      ...request, draft: duplicateDraft, lines: bothInMain
    }), 'insufficientStock');
    const separate = [...request.lines, { lineId: 'line-b', warehouseId: 'east' }];
    const result = success(executeOptionASaleIssue(openingState, operation('post', 0), true, {
      ...request, draft: duplicateDraft, lines: separate
    }));
    expect(result.receipt.effect.issue).toMatchObject([
      { position: { location: { warehouseId: 'main' } }, delta: -6 },
      { position: { location: { warehouseId: 'east' } }, delta: -6 }
    ]);
    expect(openingState.events).toHaveLength(0);
  });

  it.each([
    { recalled: true }, { quarantined: true }, { expiryDate: businessDate }, { manufactureDate: null }, { quantity: 29 }
  ])('rejects an unsafe bound lot without substituting residual stock (%j)', restriction => {
    const stock = physical([batch('old', 70), batch('new', 60, restriction)]);
    const held = reserve(reservation(draft.id, primaryLine.id, mainNew, 30000));
    assertError(executeOptionASaleIssue(held, operation('post', 1), true, saleRequest(stock)), 'allocationConflict');
    expect(held.events).toHaveLength(1);
  });

  it('blocks ambiguous unbatched FIFO instead of selecting a different position', () => {
    const stock = physical([
      batch('old', 30),
      batch('unbatched-a', 30, { batchId: null, expiryDate: '2027-02-01' }),
      batch('unbatched-b', 30, { batchId: null, expiryDate: '2027-03-01' })
    ]);
    assertError(executeOptionASaleIssue(openingState, operation('post', 0), true, saleRequest(stock)), 'allocationConflict');
  });

  it('rejects a bound-lot shortage after another claim and requires an explicit warehouse for unallocated demand', () => {
    const stock = physical([batch('old', 70), batch('new', 35)]);
    const held = reserve(
      reservation(draft.id, primaryLine.id, mainNew, 30000),
      reservation('other-draft', 'other-line', mainNew, 6000)
    );
    assertError(executeOptionASaleIssue(held, operation('post', 1), true, saleRequest(stock)), 'allocationConflict');
    assertError(executeOptionASaleIssue(openingState, operation('post', 0), true, { ...saleRequest(stock), lines: [] }),
      'invalidWarehouse');
  });

  it('replays the original result and rejects changed demand, unauthorized retries, and stale competing operations', () => {
    const request = saleRequest();
    const post = operation('post', 0);
    const initial = success(executeOptionASaleIssue(openingState, post, true, request));
    const replay = success(executeOptionASaleIssue(initial.state, post, true, {
      ...request, draft: { ...draft, status: 'posted' }
    }));
    expect(replay.replayed).toBe(true);
    expect(replay.receipt).toEqual(initial.receipt);
    expect(replay.state).toBe(initial.state);
    assertError(executeOptionASaleIssue(initial.state, post, true, {
      ...request, draft: { ...draft, lines: [{ ...primaryLine, quantity: 51 }] }
    }), 'operationConflict');
    assertError(executeOptionASaleIssue(initial.state, post, false, request), 'denied');
    assertError(executeOptionASaleIssue(initial.state, operation('competing', 0), true, request), 'stale');
  });

  it('rejects posting an already issued draft after its lines change or an order identity is reused', () => {
    const request = saleRequest();
    const initial = success(executeOptionASaleIssue(openingState, operation('post', 0), true, request));
    const replacedLine = { ...primaryLine, id: 'replacement' };
    assertError(executeOptionASaleIssue(initial.state, operation('post-again', 1), true, {
      ...request, orderId: 'another-id', draft: { ...draft, lines: [replacedLine] },
      lines: [{ lineId: replacedLine.id, warehouseId: 'main' }]
    }), 'invalidTransition');
    assertError(executeOptionASaleIssue(initial.state, operation('another-draft', 1), true, {
      ...request, draft: { ...draft, id: 'different-draft' }
    }), 'invalidTransition');
  });
});
