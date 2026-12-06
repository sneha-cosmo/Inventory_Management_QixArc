import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStockManifest, immutableCopy, type ReconciliationSource, type StockPolicyManifest } from '../src/stock/model';
import { createReconciliationPreview } from '../src/stock/reconciliation';
import { createReconciliationReview, type ReconciliationEvidence } from '../src/stock/reconciliationReview';

// Explicit test policies, not policies inferred from the application's seed data.
const policies = createStockManifest('test-ledger', [
  { id: 'cotton', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } },
  { id: 'thread', unit: 'cones', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } },
  { id: 'buttons', unit: 'pcs', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } },
  { id: 'lace', unit: 'meters', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } },
  { id: 'denim', unit: 'meters', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } },
  { id: 'rivets', unit: 'pcs', quantityPolicy: { kind: 'indivisible', decimalPlaces: 0 } }
]);
function source(): ReconciliationSource {
  const quantities = [
    { id: 'cotton', unit: 'kg', total: 500, warehouses: [300, 200], batches: [350, 150] },
    { id: 'thread', unit: 'cones', total: 80, warehouses: [48, 32], batches: [30, 50] },
    { id: 'buttons', unit: 'pcs', total: 2000, warehouses: [1200, 800], batches: [1200, 800] },
    { id: 'lace', unit: 'meters', total: 450, warehouses: [270, 180], batches: [] },
    { id: 'denim', unit: 'meters', total: 120, warehouses: [72, 48], batches: [] },
    { id: 'rivets', unit: 'pcs', total: 8000, warehouses: [4800, 3200], batches: [] }
  ];
  return { workspaceId: 'test-copy', revision: 7,
    items: quantities.map(q => ({ id: q.id, unit: q.unit, currentStock: q.total })),
    warehouses: [{ id: 'wh-1' }, { id: 'wh-2' }],
    stockLevels: quantities.flatMap(q => q.warehouses.map((quantity, i) => ({ itemId: q.id, warehouseId: `wh-${i + 1}`, quantity }))),
    batches: quantities.flatMap(q => q.batches.map((quantity, i) => ({ id: `${q.id}-${i}`, batchNumber: `${q.id}-${i}`,
      itemId: q.id, warehouseId: `wh-${i + 1}`, quantity, manufactureDate: '2026-01-01', expiryDate: '2027-01-01' }))) };
}
const unavailable: ReconciliationEvidence = { transfers: null, adjustments: null };
const transfer = { id: 't1', itemId: 'lace', sourceWarehouseId: 'wh-1', destWarehouseId: 'wh-2',
  quantity: 100, date: '2026-02-01', status: 'transit' };
const adjustment = { id: 'a1', itemId: 'cotton', warehouseId: 'wh-1', quantity: -15,
  date: '2026-02-01', type: 'damage', disposition: 'Quarantined', reason: 'Inspect material' };
afterEach(() => vi.unstubAllGlobals());

describe('isolated reconciliation review', () => {
  it('preserves every core finding and independently checks six-item comparisons', () => {
    const input = source();
    const review = createReconciliationReview(input, policies, unavailable);
    expect(review.corePreview).toEqual(createReconciliationPreview(input, policies.items));
    expect(review.corePreview.comparisons.filter(c => c.warehouseId === null).map(c =>
      [c.itemId, c.itemQuantity, c.warehouseQuantity, c.batchQuantity, c.unbatchedQuantity])).toEqual([
      ['buttons', 2000, 2000, 2000, null], ['cotton', 500, 500, 500, null],
      ['denim', 120, 120, 0, null], ['lace', 450, 450, 0, null],
      ['rivets', 8000, 8000, 0, null], ['thread', 80, 80, 80, null]
    ]);
    expect(review.corePreview.issues.filter(i => i.code === 'warehouse_batch_coverage')).toHaveLength(10);
    expect(review.corePreview.issues.filter(i => i.code === 'missing_batch_records').map(i => i.itemId)).toEqual(['denim', 'lace', 'rivets']);
    expect(review.corePreview.comparisons.find(c => c.itemId === 'cotton' && c.warehouseId === 'wh-1'))
      .toMatchObject({ warehouseQuantity: 300, batchQuantity: 350, unbatchedQuantity: null });
    expect(review.requestedProposals).toEqual([]);
  });
  it('continues identity and date checks without policy and retains raw quantities', () => {
    const input = source();
    const malformed = { ...input, warehouses: [], batches: input.batches.map(b => ({ ...b, expiryDate: '' })) };
    const review = createReconciliationReview(malformed, null, { transfers: [transfer], adjustments: [adjustment] });
    expect(review.policyManifest).toBeNull();
    expect(review.source.items[0].currentStock).toBe(500);
    expect(review.corePreview.comparisons.every(c => c.itemQuantity === null && c.warehouseQuantity === null && c.batchQuantity === null)).toBe(true);
    expect(review.corePreview.issues.map(i => i.code)).toEqual(expect.arrayContaining(['missing_unit_policy', 'missing_warehouse', 'unknown_expiry']));
    expect(review.evidence.every(r => r.issues.some(i => i.code === 'unverified_quantity_policy'))).toBe(true);
    expect(review.evidence[0]).toMatchObject({ recordedQuantity: 100, verifiedPositionQuantity: null });
  });
  it('uses only supplied item policies without dropping checks on other items', () => {
    const review = createReconciliationReview(source(), createStockManifest('test-ledger', [policies.items.find(i => i.id === 'cotton')!]), unavailable);
    expect(review.corePreview.comparisons.find(c => c.itemId === 'cotton')).toMatchObject({ itemQuantity: 500, warehouseQuantity: 500 });
    expect(review.corePreview.comparisons.find(c => c.itemId === 'thread')).toMatchObject({ itemQuantity: null, warehouseQuantity: null });
    expect(review.unresolvedItemIds).toContain('thread');
  });
  it('keeps transit and overlapping quarantine evidence separate from physical stock', () => {
    const input = source();
    const evidence = { transfers: [transfer], adjustments: [{ ...adjustment, recalled: true, expired: true }] };
    const before = structuredClone({ input, evidence });
    const review = createReconciliationReview(input, policies, evidence);
    expect(review.evidence.map(r => r.recordedQuantity)).toEqual([100, -15]);
    expect(review.evidence.map(r => r.verifiedPositionQuantity)).toEqual([null, null]);
    expect(review.evidence[1].issues.map(i => i.code)).toContain('quarantine_position_unknown');
    expect(review.corePreview.comparisons.find(c => c.itemId === 'lace')).toMatchObject({ itemQuantity: 450, warehouseQuantity: 450 });
    expect(review.corePreview.comparisons.find(c => c.itemId === 'cotton')).toMatchObject({ itemQuantity: 500, warehouseQuantity: 500 });
    expect({ input, evidence }).toEqual(before);
    expect(review.corePreview.coverage.notAssessed).toContain('quarantine_and_recall_event_history');
  });
  it.each(['pending', 'transit', 'received', 'cancelled'])('does not interpret %s transfer documents as posted movements', status => {
    const review = createReconciliationReview(source(), policies, { transfers: [{ ...transfer, status }], adjustments: [] });
    expect(review.evidence[0].verifiedPositionQuantity).toBeNull();
    expect(review.evidence[0].issues.map(i => i.code)).toContain('unverified_transfer_position');
    expect(review.evidence[0].issues.map(i => i.code)).not.toContain('invalid_transfer_status');
  });
  it.each(['Quarantined', 'Scrapped', 'Returned to Supplier', 'Sold at Discount', 'Repaired'])('retains %s adjustment evidence without restoring stock', disposition => {
    const review = createReconciliationReview(source(), policies, { transfers: [], adjustments: [{ ...adjustment, disposition }] });
    expect(review.evidence[0]).toMatchObject({ raw: { disposition }, recordedQuantity: -15, verifiedPositionQuantity: null });
    expect(review.evidence[0].issues.map(i => i.code)).not.toContain('invalid_adjustment_disposition');
    expect(review.corePreview.comparisons.find(c => c.itemId === 'cotton')!.itemQuantity).toBe(500);
  });
  it('preserves missing, ambiguous and duplicate references and every evidence owner', () => {
    const input = source();
    const review = createReconciliationReview({ ...input, items: [...input.items, input.items[0]],
      warehouses: [...input.warehouses, input.warehouses[0]] }, policies, {
      transfers: [transfer, { ...transfer, itemId: 'missing', destWarehouseId: 'unknown' }],
      adjustments: [adjustment, { ...adjustment, itemId: 'buttons' }]
    });
    expect(review.evidence).toHaveLength(4);
    expect(review.evidence.every(r => r.issues.some(i => i.code === 'duplicate_evidence_id'))).toBe(true);
    expect(review.evidence[1].issues.map(i => i.code)).toEqual(expect.arrayContaining(['unresolved_evidence_item', 'unresolved_evidence_warehouse']));
    expect(review.evidence[2].issues.map(i => i.code)).toContain('unverified_quantity_policy');
    expect(review.unresolvedItemIds).toEqual(expect.arrayContaining(['cotton', 'buttons', 'lace', 'missing']));
    expect(review.corePreview.issues.map(i => i.code)).toEqual(expect.arrayContaining(['duplicate_item', 'duplicate_warehouse']));
  });
  it('retains safe malformed individual evidence, including unknown quantities, by index', () => {
    const records = [null, 7, 'broken', ['transit'], {}, { ...transfer, id: '', itemId: '', quantity: undefined }, { ...transfer, quantity: NaN }];
    const review = createReconciliationReview(source(), policies, { transfers: records, adjustments: [] });
    expect(review.evidence.map(r => r.raw)).toEqual(records);
    expect(review.evidence.map(r => r.sourceIndex)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(review.evidence.every(r => r.issues.length > 0 && r.verifiedPositionQuantity === null)).toBe(true);
    expect(review.unresolvedWorkspaceIssues.some(i => i.code === 'malformed_evidence')).toBe(true);
    expect(review.unresolvedItemIds).not.toContain('');
    expect(review.unresolvedWorkspaceIssues).toContainEqual(expect.objectContaining({ itemId: '', sourceIndex: 5 }));
  });
  it.each([0, -1, Infinity, NaN, 0.0001, '2', null])('flags invalid transfer quantity %s without replacing it', quantity => {
    const review = createReconciliationReview(source(), policies, { transfers: [{ ...transfer, quantity }], adjustments: [] });
    expect(review.evidence[0].recordedQuantity).toBe(quantity);
    expect(review.evidence[0].issues.map(i => i.code)).toContain('invalid_evidence_quantity');
  });
  it('validates decimals and indivisible units without conversions or rounded quantities', () => {
    const review = createReconciliationReview(source(), policies, { transfers: [
      { ...transfer, id: 'decimal', quantity: 0.125 },
      { ...transfer, id: 'whole', itemId: 'buttons', quantity: 0.5 }
    ], adjustments: [{ ...adjustment, quantity: -0.125 }] });
    expect(review.evidence[0].issues.map(i => i.code)).not.toContain('invalid_evidence_quantity');
    expect(review.evidence[1].issues.map(i => i.code)).toContain('invalid_evidence_quantity');
    expect(review.evidence[2].recordedQuantity).toBe(-0.125);
  });
  it('does not validate precision under a mismatching base unit', () => {
    const input = source();
    const review = createReconciliationReview({ ...input, items: input.items.map(i => i.id === 'lace' ? { ...i, unit: 'kg' } : i) }, policies,
      { transfers: [{ ...transfer, quantity: 0.00001 }], adjustments: [] });
    expect(review.corePreview.issues.map(i => i.code)).toContain('unit_mismatch');
    expect(review.evidence[0].issues.map(i => i.code)).toContain('unverified_quantity_policy');
  });
  it('flags same-warehouse transfers, unknown dates and non-string statuses without coercion', () => {
    const review = createReconciliationReview(source(), policies, { transfers: [{ ...transfer, destWarehouseId: 'wh-1', date: '', status: ['transit'] }],
      adjustments: [{ ...adjustment, type: ['damage'], disposition: ['Quarantined'] }] });
    expect(review.evidence[0].issues.map(i => i.code)).toEqual(expect.arrayContaining(['ambiguous_transfer_location', 'unknown_evidence_date', 'invalid_transfer_status']));
    expect(review.evidence[1].issues.map(i => i.code)).toEqual(expect.arrayContaining(['invalid_adjustment_type', 'invalid_adjustment_disposition']));
  });
  it('does not confuse absent evidence, empty collections or missing batches with verified zero positions', () => {
    for (const evidence of [unavailable, { transfers: [], adjustments: [] }]) {
      const review = createReconciliationReview(source(), policies, evidence);
      expect(review.issues.filter(i => i.code === 'unverified_evidence_coverage')).toHaveLength(2);
      expect(review.corePreview.comparisons.every(c => c.unbatchedQuantity === null)).toBe(true);
      expect(review.corePreview.migrationReady).toBe(false);
    }
  });
  it.each([null, [], { transfers: [] }, { transfers: {}, adjustments: [] }])('rejects an invalid overall evidence container %j', evidence => {
    expect(() => createReconciliationReview(source(), policies, evidence as unknown as ReconciliationEvidence)).toThrow();
  });
  it('rejects invalid overall source and manifest structures without defaulting policy version', () => {
    expect(() => createReconciliationReview({ ...source(), batches: null } as unknown as ReconciliationSource, policies, unavailable)).toThrow('arrays of source records');
    expect(() => createReconciliationReview({ ...source(), revision: -1 }, policies, unavailable)).toThrow('revision');
    for (const policy of [undefined, { ...policies, version: undefined }, { ...policies, items: null }, { ...policies, schemaVersion: 2 }]) {
      expect(() => createReconciliationReview(source(), policy as StockPolicyManifest, unavailable)).toThrow();
    }
  });
  it('rejects unsafe evidence without executing accessors or silently dropping hidden data', () => {
    let reads = 0;
    const getter = Object.defineProperty({}, 'quantity', { enumerable: true, get() { reads++; return 3; } });
    const hidden = Object.defineProperty({}, 'quantity', { value: 3 });
    const cycle: Record<string, unknown> = {}; cycle.self = cycle;
    const sparse = new Array(2);
    for (const raw of [getter, hidden, cycle, sparse, new Date('2026-01-01'), { run: () => 1 }, { [Symbol('x')]: 1 }]) {
      expect(() => createReconciliationReview(source(), policies, { transfers: [raw], adjustments: [] })).toThrow();
    }
    expect(reads).toBe(0);
  });
  it('returns repeatable deeply frozen detached outputs and accepts frozen input', () => {
    const input = source();
    const evidence = { transfers: [{ ...transfer, details: { note: 'original' } }], adjustments: [adjustment] };
    const before = structuredClone({ input, evidence });
    const review = createReconciliationReview(input, policies, evidence);
    expect(createReconciliationReview(immutableCopy(input), policies, immutableCopy(evidence))).toEqual(review);
    expect({ input, evidence }).toEqual(before);
    expect(Object.isFrozen(input.items)).toBe(false);
    evidence.transfers[0].details.note = 'changed';
    expect(review.evidence[0].raw).toMatchObject({ details: { note: 'original' } });
    expect(Object.isFrozen((review.evidence[0].raw as { details: object }).details)).toBe(true);
    expect(Object.isFrozen(review.source.items[0])).toBe(true);
    expect(() => { (review.source.items[0] as { currentStock: number }).currentStock = 1; }).toThrow();
  });
  it('does not access browser storage or mutate historical evidence', () => {
    const storage = new Proxy({}, { get() { throw new Error('Storage access forbidden'); } });
    vi.stubGlobal('indexedDB', storage); vi.stubGlobal('localStorage', storage);
    const input = immutableCopy(source());
    const evidence = immutableCopy({ transfers: [transfer], adjustments: [adjustment] });
    const before = structuredClone({ input, evidence });
    createReconciliationReview(input, policies, evidence);
    expect({ input, evidence }).toEqual(before);
  });

  it.each(['', ' ', '\t', ' cotton', 'cotton '])('classifies invalid item ID %j at workspace level without rewriting evidence or core findings', id => {
    const input = source();
    const data = { ...input, items: [...input.items, { id, unit: 'kg', currentStock: 1 }] };
    const proposals = [{ target: 'item' as const, itemId: id, warehouseId: null, batchId: null, proposedQuantity: 1, reason: 'Investigate' }];
    const review = createReconciliationReview(data, policies, { transfers: [{ ...transfer, itemId: id }], adjustments: [] }, proposals);
    expect(review.corePreview).toEqual(createReconciliationPreview(data, policies.items));
    expect(review.corePreview.unresolvedItemIds).toContain(id);
    expect(review.unresolvedItemIds).not.toContain(id);
    expect(review.unresolvedWorkspaceIssues).toEqual(expect.arrayContaining([
      expect.objectContaining({ itemId: id, evidenceKind: 'transfer', sourceIndex: 0 }),
      expect.objectContaining({ itemId: id, proposalIndex: 0 })
    ]));
    expect(review.evidence[0].raw).toMatchObject({ itemId: id });
    expect(review.requestedProposals[0].itemId).toBe(id);
  });
  it('retains syntactically valid missing IDs as unresolved item references', () => {
    const review = createReconciliationReview(source(), policies, { transfers: [{ ...transfer, itemId: 'missing-item' }], adjustments: [] });
    expect(review.unresolvedItemIds).toContain('missing-item');
    expect(review.unresolvedWorkspaceIssues.some(i => i.itemId === 'missing-item')).toBe(false);
  });
  it('also preserves invalid warehouse, batch and document identities as workspace findings', () => {
    const input = source();
    const review = createReconciliationReview({ ...input, batches: input.batches.map(b => ({ ...b, id: ' ' })) }, policies,
      { transfers: [{ ...transfer, id: ' t1', destWarehouseId: 'wh-2 ' }], adjustments: [] });
    expect(review.unresolvedWorkspaceIssues.map(i => i.code)).toEqual(expect.arrayContaining([
      'invalid_batch_id', 'invalid_evidence_id', 'unresolved_evidence_warehouse'
    ]));
    expect(review.evidence[0].raw).toMatchObject({ id: ' t1', destWarehouseId: 'wh-2 ' });
    expect(review.unresolvedItemIds).toContain('lace');
  });
  it.each([1n, Symbol('value'), () => 1])('rejects unsupported primitive or executable evidence without coercion: %s', raw => {
    expect(() => createReconciliationReview(source(), policies, { transfers: [raw], adjustments: [] }))
      .toThrow(expect.objectContaining({ code: 'invalid_review_input' }));
  });
  it('preserves supported primitives, including undefined, nonfinite numbers and signed zero', () => {
    const primitives = [null, undefined, true, false, 'text', 0, -0, NaN, Infinity, -Infinity];
    const review = createReconciliationReview(source(), policies, { transfers: primitives, adjustments: [] });
    expect(review.evidence.map(row => row.raw)).toEqual(primitives);
    expect(Object.is(review.evidence[6].raw, -0)).toBe(true);
    expect(review.evidence).toHaveLength(10);
  });
  it('rejects Array subclasses, custom array prototypes and own methods without calling overrides', () => {
    let calls = 0;
    class CustomArray extends Array { map() { calls++; return []; } }
    const custom = Object.setPrototypeOf([], { map() { calls++; return []; } });
    const ownMethod = Object.assign([], { map() { calls++; return []; } });
    for (const raw of [new CustomArray(), custom, ownMethod]) {
      expect(() => createReconciliationReview(source(), policies, { transfers: [raw], adjustments: [] })).toThrow();
    }
    expect(calls).toBe(0);
  });
  it('documents that apparently ordinary Proxies can pass and reflection traps execute', () => {
    const traps: string[] = [];
    const proxy = new Proxy({ ...transfer }, {
      getPrototypeOf(target) { traps.push('prototype'); return Reflect.getPrototypeOf(target); },
      ownKeys(target) { traps.push('keys'); return Reflect.ownKeys(target); },
      getOwnPropertyDescriptor(target, key) { traps.push('descriptor'); return Reflect.getOwnPropertyDescriptor(target, key); },
      get() { throw new Error('Caller value getters must not be used after snapshotting'); }
    });
    const review = createReconciliationReview(source(), policies, { transfers: [proxy], adjustments: [] });
    expect(traps).toEqual(expect.arrayContaining(['prototype', 'keys', 'descriptor']));
    expect(review.evidence[0].raw).toEqual(transfer);
    expect(Object.isFrozen(review.evidence[0].raw)).toBe(true);
  });
  it('normalizes revoked and throwing Proxy inspection failures without claiming Proxy detection', () => {
    const revoked = Proxy.revocable({}, {}); revoked.revoke();
    const thrown = Proxy.revocable({}, {}); thrown.revoke();
    for (const raw of [revoked.proxy, new Proxy({}, { ownKeys() { throw thrown.proxy; } })]) {
      expect(() => createReconciliationReview(source(), policies, { transfers: [raw], adjustments: [] }))
        .toThrow(expect.objectContaining({ code: 'invalid_review_input', message: expect.stringContaining('could not be inspected') }));
    }
  });
  it('expands shared references deterministically, preserves null-prototype records and rejects ancestor cycles', () => {
    const shared = Object.assign(Object.create(null), { note: 'same', quantity: undefined });
    const evidence = { transfers: [{ ...transfer, first: shared, second: shared }], adjustments: [] };
    const review = createReconciliationReview(source(), policies, evidence);
    const raw = review.evidence[0].raw as { first: object; second: object };
    expect(raw.first).toEqual(raw.second);
    expect(raw.first).not.toBe(raw.second);
    expect(raw.first).not.toBe(shared);
    expect(createReconciliationReview(source(), policies, evidence)).toEqual(review);
    const cyclic: Record<string, unknown> = {}; cyclic.back = cyclic;
    expect(() => createReconciliationReview(source(), policies, { transfers: [cyclic], adjustments: [] })).toThrow('Cyclic');
  });
  it.each([0, 1, 2, 3, 4, 5, 6])('checks evidence precision at %s decimal places without rounding', decimalPlaces => {
    const policy = createStockManifest('precision', [{ id: 'cotton', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces } }]);
    const exact = Number(`1e-${decimalPlaces}`);
    const tooPrecise = Number(`1e-${decimalPlaces + 1}`);
    const review = createReconciliationReview(source(), policy, { transfers: [
      { ...transfer, id: 'exact', itemId: 'cotton', quantity: exact },
      { ...transfer, id: 'excess', itemId: 'cotton', quantity: tooPrecise }
    ], adjustments: [{ ...adjustment, quantity: -exact }] });
    expect(review.evidence[0].issues.some(i => i.code === 'invalid_evidence_quantity')).toBe(false);
    expect(review.evidence[1].issues.some(i => i.code === 'invalid_evidence_quantity')).toBe(true);
    expect(review.evidence[2].recordedQuantity).toBe(-exact);
  });
  it('accepts safe integer evidence and rejects overflow and indivisible fractions without replacing them', () => {
    const quantities = [Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER + 1, 0.5];
    const review = createReconciliationReview(source(), policies, { transfers: quantities.map((quantity, i) => ({ ...transfer, id: `t${i}`, itemId: 'buttons', quantity })), adjustments: [] });
    expect(review.evidence.map(row => row.issues.some(i => i.code === 'invalid_evidence_quantity'))).toEqual([false, true, true]);
    expect(review.evidence.map(row => row.recordedQuantity)).toEqual(quantities);
  });
  it('checks scaled safe-integer boundaries for six-place quantities', () => {
    const policy = createStockManifest('precision', [{ id: 'cotton', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 6 } }]);
    // Decimal strings scale to 9007199254740990 and 9007199254740992 minor units.
    const quantities = [9_007_199_254.74099, 9_007_199_254.740992];
    const review = createReconciliationReview(source(), policy, { transfers: quantities.map((quantity, i) =>
      ({ ...transfer, id: `s${i}`, itemId: 'cotton', quantity })), adjustments: [] });
    expect(review.evidence.map(row => row.issues.some(i => i.code === 'invalid_evidence_quantity'))).toEqual([false, true]);
  });
  it('rejects the whole result if review expansion exceeds limits, leaving evidence and earlier reviews intact', () => {
    const input = source();
    const earlier = createReconciliationReview(input, policies, unavailable);
    const before = structuredClone(earlier);
    const evidence = { transfers: [{ ...transfer, note: 'x'.repeat(2_100_000) }], adjustments: [] };
    expect(() => createReconciliationReview(input, policies, evidence)).toThrow(expect.objectContaining({ code: 'review_input_limit' }));
    expect(evidence.transfers[0].note).toHaveLength(2_100_000);
    expect(earlier).toEqual(before);
  });
});
