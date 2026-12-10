import { describe, expect, it } from 'vitest';
import { createStockManifest, immutableCopy, type ProposedStockCorrection, type ReconciliationSource } from '../src/stock/model';
import { createReconciliationPreview } from '../src/stock/reconciliation';
import { createReconciliationReview, isReconciliationReviewStale, type ReconciliationEvidence, type ReconciliationReview } from '../src/stock/reconciliationReview';

function fixture() {
  const source: ReconciliationSource = { workspaceId: 'test-copy', revision: 4,
    items: [{ id: 'fabric', unit: 'kg', currentStock: 500 }], warehouses: [{ id: 'wh-1' }, { id: 'wh-2' }],
    stockLevels: [{ itemId: 'fabric', warehouseId: 'wh-1', quantity: 300 }, { itemId: 'fabric', warehouseId: 'wh-2', quantity: 200 }],
    batches: [350, 150].map((quantity, i) => ({ id: `b${i}`, batchNumber: `LOT-${i}`, itemId: 'fabric',
      warehouseId: `wh-${i + 1}`, quantity, manufactureDate: '2026-01-01', expiryDate: '2027-01-01' })) };
  const policy = createStockManifest('test-ledger', [{ id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } }], 2);
  const evidence = { transfers: [{ id: 't1', itemId: 'fabric', sourceWarehouseId: 'wh-1', destWarehouseId: 'wh-2',
    quantity: 20, status: 'transit', date: '2026-03-01' }], adjustments: [{ id: 'a1', itemId: 'fabric', warehouseId: 'wh-1',
    quantity: -15, type: 'damage', disposition: 'Quarantined', date: '2026-03-01' }] };
  const proposals: ProposedStockCorrection[] = [350, 150].map((proposedQuantity, i) => ({ target: 'warehouse',
    itemId: 'fabric', warehouseId: `wh-${i + 1}`, batchId: null, proposedQuantity, reason: 'Caller supplied candidate, not a verified count' }));
  return { source, policy, evidence, proposals };
}

describe('reconciliation review previews and freshness', () => {
  it('assesses explicit coordinated candidates through the core without replacing original discrepancies', () => {
    const { source, policy, evidence, proposals } = fixture();
    const before = structuredClone({ source, policy, evidence, proposals });
    const review = createReconciliationReview(source, policy, evidence, proposals);
    expect(review.corePreview).toEqual(createReconciliationPreview(source, policy.items, proposals));
    expect(review.proposalAssessment).toBe('consistent_with_assessed_records');
    expect(review.corePreview.proposedCorrections.map(p => [p.currentQuantity, p.proposedQuantity, p.delta])).toEqual([[300, 350, 50], [200, 150, -50]]);
    expect(review.corePreview.issues.map(i => i.code)).toEqual(['warehouse_batch_coverage', 'warehouse_batch_coverage']);
    expect(review.corePreview.proposedComparisons[0]).toMatchObject({ itemQuantity: 500, warehouseQuantity: 500, batchQuantity: 500 });
    expect(review.issues.map(i => i.code)).toContain('quarantine_position_unknown');
    expect(review.unresolvedItemIds).toEqual(['fabric']);
    expect({ source, policy, evidence, proposals }).toEqual(before);
    expect(review.corePreview.approvalImplemented).toBe(false);
    expect(review.corePreview.migrationReady).toBe(false);
  });
  it('never generates candidate corrections from discrepancies', () => {
    const { source, policy, evidence } = fixture();
    const review = createReconciliationReview(source, policy, evidence);
    expect(review.requestedProposals).toEqual([]);
    expect(review.corePreview.proposedCorrections).toEqual([]);
    expect(review.proposalAssessment).toBe('not_requested');
    expect(review.corePreview.issues).toHaveLength(2);
  });
  it('retains all candidates and blocks their combined assessment when policy is absent', () => {
    const { source, evidence, proposals } = fixture();
    const review = createReconciliationReview(source, null, evidence, proposals);
    expect(review.requestedProposals).toEqual(proposals);
    expect(review.proposalAssessment).toBe('blocked');
    expect(review.issues.filter(i => i.code === 'proposal_policy_missing').map(i => i.proposalIndex)).toEqual([0, 1]);
    // The untouched core analyzed source only; the envelope explains unassessed requests.
    expect(review.corePreview.proposalAssessment).toBe('not_requested');
    expect(review.corePreview.proposedCorrections).toEqual([]);
    expect(review.corePreview.comparisons.every(c => c.itemQuantity === null)).toBe(true);
  });
  it('does not silently drop a policy-blocked candidate or assess only the remaining subset', () => {
    const { source, policy, evidence, proposals } = fixture();
    const unknown: ProposedStockCorrection = { target: 'item', itemId: 'other', warehouseId: null, batchId: null,
      proposedQuantity: 0.123456, reason: 'Needs policy verification' };
    const review = createReconciliationReview({ ...source, items: [...source.items, { id: 'other', unit: 'meters', currentStock: 5 }] }, policy, evidence, [...proposals, unknown]);
    expect(review.requestedProposals).toEqual([...proposals, unknown]);
    expect(review.proposalAssessment).toBe('blocked');
    expect(review.issues.filter(i => i.proposalIndex !== null).map(i => [i.code, i.proposalIndex])).toEqual([
      ['proposal_set_deferred', 0], ['proposal_set_deferred', 1], ['proposal_policy_missing', 2]
    ]);
    expect(review.corePreview.proposedComparisons).toEqual([]);
    expect(review.unresolvedItemIds).toContain('other');
  });
  it.each([-1, NaN, Infinity, 0.0001])('retains a semantically invalid proposed quantity %s with explicit blocking', proposedQuantity => {
    const { source, policy, evidence, proposals } = fixture();
    const candidates = [{ ...proposals[0], proposedQuantity }, proposals[1]];
    const review = createReconciliationReview(source, policy, evidence, candidates);
    expect(review.proposalAssessment).toBe('blocked');
    expect(review.requestedProposals).toEqual(candidates);
    expect(review.issues.filter(i => i.code === 'proposal_set_invalid')).toHaveLength(2);
    expect(review.corePreview.proposedCorrections).toEqual([]);
    expect(review.corePreview.issues).toHaveLength(2);
  });
  it('preserves duplicate targets and missing reasons as rejected requests, not applied corrections', () => {
    const { source, policy, evidence, proposals } = fixture();
    for (const candidates of [[proposals[0], proposals[0]], [{ ...proposals[0], reason: '' }]]) {
      const review = createReconciliationReview(source, policy, evidence, candidates);
      expect(review.requestedProposals).toEqual(candidates);
      expect(review.proposalAssessment).toBe('blocked');
      expect(review.issues.some(i => i.code === 'proposal_set_invalid')).toBe(true);
    }
  });
  it('rejects structurally incomplete proposal inputs even when policy is missing', () => {
    const { source, evidence } = fixture();
    for (const candidates of [null, {}, [null], [{}], [{ target: 'item', itemId: 'fabric', proposedQuantity: '1' }]]) {
      expect(() => createReconciliationReview(source, null, evidence, candidates as ProposedStockCorrection[])).toThrow('complete correction records');
    }
  });
  it('preserves core unknown-before, wrong-ownership and missing-warehouse blockers', () => {
    const { source, policy, evidence } = fixture();
    for (const warehouseId of ['wh-2', 'missing']) {
      const candidate: ProposedStockCorrection = { target: 'batch', itemId: 'fabric', warehouseId, batchId: 'b0', proposedQuantity: 350, reason: 'Investigate ownership' };
      const review = createReconciliationReview(source, policy, evidence, [candidate]);
      expect(review.corePreview.proposedCorrections[0]).toMatchObject({ currentQuantity: null, delta: null });
      expect(review.corePreview.proposalIssues.map(i => i.code)).toContain('proposal_batch_identity');
      expect(review.proposalAssessment).toBe('blocked');
      expect(review.requestedProposals).toEqual([candidate]);
    }
  });
  it('retains a core quantity-consistency rejection of an otherwise valid candidate', () => {
    const { source, policy, evidence, proposals } = fixture();
    const review = createReconciliationReview(source, policy, evidence, [proposals[0]]);
    expect(review.proposalAssessment).toBe('blocked');
    expect(review.corePreview.proposedComparisons[0].warehouseQuantity).toBe(550);
    expect(review.corePreview.proposalIssues.map(i => i.code)).toContain('item_warehouse_mismatch');
  });
  it('is fresh for equivalent cloned inputs, object key reordering and frozen data', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    const clone = structuredClone(f);
    expect(isReconciliationReviewStale(review, clone.source, clone.policy, clone.evidence, clone.proposals)).toBe(false);
    const reordered = Object.fromEntries(Object.entries(f.source).reverse()) as unknown as ReconciliationSource;
    expect(isReconciliationReviewStale(review, reordered, immutableCopy(f.policy), immutableCopy(f.evidence), immutableCopy(f.proposals))).toBe(false);
  });
  it.each(['workspace', 'revision', 'item', 'warehouse', 'balance', 'batch', 'batchDate', 'recall'] as const)(
    'detects %s source changes, including same-revision changes', field => {
      const f = fixture();
      const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
      const changes: Record<typeof field, ReconciliationSource> = {
        workspace: { ...f.source, workspaceId: 'other' }, revision: { ...f.source, revision: 5 },
        item: { ...f.source, items: [{ ...f.source.items[0], currentStock: 501 }] },
        warehouse: { ...f.source, warehouses: [{ id: 'other' }, f.source.warehouses[1]] },
        balance: { ...f.source, stockLevels: f.source.stockLevels.map((s, i) => ({ ...s, quantity: i ? 199 : 301 })) },
        batch: { ...f.source, batches: f.source.batches.map((b, i) => ({ ...b, quantity: i ? 149 : 351 })) },
        batchDate: { ...f.source, batches: f.source.batches.map(b => ({ ...b, expiryDate: '' })) },
        recall: { ...f.source, batches: f.source.batches.map(b => ({ ...b, recalled: true })) }
      };
      expect(isReconciliationReviewStale(review, changes[field], f.policy, f.evidence, f.proposals)).toBe(true);
    });
  it.each(['version', 'ledger', 'precision', 'unit', 'missing'] as const)('detects changed %s policy information without converting stock', field => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    const changes = {
      version: { ...f.policy, version: 3 }, ledger: { ...f.policy, ledgerId: 'other' },
      precision: createStockManifest('test-ledger', [{ ...f.policy.items[0], quantityPolicy: { kind: 'measurable', decimalPlaces: 6 } }], 2),
      unit: createStockManifest('test-ledger', [{ ...f.policy.items[0], unit: 'meters' }], 2), missing: null
    };
    expect(isReconciliationReviewStale(review, f.source, changes[field], f.evidence, f.proposals)).toBe(true);
  });
  it.each(['transferQuantity', 'transferStatus', 'adjustmentQuantity', 'disposition', 'malformedRow', 'coverage'] as const)(
    'detects %s evidence changes without a source revision change', field => {
      const f = fixture();
      const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
      const changes: Record<typeof field, ReconciliationEvidence> = {
        transferQuantity: { ...f.evidence, transfers: [{ ...f.evidence.transfers[0], quantity: 21 }] },
        transferStatus: { ...f.evidence, transfers: [{ ...f.evidence.transfers[0], status: 'received' }] },
        adjustmentQuantity: { ...f.evidence, adjustments: [{ ...f.evidence.adjustments[0], quantity: -14 }] },
        disposition: { ...f.evidence, adjustments: [{ ...f.evidence.adjustments[0], disposition: 'Repaired' }] },
        malformedRow: { ...f.evidence, adjustments: [...f.evidence.adjustments, null] },
        coverage: { ...f.evidence, transfers: null }
      };
      expect(isReconciliationReviewStale(review, f.source, f.policy, changes[field], f.proposals)).toBe(true);
    });
  it.each(['quantity', 'reason', 'target', 'order', 'removed'] as const)('detects changed proposal %s', field => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    const changes: Record<typeof field, ProposedStockCorrection[]> = {
      quantity: [{ ...f.proposals[0], proposedQuantity: 351 }, f.proposals[1]],
      reason: [{ ...f.proposals[0], reason: 'Different evidence' }, f.proposals[1]],
      target: [{ ...f.proposals[0], warehouseId: 'missing' }, f.proposals[1]],
      order: [...f.proposals].reverse(), removed: []
    };
    expect(isReconciliationReviewStale(review, f.source, f.policy, f.evidence, changes[field])).toBe(true);
  });
  it('distinguishes unavailable from empty evidence and tracks extra evidence fields', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, { transfers: null, adjustments: null });
    expect(isReconciliationReviewStale(review, f.source, f.policy, { transfers: [], adjustments: null })).toBe(true);
    const complete = createReconciliationReview(f.source, f.policy, f.evidence);
    expect(isReconciliationReviewStale(complete, f.source, f.policy, { ...f.evidence,
      transfers: [{ ...f.evidence.transfers[0], notes: 'New supporting information' }] })).toBe(true);
  });
  it('keeps proposals and prior reviews immutable after caller edits and failed validation', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    const snapshot = structuredClone(review);
    f.proposals[0] = { ...f.proposals[0], proposedQuantity: 999 };
    f.evidence.transfers[0].quantity = 99;
    expect(review).toEqual(snapshot);
    expect(Object.isFrozen(review.requestedProposals[0])).toBe(true);
    expect(() => { (review.requestedProposals[0] as { proposedQuantity: number }).proposedQuantity = 1; }).toThrow();
    expect(() => createReconciliationReview(f.source, { ...f.policy, version: 0 }, f.evidence)).toThrow();
    expect(() => isReconciliationReviewStale(review, f.source, f.policy, {} as ReconciliationEvidence)).toThrow();
    expect(review).toEqual(snapshot);
  });
  it('does not interpret freshness or consistent quantities as authorization or migration readiness', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence, f.proposals);
    expect(isReconciliationReviewStale(review, f.source, f.policy, f.evidence, f.proposals)).toBe(false);
    expect(review.corePreview.approvalImplemented).toBe(false);
    expect(review.corePreview.migrationReady).toBe(false);
    expect(review.corePreview.migrationAssessment).toBe('not_assessed');
    expect(review.corePreview.coverage.notAssessed).toEqual(expect.arrayContaining(['physical_count_evidence', 'persisted_revision_atomicity', 'opening_movement_authorization']));
  });

  it.each(['batches', 'items', 'stockLevels', 'warehouses', 'revision', 'row'] as const)(
    'rejects invalid current %s consistently during creation and freshness checks', field => {
      const f = fixture();
      const review = createReconciliationReview(f.source, f.policy, f.evidence);
      const changes = { batches: { batches: null }, items: { items: undefined }, stockLevels: { stockLevels: {} },
        warehouses: { warehouses: null }, revision: { revision: -1 }, row: { batches: [null] } };
      const source = { ...f.source, ...changes[field] } as unknown as ReconciliationSource;
      const errorCode = (operation: () => unknown) => { try { operation(); return 'did-not-throw'; } catch (e) { return (e as { code: string }).code; } };
      const creation = errorCode(() => createReconciliationReview(source, f.policy, f.evidence));
      expect(creation).not.toBe('did-not-throw');
      expect(errorCode(() => isReconciliationReviewStale(review, source, f.policy, f.evidence))).toBe(creation);
    });
  it.each(['fingerprint', 'corePreview', 'source', 'evidence', 'issues', 'requestedProposals', 'unresolvedItemIds'])(
    'rejects a malformed supplied review %s instead of reporting fresh or stale', field => {
      const f = fixture();
      const review = createReconciliationReview(f.source, f.policy, f.evidence);
      const malformed = { ...review, [field]: null } as unknown as ReconciliationReview;
      expect(() => isReconciliationReviewStale(malformed, f.source, f.policy, f.evidence)).toThrow();
    });
  it('validates nested supplied-review structure, including fields not used for comparison', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    for (const patch of [
      { evidence: [{ ...review.evidence[0], sourceIndex: -1 }] },
      { corePreview: { ...review.corePreview, comparisons: [{}] } },
      { corePreview: { ...review.corePreview, sourceRevision: -1 } },
      { issues: [{ ...review.issues[0], proposalIndex: '0' }] }
    ]) expect(() => isReconciliationReviewStale({ ...review, ...patch } as unknown as ReconciliationReview, f.source, f.policy, f.evidence)).toThrow();
  });
  it('rejects accessors and executable objects anywhere in the supplied review without calling ordinary getters', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    let calls = 0;
    const getter = Object.defineProperty({}, 'note', { enumerable: true, get() { calls++; return 'bad'; } });
    class CustomArray extends Array { map() { calls++; return []; } }
    for (const extra of [getter, new CustomArray(), 1n, Symbol('x'), () => 1]) {
      expect(() => isReconciliationReviewStale(Object.assign({}, review, { extra }), f.source, f.policy, f.evidence)).toThrow();
    }
    expect(calls).toBe(0);
  });
  it('documents supplied-review Proxy reflection and rejects revoked reviews with a boundary error', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    let calls = 0;
    const proxy = new Proxy(review, { ownKeys(target) { calls++; return Reflect.ownKeys(target); } });
    expect(isReconciliationReviewStale(proxy, f.source, f.policy, f.evidence)).toBe(false);
    expect(calls).toBeGreaterThan(0);
    const revoked = Proxy.revocable(review, {}); revoked.revoke();
    expect(() => isReconciliationReviewStale(revoked.proxy, f.source, f.policy, f.evidence))
      .toThrow(expect.objectContaining({ code: 'invalid_review_input' }));
  });
  it('does not authenticate a structurally valid review or its fingerprints', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    const fabricated = { ...structuredClone(review), corePreview: { ...review.corePreview, comparisons: [] } };
    expect(isReconciliationReviewStale(fabricated, f.source, f.policy, f.evidence)).toBe(false);
    expect(fabricated.corePreview.approvalImplemented).toBe(false);
  });
  it.each([
    ['missing', {}, { value: undefined }], ['undefined', { value: undefined }, { value: null }],
    ['NaN', { value: NaN }, { value: null }], ['infinities', { value: Infinity }, { value: -Infinity }],
    ['typed text', { value: NaN }, { value: 'NaN' }], ['nested', { child: { value: 1 } }, { child: { value: 2 } }],
    ['array order', { list: [1, 2] }, { list: [2, 1] }]
  ])('detects %s changes in nested evidence and proposal metadata', (_name, before, after) => {
    const f = fixture();
    const evidence = { ...f.evidence, transfers: [{ ...f.evidence.transfers[0], details: before }] };
    const proposals = f.proposals.map(p => ({ ...p, details: before }));
    const review = createReconciliationReview(f.source, f.policy, evidence, proposals);
    expect(isReconciliationReviewStale(review, f.source, f.policy,
      { ...evidence, transfers: [{ ...evidence.transfers[0], details: after }] }, proposals)).toBe(true);
    expect(isReconciliationReviewStale(review, f.source, f.policy, evidence, proposals.map(p => ({ ...p, details: after })))).toBe(true);
  });
  it('retains canonical key-order and signed-zero equivalence without changing the frozen canonicalizer', () => {
    const f = fixture();
    const evidence = { ...f.evidence, transfers: [{ ...f.evidence.transfers[0], details: { a: -0, b: 1 } }] };
    const review = createReconciliationReview(f.source, f.policy, evidence);
    expect(isReconciliationReviewStale(review, f.source, f.policy,
      { ...evidence, transfers: [{ ...evidence.transfers[0], details: { b: 1, a: 0 } }] })).toBe(false);
  });
  it('expands shared references identically to equal independent records for freshness', () => {
    const f = fixture();
    const shared = { note: undefined, value: NaN };
    const evidence = { ...f.evidence, transfers: [{ ...f.evidence.transfers[0], details: [shared, shared] }] };
    const review = createReconciliationReview(f.source, f.policy, evidence);
    expect(isReconciliationReviewStale(review, f.source, f.policy,
      { ...evidence, transfers: [{ ...evidence.transfers[0], details: [{ ...shared }, { ...shared }] }] })).toBe(false);
  });
  it('enforces exactly 64 nested containers for current inputs and the whole supplied review', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    const chain = (count: number): unknown => { let value: unknown = 0; for (let i = 0; i < count; i++) value = { child: value }; return value; };
    // Current envelope + source consume two containers; review root consumes one.
    expect(isReconciliationReviewStale(review, Object.assign({}, f.source, { extra: chain(62) }), f.policy, f.evidence)).toBe(true);
    expect(() => isReconciliationReviewStale(review, Object.assign({}, f.source, { extra: chain(63) }), f.policy, f.evidence))
      .toThrow(expect.objectContaining({ code: 'review_input_limit' }));
    expect(isReconciliationReviewStale(Object.assign({}, review, { extra: chain(63) }), f.source, f.policy, f.evidence)).toBe(false);
    expect(() => isReconciliationReviewStale(Object.assign({}, review, { extra: chain(64) }), f.source, f.policy, f.evidence))
      .toThrow(expect.objectContaining({ code: 'review_input_limit' }));
  });
  it('enforces the exact 100000-value input boundary without silently omitting evidence', () => {
    const input: ReconciliationSource = { workspaceId: 'w', revision: 0, items: [], warehouses: [], stockLevels: [], batches: [] };
    const evidence = { transfers: null, adjustments: null };
    const review = createReconciliationReview(input, null, evidence);
    // Fourteen values outside padding entries: root, source, six source fields,
    // padding array, policy, evidence, its two fields, and proposals array.
    const atLimit = { ...input, padding: Array(99_986).fill(0) };
    expect(isReconciliationReviewStale(review, atLimit, null, evidence)).toBe(true);
    expect(() => isReconciliationReviewStale(review, Object.assign({}, atLimit, { padding: [...atLimit.padding, 0] }), null, evidence))
      .toThrow(expect.objectContaining({ code: 'review_input_limit' }));
    expect(atLimit.padding).toHaveLength(99_986);
    const shared = { value: 0 };
    expect(() => isReconciliationReviewStale(review, Object.assign({}, input, { padding: Array(50_000).fill(shared) }), null, evidence))
      .toThrow(expect.objectContaining({ code: 'review_input_limit' }));
  });
  it('enforces exactly 4000000 string code units including property names, without truncation', () => {
    const input: ReconciliationSource = { workspaceId: 'w', revision: 0, items: [], warehouses: [], stockLevels: [], batches: [] };
    const evidence = { transfers: null, adjustments: null };
    const review = createReconciliationReview(input, null, evidence);
    const overhead = 'sourcepolicyManifestevidenceproposalsworkspaceIdrevisionitemswarehousesstockLevelsbatchesnotetransfersadjustmentsw'.length;
    const note = 'x'.repeat(4_000_000 - overhead);
    expect(isReconciliationReviewStale(review, Object.assign({}, input, { note }), null, evidence)).toBe(true);
    expect(() => isReconciliationReviewStale(review, Object.assign({}, input, { note: note + 'x' }), null, evidence))
      .toThrow(expect.objectContaining({ code: 'review_input_limit' }));
    expect(note).toHaveLength(4_000_000 - overhead);
  });
  it('applies visited-value and string limits to the entire supplied review, not only comparison fields', () => {
    const f = fixture();
    const review = createReconciliationReview(f.source, f.policy, f.evidence);
    const padded = { ...review, padding: [] as number[] };
    // Independent JSON traversal counts this JSON-compatible fixture, including root.
    let count = 0;
    JSON.stringify(padded, (_key, value) => { count++; return value; });
    const atLimit = { ...padded, padding: Array(100_000 - count).fill(0) };
    expect(isReconciliationReviewStale(atLimit, f.source, f.policy, f.evidence)).toBe(false);
    expect(() => isReconciliationReviewStale(Object.assign({}, atLimit, { padding: [...atLimit.padding, 0] }), f.source, f.policy, f.evidence))
      .toThrow(expect.objectContaining({ code: 'review_input_limit' }));
    const noted = { ...review, note: '' };
    let units = 0;
    JSON.stringify(noted, (key, value) => { units += key.length + (typeof value === 'string' ? value.length : 0); return value; });
    const stringLimit = { ...noted, note: 'x'.repeat(4_000_000 - units) };
    expect(isReconciliationReviewStale(stringLimit, f.source, f.policy, f.evidence)).toBe(false);
    expect(() => isReconciliationReviewStale(Object.assign({}, stringLimit, { note: stringLimit.note + 'x' }), f.source, f.policy, f.evidence))
      .toThrow(expect.objectContaining({ code: 'review_input_limit' }));
  });
});
