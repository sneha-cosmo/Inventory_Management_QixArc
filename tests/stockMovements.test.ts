import { describe, expect, it } from 'vitest';
import type { StockItem, StockMovement, StockMovementPlan, StockPosition, StockProjection, ValidatedLedgerContext } from '../src/stock/model';
import { quantityUnits, createStockManifest, manifestFingerprint } from '../src/stock/model';
import { replayLedger } from '../src/stock/ledger';
import {
  allocateWarehouseStock, planIncomingStock, planLinkedReversal, planRelocation,
  planStockIssue, projectMovement, validateQuantity, validateStockConservation, planBatchRecall
} from '../src/stock/movements';

const item: StockItem = { id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const wholeItem: StockItem = { id: 'buttons', unit: 'pcs', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } };
const manifest = createStockManifest('ledger', [item]);
const day = '2026-12-05';
function p(batchId: string | null, quantity: number, overrides: Partial<StockPosition> = {}): StockPosition {
  return { itemId: item.id, batchId, quantity, location: { kind: 'warehouse', warehouseId: 'wh-1' },
    manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false, ...overrides };
}
const snapshot: StockProjection = { ledgerId: 'ledger', throughSequence: 0, positions: [
  p(null, 5), p('newer', 3, { manufactureDate: '2026-02-01' }), p('old-b', 1), p('old-a', 2),
  p('expired', 9, { expiryDate: day }), p('recalled', 9, { recalled: true }),
  p('quarantined', 9, { quarantined: true }), p('unknown', 9, { expiryDate: null }),
  p('wh2', 99, { location: { kind: 'warehouse', warehouseId: 'wh-2' } })
] };
function commit(plan: StockMovementPlan, sequence: number): StockMovement {
  return { ...plan, manifestFingerprint: manifestFingerprint(manifest), id: `m-${sequence}`, ledgerId: 'ledger', sequence, status: 'committed',
    operation: { id: `op-${sequence}`, requestKey: `r-${sequence}` },
    metadata: { actorId: 'admin', reason: 'Test', reference: 'doc', committedAt: '2026-12-05T09:00:00Z' } };
}


function fixtureContext(positions: readonly StockPosition[]): ValidatedLedgerContext {
  return replayLedger(positions.length ? [commit(planIncomingStock('opening', positions, replayLedger([], manifest)), 1)] : [], manifest);
}

describe('pure movement planning', () => {
  it('M2 normal issue planning rejects FIFO-blocked quantity even alongside known batches', () => {
    const context = fixtureContext([p('known', 10), p('unknown', 1, { manufactureDate: null })]);
    expect(() => planStockIssue(context, item.id, 'wh-1', 1, day)).toThrow(expect.objectContaining({ code: 'unknown_manufacture_date' }));
  });
  it('M5 validates relocation source allocations before same-destination cancellation', () => {
    const context = fixtureContext([p('lot', 1)]);
    const before = JSON.stringify(context);
    expect(() => planRelocation(context, [p('lot', 1), p('lot', 999, { location: { kind: 'warehouse', warehouseId: 'wh-2' } })],
      { kind: 'warehouse', warehouseId: 'wh-2' })).toThrow(expect.objectContaining({ code: 'same_location' }));
    expect(() => planRelocation(context, [p('lot', 1)], { kind: 'warehouse', warehouseId: 'wh-1' }))
      .toThrow(expect.objectContaining({ code: 'same_location' }));
    expect(() => planRelocation(context, [p('missing', 1)], { kind: 'warehouse', warehouseId: 'wh-2' }))
      .toThrow(expect.objectContaining({ code: 'missing_source' }));
    expect(() => planRelocation(context, [p('lot', 1), p('lot', 1)], { kind: 'warehouse', warehouseId: 'wh-2' }))
      .toThrow(expect.objectContaining({ code: 'duplicate_position' }));
    expect(JSON.stringify(context)).toBe(before);
  });
  it('M5 preserves all requested quantities in a valid multi-source relocation', () => {
    const positions = [p('lot', 2), p('lot', 3, { location: { kind: 'warehouse', warehouseId: 'wh-2' } })];
    const context = fixtureContext(positions);
    const plan = planRelocation(context, positions, { kind: 'transit', transferId: 't' });
    const result = replayLedger([...context.history, commit(plan, 2)], manifest);
    expect(result.positions).toEqual([p('lot', 5, { location: { kind: 'transit', transferId: 't' } })]);
  });
  it('H1 blocks sale reversal after reversing an earlier release, in planning and replay', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 10, { quarantined: true })], replayLedger([], manifest)), 1);
    const release = commit({ kind: 'reclassify', entries: [
      { position: p('lot', 10, { quarantined: true }), delta: -10 }, { position: p('lot', 10), delta: 10 }
    ] }, 2);
    const sale = commit(planStockIssue(replayLedger([opening, release], manifest), item.id, 'wh-1', 5, day), 3);
    const first = [opening, release, sale];
    const receipt = commit(planIncomingStock('receipt', [p('lot', 5)], replayLedger(first, manifest)), 4);
    const history = [...first, receipt];
    history.push(commit(planLinkedReversal(replayLedger(history, manifest), release.id), 5));
    const held = replayLedger(history, manifest);
    const before = JSON.stringify(held);
    expect(held.positions.every(x => x.quarantined)).toBe(true);
    expect(() => planLinkedReversal(held, sale.id)).toThrow(expect.objectContaining({ code: 'reversal_requires_review' }));
    const forged = commit({ kind: 'reversal', reversalOf: { movementId: sale.id }, entries: sale.entries.map(e => ({ position: e.position, delta: -e.delta })) }, 6);
    expect(() => replayLedger([...history, forged], manifest)).toThrow(expect.objectContaining({ code: 'reversal_requires_review' }));
    expect(JSON.stringify(held)).toBe(before);
  });
  it('H1 blocks restoring pre-recall eligibility but permits unrelated batch changes', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 5), p('unrelated', 2)], replayLedger([], manifest)), 1);
    const sale = commit(planStockIssue(replayLedger([opening], manifest), item.id, 'wh-1', 1, day), 2);
    const history = [opening, sale];
    const unrelated = commit(planBatchRecall(replayLedger(history, manifest), 'unrelated'), 3);
    expect(() => planLinkedReversal(replayLedger([...history, unrelated], manifest), sale.id)).not.toThrow();
    const recall = commit(planBatchRecall(replayLedger(history, manifest), 'lot'), 3);
    expect(() => planLinkedReversal(replayLedger([...history, recall], manifest), sale.id)).toThrow(expect.objectContaining({ code: 'reversal_requires_review' }));
  });
  it('H2 rejects unrestricted incoming stock in a recalled batch, including after depletion', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 5, { recalled: true })], replayLedger([], manifest)), 1);
    const recalled = replayLedger([opening], manifest);
    expect(() => planIncomingStock('receipt', [p('lot', 1)], recalled)).toThrow(expect.objectContaining({ code: 'batch_recalled' }));
    const disposal = commit({ kind: 'issue', entries: [{ position: p('lot', 5, { recalled: true }), delta: -5 }] }, 2);
    const depleted = replayLedger([opening, disposal], manifest);
    expect(depleted.positions).toEqual([]);
    expect(() => planIncomingStock('receipt', [p('lot', 1)], depleted)).toThrow(expect.objectContaining({ code: 'batch_recalled' }));
    const receipt = planIncomingStock('receipt', [p('lot', 1, { recalled: true })], depleted);
    expect(replayLedger([opening, disposal, commit(receipt, 3)], manifest).positions[0].recalled).toBe(true);
  });
  it('H2 records quantity-neutral recall across warehouses and transit with no release path', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 2), p('lot', 3, { location: { kind: 'warehouse', warehouseId: 'wh-2' } }),
      p('lot', 4, { location: { kind: 'transit', transferId: 't' } })], replayLedger([], manifest)), 1);
    const initial = replayLedger([opening], manifest);
    const recall = planBatchRecall(initial, 'lot');
    expect(recall.entries).toEqual([]);
    const history = [opening, commit(recall, 2)];
    const result = replayLedger(history, manifest);
    expect(result.positions.every(x => x.recalled)).toBe(true);
    expect(result.positions.reduce((sum, x) => sum + x.quantity, 0)).toBe(9);
    expect(initial.positions.every(x => !x.recalled)).toBe(true);
    expect(() => planBatchRecall(result, 'lot')).toThrow(expect.objectContaining({ code: 'already_recalled' }));
    expect(() => planLinkedReversal(result, 'm-2')).toThrow(expect.objectContaining({ code: 'recall_release_unsupported' }));
    expect(() => replayLedger([...history, commit({ kind: 'reclassify', entries: [
      { position: p('lot', 2, { recalled: true }), delta: -2 }, { position: p('lot', 2), delta: 2 }
    ] }, 3)], manifest)).toThrow(expect.objectContaining({ code: 'batch_recalled' }));
  });
  it('H2 can recall a depleted historical batch without inventing a quantity', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 2)], replayLedger([], manifest)), 1);
    const issue = commit(planStockIssue(replayLedger([opening], manifest), item.id, 'wh-1', 2, day), 2);
    const empty = replayLedger([opening, issue], manifest);
    const recall = commit(planBatchRecall(empty, 'lot'), 3);
    const result = replayLedger([opening, issue, recall], manifest);
    expect(result.positions).toEqual([]);
    expect(result.batches[0].recalled).toBe(true);
    expect(() => planIncomingStock('receipt', [p('lot', 1)], result)).toThrow(expect.objectContaining({ code: 'batch_recalled' }));
  });
  it('H2 preserves partial quarantine without converting it into a batch recall', () => {
    const context = fixtureContext([p('lot', 2), p('lot', 3, { quarantined: true })]);
    expect(context.batches[0].recalled).toBe(false);
    expect(planStockIssue(context, item.id, 'wh-1', 2, day).entries[0].delta).toBe(-2);
  });
  it('H2 rejects forged recall release, nonzero recall entries and unknown batch references', () => {
    const context = fixtureContext([p('lot', 2)]);
    expect(() => planBatchRecall(context, 'missing')).toThrow(expect.objectContaining({ code: 'unknown_batch' }));
    const recall = planBatchRecall(context, 'lot');
    for (const bad of [
      { ...recall, batchStatus: { ...recall.batchStatus!, status: 'released' } },
      { ...recall, entries: [{ position: p('lot', 1), delta: 1 }] }
    ]) expect(() => replayLedger([...context.history, commit(bad as StockMovementPlan, 2)], manifest)).toThrow(expect.objectContaining({ code: 'invalid_recall' }));
  });
  it('H3 incoming planners check depleted historical batch identity', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 5)], replayLedger([], manifest)), 1);
    const sale = commit(planStockIssue(replayLedger([opening], manifest), item.id, 'wh-1', 5, day), 2);
    const depleted = replayLedger([opening, sale], manifest);
    expect(() => planIncomingStock('receipt', [p('lot', 1, { expiryDate: '2028-01-01' })], depleted))
      .toThrow(expect.objectContaining({ code: 'inconsistent_batch' }));
  });
  it('uses oldest manufacture dates with deterministic ties before unbatched stock', () => {
    const allocation = allocateWarehouseStock(fixtureContext(snapshot.positions), item.id, 'wh-1', 8, day);
    expect(allocation.positions.map(x => [x.batchId, x.quantity])).toEqual([['old-a', 2], ['old-b', 1], ['newer', 3], [null, 2]]);
    const reversed = { ...snapshot, positions: [...snapshot.positions].reverse() };
    expect(allocateWarehouseStock(fixtureContext(reversed.positions), item.id, 'wh-1', 8, day)).toEqual(allocation);
  });
  it('requires an explicit warehouse and never borrows from another warehouse', () => {
    expect(() => planStockIssue(fixtureContext(snapshot.positions), item.id, '', 1, day)).toThrow('Select a warehouse');
    expect(() => planStockIssue(fixtureContext(snapshot.positions), item.id, 'wh-1', 12, day)).toThrow('insufficient');
    expect(() => planStockIssue(fixtureContext(snapshot.positions), item.id, 'missing', 1, day)).toThrow('insufficient');
  });
  it('does not sell expired, recalled, quarantined, unknown-expiry or transit stock', () => {
    const restricted = { ...snapshot, positions: snapshot.positions.filter(x => ['expired', 'recalled', 'quarantined', 'unknown'].includes(x.batchId ?? '')) };
    expect(() => planStockIssue(fixtureContext(restricted.positions), item.id, 'wh-1', 1, day)).toThrow('insufficient');
    expect(() => planStockIssue(fixtureContext([p('transit', 100, { location: { kind: 'transit', transferId: 't' } })]), item.id, 'wh-1', 1, day)).toThrow('insufficient');
  });
  it('blocks ambiguous batch FIFO with unknown manufacturing dates', () => {
    expect(() => planStockIssue(fixtureContext([p('unknown-date', 10, { manufactureDate: null })]), item.id, 'wh-1', 1, day)).toThrow('manufacturing');
  });
  it('consumes decimal quantities exactly and leaves the input unchanged', () => {
    const input = { ...snapshot, positions: [p('decimal', 0.3)] };
    const before = structuredClone(input);
    const plan = planStockIssue(fixtureContext(input.positions), item.id, 'wh-1', 0.1, day);
    expect(projectMovement(input.positions, plan, [item])[0].quantity).toBe(0.2);
    expect(input).toEqual(before);
    expect(Object.isFrozen(plan.entries[0].position.location)).toBe(true);
    expect(Object.isFrozen(input.positions[0])).toBe(false);
  });
  it.each([1.1, 0.01])('rejects fractional indivisible quantities %s', q => {
    expect(() => validateQuantity(q, wholeItem)).toThrow('precision');
  });
  it('uses the explicit item unit policy, not guesses from a unit label', () => {
    expect(validateQuantity(2, wholeItem)).toBe(2);
    expect(validateQuantity(1.125, item)).toBe(1125);
    expect(() => validateQuantity(1.0001, item)).toThrow('precision');
    expect(() => validateQuantity(1, { ...wholeItem, quantityPolicy: { kind: 'indivisible', decimalPlaces: 2 } })).toThrow();
  });
  it.each([NaN, Infinity, -1, 0, Number.MAX_SAFE_INTEGER])('rejects invalid/unsafe issue quantity %s', q => {
    expect(() => validateQuantity(q, item)).toThrow();
  });
  it('handles scientific notation and rejects floating point artifacts without rounding', () => {
    const fine = { ...item, quantityPolicy: { kind: 'measurable' as const, decimalPlaces: 6 } };
    expect(quantityUnits(1e-6, fine)).toBe(1);
    expect(() => quantityUnits(1e-7, fine)).toThrow('precision');
    expect(() => quantityUnits(0.1 + 0.2, item)).toThrow('precision');
  });
  it('plans incoming stock without changing current projections', () => {
    const plan = planIncomingStock('receipt', [p('new', 4)], fixtureContext(snapshot.positions));
    expect(plan.entries[0].delta).toBe(4);
    expect(snapshot.positions.length).toBe(9);
  });
  it('conserves item, batch and restriction identity during relocation', () => {
    const input = { ...snapshot, positions: [p('lot', 5)] };
    const plan = planRelocation(fixtureContext(input.positions), [p('lot', 2)], { kind: 'transit', transferId: 't' });
    const result = projectMovement(input.positions, plan, [item]);
    expect(result.reduce((sum, x) => sum + x.quantity, 0)).toBe(5);
    expect(result.find(x => x.location.kind === 'transit')?.quantity).toBe(2);
    expect(result.every(x => x.batchId === 'lot')).toBe(true);
    expect(() => validateStockConservation({ ...plan, entries: plan.entries.map((e, i) => i === 1 ? { ...e, delta: 3 } : e) }, [item])).toThrow('conserve');
  });
  it('rejects cross-item conservation tricks and relocation that changes a lot', () => {
    const a = p('lot', 1);
    const bad: StockMovementPlan = { kind: 'relocate', entries: [
      { position: a, delta: -1 }, { position: { ...a, itemId: wholeItem.id }, delta: 1 }
    ] };
    expect(() => validateStockConservation(bad, [item, wholeItem])).toThrow('conserve');
    expect(() => validateStockConservation({ ...bad, entries: [bad.entries[0], { position: { ...a, batchId: 'different' }, delta: 1 }] }, [item])).toThrow('conserve');
  });
  it('allows explicit unbatched-to-batch reclassification without changing total', () => {
    const unbatched = p(null, 4);
    const plan: StockMovementPlan = { kind: 'reclassify', entries: [
      { position: unbatched, delta: -4 }, { position: p('identified', 4), delta: 4 }
    ] };
    expect(projectMovement([unbatched], plan, [item])).toEqual([p('identified', 4)]);
  });
  it('rejects reclassification that secretly moves goods between locations', () => {
    expect(() => validateStockConservation({ kind: 'reclassify', entries: [
      { position: p('lot', 1), delta: -1 },
      { position: p('lot', 1, { location: { kind: 'warehouse', warehouseId: 'wh-2' } }), delta: 1 }
    ] }, [item])).toThrow('conserve');
  });
  it('plans a conserved round trip through transit while preserving restrictions', () => {
    const original = p('lot', 3, { quarantined: true });
    const initial = { ...snapshot, positions: [original] };
    const dispatch = planRelocation(fixtureContext(initial.positions), [{ ...original, quantity: 2 }], { kind: 'transit', transferId: 't' });
    const transit = { ...initial, positions: projectMovement(initial.positions, dispatch, [item]) };
    const inTransit = transit.positions.filter(x => x.location.kind === 'transit');
    const receipt = planRelocation(fixtureContext(transit.positions), inTransit, { kind: 'warehouse', warehouseId: 'wh-2' });
    const result = projectMovement(transit.positions, receipt, [item]);
    expect(result.every(x => x.quarantined)).toBe(true);
    expect(result.map(x => x.quantity).sort()).toEqual([1, 2]);
    expect(result.some(x => x.location.kind === 'transit')).toBe(false);
  });
  it('rejects duplicate positions, duplicate entries, insufficient relocation and no-op movements', () => {
    expect(() => planIncomingStock('receipt', [p('same', 1), p('same', 2)], replayLedger([], manifest))).toThrow('Duplicate');
    const entry = { position: p('same', 1), delta: 1 };
    expect(() => validateStockConservation({ kind: 'receipt', entries: [entry, entry] }, [item])).toThrow('Aggregate');
    expect(() => planRelocation(fixtureContext([p('a', 1)]), [p('a', 2)], { kind: 'warehouse', warehouseId: 'wh-2' })).toThrow('Insufficient');
    expect(() => planIncomingStock('receipt', [], replayLedger([], manifest))).toThrow('entries');
  });
  it('plans exact linked reversals and preserves the original history', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 5)], replayLedger([], manifest)), 1);
    const initial = replayLedger([opening], manifest);
    const sale = commit(planStockIssue(fixtureContext(initial.positions), item.id, 'wh-1', 2, day), 2);
    const history = [opening, sale];
    const before = structuredClone(history);
    const projection = replayLedger(history, manifest);
    const reversal = planLinkedReversal(projection, sale.id);
    expect(reversal.reversalOf?.movementId).toBe(sale.id);
    expect(replayLedger([...history, commit(reversal, 3)], manifest).positions[0].quantity).toBe(5);
    expect(history).toEqual(before);
  });
  it('rejects reversing consumed incoming stock, missing history and later eligibility changes', () => {
    const opening = commit(planIncomingStock('opening', [p('lot', 5)], replayLedger([], manifest)), 1);
    const sale = commit(planStockIssue(replayLedger([opening], manifest), item.id, 'wh-1', 2, day), 2);
    const history = [opening, sale];
    const projection = replayLedger(history, manifest);
    expect(() => planLinkedReversal(projection, opening.id)).toThrow('Insufficient');
    expect(() => planLinkedReversal({ ...projection, history: [] } as unknown as ValidatedLedgerContext, sale.id)).toThrow('replay-validated');
    const hold = commit({ kind: 'reclassify', entries: [
      { position: p('lot', 3), delta: -3 }, { position: p('lot', 3, { recalled: true }), delta: 3 }
    ] }, 3);
    const heldHistory = [...history, hold];
    expect(() => planLinkedReversal(replayLedger(heldHistory, manifest), sale.id)).toThrow('reclassification');
  });
});
