import { describe, expect, it } from 'vitest';
import {
  createStockManifest, manifestFingerprint,
  type StockItem, type StockMovement, type StockMovementPlan, type StockPolicyManifest, type StockPositionKey
} from '../src/stock/model';
import { replayLedger, validatePositions, validateProjectionConsistency, validateStockConservation } from '../src/stock/ledger';
import { planBatchRecall, planLinkedReversal, planRelocation, planStockIssue } from '../src/stock/movements';

const item: StockItem = { id: 'grain', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
const manifest = createStockManifest('replay-invariants', [item]);
const day = '2026-12-05';
const lot: StockPositionKey = { itemId: item.id, batchId: 'lot-a', location: { kind: 'warehouse', warehouseId: 'w1' },
  manufactureDate: '2026-01-01', expiryDate: '2027-01-01', recalled: false, quarantined: false };

// Fixture metadata only: no stock calculation, validation or production API replacement.
function movement(sequence: number, plan: StockMovementPlan, policy: StockPolicyManifest = manifest): StockMovement {
  return { ...plan, id: `m${sequence}`, ledgerId: policy.ledgerId, sequence, status: 'committed',
    manifestFingerprint: manifestFingerprint(policy), operation: { id: `op${sequence}`, requestKey: `req${sequence}` },
    metadata: { actorId: 'test-admin', reason: 'Synthetic invariant fixture', reference: `doc${sequence}`, committedAt: '2026-12-05T10:00:00Z' } };
}

describe('replay history invariants', () => {
  it('preserves explicit balances at every prefix of a receipt, issue, transit and reversal history', () => {
    const history: StockMovement[] = [movement(1, { kind: 'opening', entries: [{ position: lot, delta: 10 }] }),
      movement(2, { kind: 'receipt', entries: [{ position: lot, delta: 2.5 }] })];
    history.push(movement(3, planStockIssue(replayLedger(history, manifest), item.id, 'w1', 3, day)));
    history.push(movement(4, planRelocation(replayLedger(history, manifest), [{ ...lot, quantity: 4 }], { kind: 'transit', transferId: 't1' })));
    const transit = { ...lot, location: { kind: 'transit' as const, transferId: 't1' } };
    history.push(movement(5, planRelocation(replayLedger(history, manifest), [{ ...transit, quantity: 4 }], { kind: 'warehouse', warehouseId: 'w2' })));
    history.push(movement(6, planLinkedReversal(replayLedger(history, manifest), 'm3')));
    // Hand-calculated [w1, w2, transit] quantities; no selector is used as an oracle.
    const expected = [[0, 0, 0], [10, 0, 0], [12.5, 0, 0], [9.5, 0, 0], [5.5, 0, 4], [5.5, 4, 0], [8.5, 4, 0]];
    const inputBefore = structuredClone(history);
    for (let prefix = 0; prefix <= history.length; prefix++) {
      const context = replayLedger(history.slice(0, prefix), manifest);
      const totals = context.positions.reduce((sum, p) => {
        const index = p.location.kind === 'transit' ? 2 : p.location.warehouseId === 'w1' ? 0 : 1;
        sum[index] += p.quantity;
        return sum;
      }, [0, 0, 0]);
      expect(totals).toEqual(expected[prefix]);
      expect(context.throughSequence).toBe(prefix);
      expect(context.history).toEqual(history.slice(0, prefix));
      expect(context.batches).toHaveLength(prefix ? 1 : 0);
      if (prefix) expect(context.batches[0]).toEqual({ batchId: 'lot-a', itemId: item.id, manufactureDate: '2026-01-01',
        expiryDate: '2027-01-01', firstSequence: 1, recalled: false, recalledAtSequence: null });
      expect(() => validatePositions(context.positions, manifest.items)).not.toThrow();
      expect(() => validateProjectionConsistency(context, history.slice(0, prefix), manifest)).not.toThrow();
      for (const entry of history.slice(0, prefix)) expect(() => validateStockConservation(entry, manifest.items)).not.toThrow();
      const again = replayLedger(structuredClone(history.slice(0, prefix)), structuredClone(manifest));
      expect(again.positions).toEqual(context.positions);
      expect(again.batches).toEqual(context.batches);
    }
    expect(history).toEqual(inputBefore);
    expect(Object.isFrozen(history)).toBe(false);
  });

  it('retains historical lot identity through depletion, relocation and replenishment', () => {
    const history = [movement(1, { kind: 'opening', entries: [{ position: lot, delta: 2 }] }),
      movement(2, { kind: 'issue', entries: [{ position: lot, delta: -2 }] })];
    const empty = replayLedger(history, manifest);
    expect(empty.positions).toEqual([]);
    const replenished = replayLedger([...history, movement(3, { kind: 'receipt', entries: [{
      position: { ...lot, location: { kind: 'warehouse', warehouseId: 'w2' } }, delta: 0.125
    }] })], manifest);
    expect(replenished.positions).toEqual([{ ...lot, location: { kind: 'warehouse', warehouseId: 'w2' }, quantity: 0.125 }]);
    expect(replenished.batches).toEqual(empty.batches);
    for (const changed of [{ ...lot, manufactureDate: '2026-02-01' }, { ...lot, expiryDate: '2028-01-01' }]) {
      expect(() => replayLedger([...history, movement(3, { kind: 'receipt', entries: [{ position: changed, delta: 1 }] })], manifest))
        .toThrow(expect.objectContaining({ code: 'inconsistent_batch' }));
    }
  });

  it('recalls every warehouse and transit position and preserves recall through zero stock', () => {
    const keys: StockPositionKey[] = [lot, { ...lot, location: { kind: 'warehouse', warehouseId: 'w2' } },
      { ...lot, location: { kind: 'transit', transferId: 't1' } }];
    const history = [movement(1, { kind: 'opening', entries: keys.map((position, i) => ({ position, delta: i + 1 })) })];
    const before = replayLedger(history, manifest);
    history.push(movement(2, planBatchRecall(before, 'lot-a')));
    const recalled = replayLedger(history, manifest);
    expect(recalled.positions.map(p => p.quantity).sort()).toEqual([1, 2, 3]);
    expect(recalled.positions.every(p => p.recalled)).toBe(true);
    expect(before.positions.every(p => !p.recalled)).toBe(true);
    history.push(movement(3, { kind: 'issue', entries: keys.map((position, i) => ({ position: { ...position, recalled: true }, delta: -(i + 1) })) }));
    const empty = replayLedger(history, manifest);
    expect(empty.positions).toEqual([]);
    expect(empty.batches).toEqual([{ batchId: 'lot-a', itemId: item.id, manufactureDate: '2026-01-01', expiryDate: '2027-01-01',
      firstSequence: 1, recalled: true, recalledAtSequence: 2 }]);
    expect(() => replayLedger([...history, movement(4, { kind: 'receipt', entries: [{ position: lot, delta: 1 }] })], manifest))
      .toThrow(expect.objectContaining({ code: 'batch_recalled' }));
    expect(replayLedger([...history, movement(4, { kind: 'receipt', entries: [{ position: { ...lot, recalled: true }, delta: 1 }] })], manifest)
      .positions).toEqual([{ ...lot, recalled: true, quantity: 1 }]);
    const depletedFirst = [movement(1, { kind: 'opening', entries: [{ position: lot, delta: 1 }] }),
      movement(2, { kind: 'issue', entries: [{ position: lot, delta: -1 }] })];
    const recalledEmpty = replayLedger([...depletedFirst, movement(3, planBatchRecall(replayLedger(depletedFirst, manifest), 'lot-a'))], manifest);
    expect(recalledEmpty.positions).toEqual([]);
    expect(recalledEmpty.batches[0]).toMatchObject({ recalled: true, recalledAtSequence: 3, firstSequence: 1 });
  });

  it('does not restore sale eligibility after an earlier release has itself been reversed', () => {
    const held = { ...lot, quarantined: true };
    const history = [movement(1, { kind: 'opening', entries: [{ position: held, delta: 10 }] }),
      movement(2, { kind: 'reclassify', entries: [{ position: held, delta: -10 }, { position: lot, delta: 10 }] }),
      movement(3, { kind: 'issue', entries: [{ position: lot, delta: -4 }] }),
      movement(4, { kind: 'receipt', entries: [{ position: lot, delta: 4 }] })];
    history.push(movement(5, planLinkedReversal(replayLedger(history, manifest), 'm2')));
    const context = replayLedger(history, manifest);
    expect(context.positions).toEqual([{ ...held, quantity: 10 }]);
    expect(() => planLinkedReversal(context, 'm3')).toThrow(expect.objectContaining({ code: 'reversal_requires_review' }));
    expect(() => replayLedger([...history, movement(6, { kind: 'reversal', reversalOf: { movementId: 'm3' },
      entries: [{ position: lot, delta: 4 }] })], manifest)).toThrow(expect.objectContaining({ code: 'reversal_requires_review' }));
  });

  it.each(['movement', 'operation', 'request'] as const)('rejects duplicated %s identities at several history positions', identity => {
    const history = Array.from({ length: 5 }, (_, i) => movement(i + 1, { kind: i ? 'receipt' : 'opening', entries: [{ position: lot, delta: 1 }] }));
    for (const index of [1, 3, 4]) {
      const original = history[index];
      const duplicate = identity === 'movement' ? { ...original, id: history[0].id } :
        { ...original, operation: { ...original.operation, [identity === 'operation' ? 'id' : 'requestKey']:
          identity === 'operation' ? history[0].operation.id : history[0].operation.requestKey } };
      const invalid = history.map((m, i) => i === index ? duplicate : m);
      expect(() => replayLedger(invalid, manifest)).toThrow(expect.objectContaining({ code: identity === 'movement' ? 'duplicate_movement' : 'duplicate_operation' }));
    }
  });

  it.each(['missing', 'repeated', 'reordered'] as const)('rejects %s sequence order without sorting or repair', problem => {
    const history = [1, 2, 3, 4].map(sequence => movement(sequence, { kind: sequence === 1 ? 'opening' : 'receipt', entries: [{ position: lot, delta: 1 }] }));
    const invalid = problem === 'missing' ? [history[0], history[2], history[3]] : problem === 'reordered'
      ? [history[0], history[2], history[1], history[3]] : history.map((m, i) => i === 2 ? { ...m, sequence: 2 } : m);
    expect(() => replayLedger(invalid, manifest)).toThrow(expect.objectContaining({ code: 'invalid_sequence' }));
  });

  it('rejects a negative middle balance even when subsequent receipts would leave a positive total', () => {
    const valid = [movement(1, { kind: 'opening', entries: [{ position: lot, delta: 5 }] })];
    const context = replayLedger(valid, manifest);
    const contextBefore = JSON.stringify(context);
    const invalid = [...valid, movement(2, { kind: 'issue', entries: [{ position: lot, delta: -6 }] }),
      movement(3, { kind: 'receipt', entries: [{ position: lot, delta: 2 }] })];
    const inputBefore = structuredClone(invalid);
    expect(() => replayLedger(invalid, manifest)).toThrow(expect.objectContaining({ code: 'insufficient_stock' }));
    expect(invalid).toEqual(inputBefore);
    expect(Object.isFrozen(invalid[1].entries[0].position)).toBe(false);
    expect(JSON.stringify(context)).toBe(contextBefore);
    expect(context.positions).toEqual([{ ...lot, quantity: 5 }]);
  });

  it.each([0, 1, 2, 3, 4, 5, 6])('preserves every decimal prefix at precision %i without rounding', decimalPlaces => {
    const policy = createStockManifest('precision', [{ ...item, quantityPolicy: { kind: 'measurable', decimalPlaces } }]);
    const scale = 10 ** decimalPlaces;
    const history = [movement(1, { kind: 'opening', entries: [{ position: lot, delta: 10 / scale }] }, policy)];
    for (let i = 1; i <= 10; i++) history.push(movement(i + 1, { kind: 'issue', entries: [{ position: lot, delta: -1 / scale }] }, policy));
    for (let prefix = 1; prefix <= 11; prefix++) {
      const context = replayLedger(history.slice(0, prefix), policy);
      expect(context.positions).toEqual(prefix === 11 ? [] : [{ ...lot, quantity: (11 - prefix) / scale }]);
    }
    expect(() => replayLedger([movement(1, { kind: 'opening', entries: [{ position: lot, delta: 1 / (scale * 10) }] }, policy)], policy))
      .toThrow(expect.objectContaining({ code: 'quantity_precision' }));
  });

  it('accepts safe whole-number limits and rejects overflow, fractions and floating-point precision loss', () => {
    const policy = createStockManifest('whole', [{ ...item, unit: 'pcs', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } }]);
    const max = Number.MAX_SAFE_INTEGER;
    const first = movement(1, { kind: 'opening', entries: [{ position: lot, delta: max }] }, policy);
    expect(replayLedger([first], policy).positions[0].quantity).toBe(max);
    const reduced = movement(2, { kind: 'issue', entries: [{ position: lot, delta: -1 }] }, policy);
    expect(replayLedger([first, reduced], policy).positions[0].quantity).toBe(max - 1);
    expect(() => replayLedger([first, movement(2, { kind: 'receipt', entries: [{ position: lot, delta: 1 }] }, policy)], policy))
      .toThrow(expect.objectContaining({ code: 'quantity_overflow' }));
    expect(() => replayLedger([movement(1, { kind: 'opening', entries: [{ position: lot, delta: 0.5 }] }, policy)], policy))
      .toThrow(expect.objectContaining({ code: 'quantity_precision' }));
    expect(() => replayLedger([movement(1, { kind: 'opening', entries: [{ position: lot, delta: 0.1 + 0.2 }] })], manifest))
      .toThrow(expect.objectContaining({ code: 'quantity_precision' }));
  });

  it('rejects duplicate positions and nonconserved internal movements through the public validators', () => {
    expect(() => validatePositions([{ ...lot, quantity: 1 }, { ...lot, quantity: 2 }], manifest.items))
      .toThrow(expect.objectContaining({ code: 'duplicate_position' }));
    const invalid: StockMovementPlan = { kind: 'relocate', entries: [{ position: lot, delta: -2 },
      { position: { ...lot, location: { kind: 'transit', transferId: 't1' } }, delta: 3 }] };
    expect(() => validateStockConservation(invalid, manifest.items)).toThrow(expect.objectContaining({ code: 'stock_not_conserved' }));
  });
});
