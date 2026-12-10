import { describe, expect, it } from 'vitest';
import {
  createStockManifest, manifestFingerprint,
  type StockCheckpoint, type StockItem, type StockMovement, type StockMovementPlan, type StockPositionKey
} from '../src/stock/model';
import { createCheckpoint, replayLedger, validateCheckpoint, validateProjectionConsistency } from '../src/stock/ledger';
import { allocateWarehouseStock, planLinkedReversal, planStockIssue } from '../src/stock/movements';
import { selectPhysicalStock } from '../src/stock/selectors';

const item: StockItem = { id: 'grain', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const manifest = createStockManifest('checkpoint-invariants', [item]);
const lot: StockPositionKey = { itemId: item.id, batchId: 'batch', location: { kind: 'warehouse', warehouseId: 'w1' },
  manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false };
// Fixture metadata only; checkpoints and contexts are always built by public APIs.
function movement(sequence: number, plan: StockMovementPlan): StockMovement {
  return { ...plan, id: `m${sequence}`, ledgerId: manifest.ledgerId, sequence, status: 'committed',
    manifestFingerprint: manifestFingerprint(manifest), operation: { id: `op${sequence}`, requestKey: `req${sequence}` },
    metadata: { actorId: 'test-admin', reason: 'Checkpoint invariant fixture', reference: `doc${sequence}`, committedAt: '2026-12-05T10:00:00Z' } };
}
const history: readonly StockMovement[] = [
  movement(1, { kind: 'opening', entries: [{ position: lot, delta: 5 }] }),
  movement(2, { kind: 'issue', entries: [{ position: lot, delta: -2 }] }),
  movement(3, { kind: 'receipt', entries: [{ position: lot, delta: 1 }] }),
  movement(4, { kind: 'batch_recall', entries: [], batchStatus: { itemId: item.id, batchId: 'batch', status: 'recalled' } }),
  movement(5, { kind: 'issue', entries: [{ position: { ...lot, recalled: true }, delta: -4 }] })
];

describe('checkpoint and validated history invariants', () => {
  it.each([0, 1, 2, 3, 4, 5])('returns the exact checkpoint prefix at sequence %i, never the supplied history final projection', sequence => {
    const prefix = replayLedger(history.slice(0, sequence), manifest);
    const checkpoint = createCheckpoint(prefix);
    const validated = validateCheckpoint(checkpoint, history, manifest);
    const expectedQuantity = [0, 5, 3, 4, 4, 0][sequence];
    expect(validated.throughSequence).toBe(sequence);
    expect(validated.history).toEqual(history.slice(0, sequence));
    expect(validated.positions).toEqual(expectedQuantity ? [{ ...lot, recalled: sequence >= 4, quantity: expectedQuantity }] : []);
    expect(validated.batches).toEqual(sequence ? [{ batchId: 'batch', itemId: item.id, manufactureDate: '2026-01-01',
      expiryDate: '2027-01-01', firstSequence: 1, recalled: sequence >= 4, recalledAtSequence: sequence >= 4 ? 4 : null }] : []);
    expect(validated).not.toBe(prefix);
    if (sequence < history.length) {
      expect(validated.throughSequence).not.toBe(history.length);
      expect(() => validateProjectionConsistency(validated, history, manifest)).toThrow(expect.objectContaining({ code: 'projection_mismatch' }));
    } else expect(() => validateProjectionConsistency(validated, history, manifest)).not.toThrow();
    expect(checkpoint.throughSequence).toBe(sequence);
    expect(Object.isFrozen(validated.history)).toBe(true);
  });

  it('retains historical identity and recall in an empty final checkpoint', () => {
    const checkpoint = createCheckpoint(replayLedger(history, manifest));
    expect(checkpoint.positions).toEqual([]);
    expect(checkpoint.batches).toEqual([{ batchId: 'batch', itemId: item.id, manufactureDate: '2026-01-01',
      expiryDate: '2027-01-01', firstSequence: 1, recalled: true, recalledAtSequence: 4 }]);
    expect(() => validateCheckpoint({ ...checkpoint, batches: [] }, history, manifest))
      .toThrow(expect.objectContaining({ code: 'checkpoint_mismatch' }));
    expect(() => validateCheckpoint({ ...checkpoint, batches: [{ ...checkpoint.batches[0], recalled: false, recalledAtSequence: null }] }, history, manifest))
      .toThrow(expect.objectContaining({ code: 'checkpoint_mismatch' }));
  });

  it('validates a recall recorded only after a batch has already reached zero', () => {
    const depletedHistory = [history[0], movement(2, { kind: 'issue', entries: [{ position: lot, delta: -5 }] }),
      movement(3, { kind: 'batch_recall', entries: [], batchStatus: { itemId: item.id, batchId: 'batch', status: 'recalled' } })];
    const checkpoint = createCheckpoint(replayLedger(depletedHistory, manifest));
    const validated = validateCheckpoint(checkpoint, depletedHistory, manifest);
    expect(validated.positions).toEqual([]);
    expect(validated.batches[0]).toMatchObject({ batchId: 'batch', firstSequence: 1, recalled: true, recalledAtSequence: 3 });
  });

  it.each(['policy', 'history', 'batch-owner', 'batch-dates', 'batch-sequence', 'quantity', 'duplicate-position'] as const)
  ('rejects altered checkpoint %s while preserving both caller evidence and validated contexts', corruption => {
    const context = replayLedger(history.slice(0, 3), manifest);
    const checkpoint = createCheckpoint(context);
    const original = JSON.stringify({ context, checkpoint, history });
    let bad: StockCheckpoint;
    switch (corruption) {
      case 'policy': bad = { ...checkpoint, manifestFingerprint: `${checkpoint.manifestFingerprint}!` }; break;
      case 'history': bad = { ...checkpoint, historyFingerprint: `${checkpoint.historyFingerprint}!` }; break;
      case 'batch-owner': bad = { ...checkpoint, batches: [{ ...checkpoint.batches[0], itemId: 'other' }] }; break;
      case 'batch-dates': bad = { ...checkpoint, batches: [{ ...checkpoint.batches[0], expiryDate: '2028-01-01' }] }; break;
      case 'batch-sequence': bad = { ...checkpoint, batches: [{ ...checkpoint.batches[0], firstSequence: 3 }] }; break;
      case 'quantity': bad = { ...checkpoint, positions: [{ ...checkpoint.positions[0], quantity: 5 }] }; break;
      case 'duplicate-position': bad = { ...checkpoint, positions: [checkpoint.positions[0], checkpoint.positions[0]] }; break;
    }
    const badBefore = structuredClone(bad);
    expect(() => validateCheckpoint(bad, history, manifest)).toThrow(expect.objectContaining({ code: 'checkpoint_mismatch' }));
    expect(bad).toEqual(badBefore);
    expect(Object.isFrozen(bad)).toBe(false);
    expect(JSON.stringify({ context, checkpoint, history })).toBe(original);
  });

  it('rejects edited historical metadata despite identical final physical balances', () => {
    const checkpoint = createCheckpoint(replayLedger(history, manifest));
    const edited = history.map((m, i) => i === 1 ? { ...m, metadata: { ...m.metadata, reference: 'different-sale' } } : m);
    expect(replayLedger(edited, manifest).positions).toEqual([]);
    expect(() => validateCheckpoint(checkpoint, edited, manifest)).toThrow(expect.objectContaining({ code: 'checkpoint_mismatch' }));
  });

  it.each(['unit', 'precision', 'version'] as const)('rejects policy %s reinterpretation of history, even at zero balance', change => {
    const checkpoint = createCheckpoint(replayLedger(history, manifest));
    const altered = change === 'unit' ? createStockManifest(manifest.ledgerId, [{ ...item, unit: 'tonnes' }]) :
      change === 'precision' ? createStockManifest(manifest.ledgerId, [{ ...item, quantityPolicy: { kind: 'measurable', decimalPlaces: 2 } }]) :
        createStockManifest(manifest.ledgerId, [item], 2);
    expect(() => validateCheckpoint(checkpoint, history, altered)).toThrow(expect.objectContaining({ code: 'policy_mismatch' }));
  });

  it.each([
    { corruption: 'operation', code: 'duplicate_operation' },
    { corruption: 'request', code: 'duplicate_operation' },
    { corruption: 'reversal', code: 'invalid_reversal' },
    { corruption: 'sequence', code: 'invalid_sequence' }
  ])('does not let a valid prefix checkpoint conceal a suffix $corruption error', test => {
    const checkpoint = createCheckpoint(replayLedger(history.slice(0, 1), manifest));
    const changed = test.corruption === 'operation' ? { ...history[2], operation: { ...history[2].operation, id: history[0].operation.id } } :
      test.corruption === 'request' ? { ...history[2], operation: { ...history[2].operation, requestKey: history[0].operation.requestKey } } :
        test.corruption === 'sequence' ? { ...history[2], sequence: 4 } : movement(3, { kind: 'reversal', reversalOf: { movementId: 'm2' }, entries: [{ position: lot, delta: 1 }] });
    const invalid = history.map((m, i) => i === 2 ? changed : m);
    expect(() => validateCheckpoint(checkpoint, invalid, manifest)).toThrow(expect.objectContaining({ code: test.code }));
    expect(checkpoint.positions).toEqual([{ ...lot, quantity: 5 }]);
    expect(checkpoint.throughSequence).toBe(1);
  });

  it('replays JSON-round-tripped histories and manifests before accepting serialized checkpoints', () => {
    const inputHistory = JSON.parse(JSON.stringify(history)) as StockMovement[];
    const inputManifest = JSON.parse(JSON.stringify(manifest)) as typeof manifest;
    const context = replayLedger(inputHistory, inputManifest);
    const checkpoint = JSON.parse(JSON.stringify(createCheckpoint(context))) as StockCheckpoint;
    const validated = validateCheckpoint(checkpoint, inputHistory, inputManifest);
    expect(validated.positions).toEqual([]);
    expect(validated.batches[0]).toMatchObject({ batchId: 'batch', recalled: true, recalledAtSequence: 4 });
    expect(validated.history).toEqual(history);
    expect(validated.history).not.toBe(inputHistory);
    expect(Object.isFrozen(inputHistory[0])).toBe(false);
    expect(Object.isFrozen(checkpoint)).toBe(false);
  });

  it('rejects deserialized and spread contexts at every tested authoritative boundary', () => {
    const context = replayLedger(history.slice(0, 1), manifest);
    const deserialized = JSON.parse(JSON.stringify(context)) as typeof context;
    for (const fake of [deserialized, { ...context }, { ...context, history: [] }]) {
      expect(() => createCheckpoint(fake)).toThrow(expect.objectContaining({ code: 'invalid_context' }));
      expect(() => selectPhysicalStock(fake, item)).toThrow(expect.objectContaining({ code: 'invalid_context' }));
      expect(() => allocateWarehouseStock(fake, item.id, 'w1', 1, '2026-12-05')).toThrow(expect.objectContaining({ code: 'invalid_context' }));
      expect(() => planStockIssue(fake, item.id, 'w1', 1, '2026-12-05')).toThrow(expect.objectContaining({ code: 'invalid_context' }));
      expect(() => planLinkedReversal(fake, 'm1')).toThrow(expect.objectContaining({ code: 'invalid_context' }));
    }
    const rebuilt = replayLedger(deserialized.history, deserialized.manifest);
    expect(selectPhysicalStock(rebuilt, item)).toBe(5);
  });

  it('detaches and freezes nested context and checkpoint values without freezing callers', () => {
    const input = structuredClone(history.slice(0, 1));
    const policy = structuredClone(manifest);
    const context = replayLedger(input, policy);
    const checkpoint = createCheckpoint(context);
    const before = JSON.stringify({ context, checkpoint });
    expect(checkpoint.positions).not.toBe(context.positions);
    expect(checkpoint.positions[0].location).not.toBe(context.positions[0].location);
    expect(checkpoint.batches[0]).not.toBe(context.batches[0]);
    for (const value of [context, context.manifest, context.manifest.items[0].quantityPolicy,
      context.history[0].metadata, context.positions[0].location, context.batches[0],
      checkpoint, checkpoint.positions, checkpoint.positions[0].location, checkpoint.batches[0]]) {
      expect(Object.isFrozen(value)).toBe(true);
      expect(Reflect.set(value, 'tampered', true)).toBe(false);
    }
    expect(Reflect.set(checkpoint.positions[0], 'quantity', 999)).toBe(false);
    expect(Reflect.set(input[0].entries[0], 'delta', 999)).toBe(true);
    expect(Reflect.set(input[0].metadata, 'reference', 'changed')).toBe(true);
    expect(Reflect.set(policy.items[0], 'unit', 'tonnes')).toBe(true);
    expect(JSON.stringify({ context, checkpoint })).toBe(before);
    expect(selectPhysicalStock(context, item)).toBe(5);
  });
});
