import { describe, expect, it } from 'vitest';
import { replayLedger, validateCheckpoint, validateCommittedMovement, validateProjectionConsistency, createCheckpoint } from '../src/stock/ledger';
import { createStockManifest, manifestFingerprint } from '../src/stock/model';
import type { StockItem, StockMovement, StockPositionKey, ValidatedLedgerContext } from '../src/stock/model';
import { planLinkedReversal, planStockIssue, projectMovement } from '../src/stock/movements';
import { selectPhysicalStock } from '../src/stock/selectors';

const item: StockItem = { id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const manifest = createStockManifest('ledger', [item]);
const position: StockPositionKey = {
  itemId: item.id, location: { kind: 'warehouse', warehouseId: 'wh-1' }, batchId: 'lot-1',
  manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false
};
function movement(sequence: number, delta: number, overrides: Partial<StockMovement> = {}): StockMovement {
  return {
    manifestFingerprint: manifestFingerprint(manifest), id: `m-${sequence}`, ledgerId: 'ledger', sequence, status: 'committed',
    operation: { id: `op-${sequence}`, requestKey: `request-${sequence}` },
    metadata: { actorId: 'admin', reason: 'Verified transaction', reference: `doc-${sequence}`, committedAt: '2026-12-05T08:00:00.000Z' },
    kind: sequence === 1 ? 'opening' : delta > 0 ? 'receipt' : 'issue', entries: [{ position, delta }], ...overrides
  };
}

describe('immutable stock ledger', () => {
  it('H3 retains batch identity through complete depletion and rejects date/item reuse', () => {
    const history = [movement(1, 10), movement(2, -10)];
    const depleted = replayLedger(history, manifest);
    expect(depleted.positions).toEqual([]);
    expect(depleted.batches[0]).toMatchObject({ batchId: position.batchId, itemId: item.id });
    const replenished = replayLedger([...history, movement(3, 2)], manifest);
    expect(replenished.positions[0].quantity).toBe(2);
    expect(replenished.batches).toEqual(depleted.batches);
    expect(() => replayLedger([...history, movement(3, 2, { entries: [{ position: { ...position, expiryDate: '2028-01-01' }, delta: 2 }] })], manifest))
      .toThrow(expect.objectContaining({ code: 'inconsistent_batch' }));
    const both = createStockManifest('ledger', [item, { ...item, id: 'other-item' }]);
    const withBoth = history.map(m => ({ ...m, manifestFingerprint: manifestFingerprint(both) }));
    const reused = movement(3, 2, { manifestFingerprint: manifestFingerprint(both), entries: [{ position: { ...position, itemId: 'other-item' }, delta: 2 }] });
    expect(() => replayLedger([...withBoth, reused], both)).toThrow(expect.objectContaining({ code: 'inconsistent_batch' }));
  });
  it('H3 checks checkpoint batch facts even when there are no positions', () => {
    const history = [movement(1, 2), movement(2, -2)];
    const checkpoint = createCheckpoint(replayLedger(history, manifest));
    expect(() => validateCheckpoint({ ...checkpoint, batches: [] }, history, manifest)).toThrow(expect.objectContaining({ code: 'checkpoint_mismatch' }));
  });
  it('M4 binds historical quantities to the unit, precision and policy version', () => {
    const history = [movement(1, 10)];
    for (const incompatible of [
      createStockManifest('ledger', [{ ...item, unit: 'tonnes' }]),
      createStockManifest('ledger', [{ ...item, quantityPolicy: { kind: 'measurable', decimalPlaces: 2 } }]),
      createStockManifest('ledger', [item], 2)
    ]) expect(() => replayLedger(history, incompatible)).toThrow(expect.objectContaining({ code: 'policy_mismatch' }));
    const context = replayLedger(history, manifest);
    expect(() => validateCheckpoint(createCheckpoint(context), history, createStockManifest('ledger', [{ ...item, unit: 'tonnes' }]))).toThrow();
    expect(() => selectPhysicalStock(context, { ...item, unit: 'tonnes' })).toThrow(expect.objectContaining({ code: 'policy_mismatch' }));
  });
  it('M4 checkpoints bind historical facts, not just ending balances', () => {
    const history = [movement(1, 10)];
    const checkpoint = createCheckpoint(replayLedger(history, manifest));
    const edited = [{ ...history[0], metadata: { ...history[0].metadata, reference: 'different-document' } }];
    expect(() => validateCheckpoint(checkpoint, edited, manifest)).toThrow(expect.objectContaining({ code: 'checkpoint_mismatch' }));
  });
  it('M3 rejects deserialized, cloned and mismatched contexts at the planning boundary', () => {
    const context = replayLedger([movement(1, 10)], manifest);
    for (const forged of [
      JSON.parse(JSON.stringify(context)),
      { ...context, positions: [{ ...context.positions[0], quantity: 20 }] },
      { ...context, history: [] }
    ]) {
      expect(() => planLinkedReversal(forged, 'm-1')).toThrow(expect.objectContaining({ code: 'invalid_context' }));
      expect(() => selectPhysicalStock(forged, item)).toThrow(expect.objectContaining({ code: 'invalid_context' }));
      expect(() => planStockIssue(forged, item.id, 'wh-1', 1, '2026-12-05')).toThrow(expect.objectContaining({ code: 'invalid_context' }));
    }
    expect(() => replayLedger(JSON.parse(JSON.stringify(context.history)), JSON.parse(JSON.stringify(context.manifest)))).not.toThrow();
  });
  it('M3 rejects negative/duplicate raw positions instead of allowing selector arithmetic', () => {
    const context = replayLedger([movement(1, 10)], manifest);
    for (const positions of [[context.positions[0], context.positions[0]], [{ ...context.positions[0], quantity: -5 }]]) {
      expect(() => selectPhysicalStock({ ...context, positions } as unknown as ValidatedLedgerContext, item))
        .toThrow(expect.objectContaining({ code: 'invalid_context' }));
    }
  });
  it('M3 detached simulations cannot validate a forged reversal', () => {
    expect(() => projectMovement([], { kind: 'reversal', reversalOf: { movementId: 'missing' }, entries: [{ position, delta: 10 }] }, [item]))
      .toThrow(expect.objectContaining({ code: 'unvalidated_reversal' }));
  });
  it('M3 validates a projection against its exact supplied history', () => {
    const context = replayLedger([movement(1, 20)], manifest);
    expect(() => validateProjectionConsistency(context, [movement(1, 10)], manifest)).toThrow(expect.objectContaining({ code: 'projection_mismatch' }));
  });
  it('M4/M3 detach policy, history and nested positions from caller mutation', () => {
    const policy = structuredClone(manifest), history = [structuredClone(movement(1, 10))];
    const context = replayLedger(history, policy);
    (policy.items[0] as { unit: string }).unit = 'tonnes';
    (history[0].entries[0] as { delta: number }).delta = 100;
    expect(context.manifest.items[0].unit).toBe('kg');
    expect(context.history[0].entries[0].delta).toBe(10);
    expect(Object.isFrozen(context.manifest.items[0].quantityPolicy)).toBe(true);
    expect(Object.isFrozen(context.history[0].metadata)).toBe(true);
    expect(selectPhysicalStock(context, item)).toBe(10);
  });
  it('replays deterministically without mutating or freezing caller history', () => {
    const history = [movement(1, 10.1), movement(2, -0.1)];
    const before = JSON.stringify(history);
    const a = replayLedger(history, manifest);
    expect(a).toEqual(replayLedger(history, manifest));
    expect(a.positions[0].quantity).toBe(10);
    expect(JSON.stringify(history)).toBe(before);
    expect(Object.isFrozen(history[0])).toBe(false);
    expect(Object.isFrozen(a.positions[0].location)).toBe(true);
    expect(() => { (a.positions[0] as { quantity: number }).quantity = 99; }).toThrow();
  });
  it('detaches validated movements from subsequent caller mutation', () => {
    const input = structuredClone(movement(1, 10));
    const validated = validateCommittedMovement(input, manifest);
    (input.entries[0] as { delta: number }).delta = 50;
    expect(validated.entries[0].delta).toBe(10);
    expect(Object.isFrozen(validated.entries)).toBe(true);
  });
  it('supports an empty ledger without creating opening stock', () => {
    expect(replayLedger([], manifest)).toMatchObject({ ledgerId: 'ledger', throughSequence: 0, positions: [] });
  });
  it('rejects duplicate movement IDs', () => {
    expect(() => replayLedger([movement(1, 10), movement(2, 2, { id: 'm-1' })], manifest)).toThrow('Duplicate movement');
  });
  it.each(['id', 'requestKey'] as const)('rejects duplicate operation %s even with another movement ID', field => {
    const second = movement(2, 2);
    const duplicate = { ...second, operation: { ...second.operation, [field]: movement(1, 10).operation[field] } };
    expect(() => replayLedger([movement(1, 10), duplicate], manifest)).toThrow('only once');
  });
  it.each([0, 3, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects invalid sequence %s', sequence => {
    expect(() => replayLedger([movement(1, 10), movement(sequence, -1)], manifest)).toThrow();
  });
  it('rejects reordered history rather than sorting it', () => {
    expect(() => replayLedger([movement(2, -1), movement(1, 10)], manifest)).toThrow('contiguous');
  });
  it.each([NaN, Infinity, 0, 0.0001])('rejects invalid movement quantity %s', quantity => {
    expect(() => replayLedger([movement(1, quantity)], manifest)).toThrow();
  });
  it('rejects negative balances and incorrect incoming signs', () => {
    expect(() => replayLedger([movement(1, 10), movement(2, -11)], manifest)).toThrow('Insufficient');
    expect(() => replayLedger([movement(1, -1)], manifest)).toThrow('increase');
  });
  it('rejects foreign ledgers, invalid metadata, uncommitted history and late openings', () => {
    expect(() => replayLedger([movement(1, 1, { ledgerId: 'other' })], manifest)).toThrow('different ledger');
    expect(() => validateCommittedMovement({ ...movement(1, 1), metadata: { ...movement(1, 1).metadata, committedAt: '2026-02-30T00:00:00Z' } }, manifest)).toThrow();
    expect(() => validateCommittedMovement({ ...movement(1, 1), status: 'planned' } as unknown as StockMovement, manifest)).toThrow('committed');
    expect(() => replayLedger([movement(1, 1), movement(2, 1), movement(3, 1, { kind: 'opening' })], manifest)).toThrow('Opening');
  });
  it('rejects unknown items, invalid dates and invalid location/restriction shapes', () => {
    for (const bad of [
      { ...position, itemId: 'absent' }, { ...position, expiryDate: '2026-02-30' },
      { ...position, location: { kind: 'warehouse', warehouseId: '' } }, { ...position, recalled: 'yes' }
    ]) {
      expect(() => validateCommittedMovement({ ...movement(1, 1), entries: [{ position: bad, delta: 1 }] } as unknown as StockMovement, manifest)).toThrow();
    }
  });
  it('validates exact checkpoint prefixes and the final projection', () => {
    const history = [movement(1, 10), movement(2, -2)];
    const prefix = replayLedger(history.slice(0, 1), manifest);
    expect(validateCheckpoint(createCheckpoint(prefix), history, manifest)).toEqual(prefix);
    expect(() => validateProjectionConsistency(replayLedger(history, manifest), history, manifest)).not.toThrow();
    expect(() => validateProjectionConsistency(prefix, history, manifest)).toThrow('complete');
  });
  it('rejects modified, foreign, future or unsupported checkpoints', () => {
    const history = [movement(1, 10)];
    const checkpoint = createCheckpoint(replayLedger(history, manifest));
    for (const bad of [
      { ...checkpoint, positions: [{ ...checkpoint.positions[0], quantity: 11 }] },
      { ...checkpoint, ledgerId: 'foreign' }, { ...checkpoint, throughSequence: 2 }, { ...checkpoint, schemaVersion: 2 }
    ]) expect(() => validateCheckpoint(bad as typeof checkpoint, history, manifest)).toThrow();
  });
  it('does not allow a valid checkpoint to hide a corrupt suffix', () => {
    const checkpoint = createCheckpoint(replayLedger([movement(1, 10)], manifest));
    expect(() => validateCheckpoint(checkpoint, [movement(1, 10), movement(3, -2)], manifest)).toThrow();
  });
  it('accepts an exact linked reversal once and rejects forged or repeated reversals', () => {
    const original = movement(2, -2);
    const reversal = movement(3, 2, { kind: 'reversal', reversalOf: { movementId: original.id } });
    expect(replayLedger([movement(1, 10), original, reversal], manifest).positions[0].quantity).toBe(10);
    expect(() => replayLedger([movement(1, 10), original, { ...reversal, entries: [{ position, delta: 3 }] }], manifest)).toThrow('exactly');
    expect(() => replayLedger([movement(1, 10), original, reversal, movement(4, 2, { kind: 'reversal', reversalOf: { movementId: original.id } })], manifest)).toThrow('already');
  });
  it('produces identical projections independent of entry ordering within a movement', () => {
    const input = movement(1, 1, { entries: [
      { position, delta: 1 }, { position: { ...position, batchId: 'other-lot' }, delta: 2 }
    ] });
    const first = replayLedger([input], manifest);
    const reordered = replayLedger([{ ...input, entries: [...input.entries].reverse() }], manifest);
    expect(first.positions).toEqual(reordered.positions);
    expect(first.throughSequence).toBe(reordered.throughSequence);
    expect(first.ledgerId).toBe(reordered.ledgerId);
    expect(first.history[0].entries).toEqual(input.entries);
  });
  it('replays repeated decimal movements exactly and removes depleted positions', () => {
    const history = [movement(1, 1)];
    for (let seq = 2; seq <= 11; seq++) history.push(movement(seq, -0.1));
    expect(replayLedger(history, manifest).positions).toEqual([]);
  });
  it('rejects inconsistent lot metadata even across warehouse allocations', () => {
    const conflicting = movement(2, 1, { entries: [{ position: {
      ...position, location: { kind: 'warehouse', warehouseId: 'wh-2' }, expiryDate: '2028-01-01'
    }, delta: 1 }] });
    expect(() => replayLedger([movement(1, 2), conflicting], manifest)).toThrow('retain its item and dates');
  });
  it('rejects malformed movement entries and unsafe combined totals', () => {
    expect(() => validateCommittedMovement({ ...movement(1, 1), entries: [null] } as unknown as StockMovement, manifest)).toThrow();
    const whole: StockItem = { ...item, quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } };
    expect(() => replayLedger([movement(1, 1, { manifestFingerprint: manifestFingerprint(createStockManifest('ledger', [whole])), entries: [
      { position, delta: Number.MAX_SAFE_INTEGER }, { position: { ...position, batchId: 'second' }, delta: 1 }
    ] })], createStockManifest('ledger', [whole]))).toThrow('precision');
  });
});
