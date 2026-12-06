import { describe, expect, it } from 'vitest';
import type { ReconciliationSource, StockItem } from '../src/stock/model';
import { canonicalSource } from '../src/stock/model';
import { createReconciliationPreview, isReconciliationPreviewStale } from '../src/stock/reconciliation';

const item: StockItem = { id: 'fabric', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } };
function source(): ReconciliationSource {
  return { workspaceId: 'uploaded-copy', revision: 7,
    items: [{ id: item.id, unit: item.unit, currentStock: 500 }],
    warehouses: [{ id: 'wh-1' }, { id: 'wh-2' }],
    stockLevels: [{ itemId: item.id, warehouseId: 'wh-1', quantity: 300 }, { itemId: item.id, warehouseId: 'wh-2', quantity: 200 }],
    batches: [
      { id: 'b1', itemId: item.id, batchNumber: 'LOT-1', manufactureDate: '2026-01-01', expiryDate: '2027-01-01', warehouseId: 'wh-1', quantity: 350 },
      { id: 'b2', itemId: item.id, batchNumber: 'LOT-2', manufactureDate: '2026-01-01', expiryDate: '2027-01-01', warehouseId: 'wh-2', quantity: 150 }
    ] };
}

describe('read-only stock reconciliation', () => {
  it('never treats matching totals or consistent proposals as migration readiness', () => {
    const input = source();
    const clean = { ...input, batches: input.batches.map((b, i) => ({ ...b, quantity: input.stockLevels[i].quantity })) };
    for (const preview of [createReconciliationPreview(clean, [item]), createReconciliationPreview(clean, [item], [
      { target: 'item', itemId: item.id, warehouseId: null, batchId: null, proposedQuantity: 500, reason: 'Count matches' }
    ])]) {
      expect(preview.issues).toEqual([]);
      expect(preview.migrationAssessment).toBe('not_assessed');
      expect(preview.migrationReady).toBe(false);
      expect(preview.approvalImplemented).toBe(false);
      expect(preview.coverage.notAssessed).toEqual(expect.arrayContaining([
        'explicit_unbatched_positions', 'in_transit_positions', 'sales_purchase_adjustment_posting_history',
        'quarantine_and_recall_event_history', 'persisted_revision_atomicity'
      ]));
      expect(Object.isFrozen(preview.coverage.notAssessed)).toBe(true);
    }
  });
  it('limits freshness to supplied source evidence and retains unresolved unbatched coverage', () => {
    const input = source();
    const preview = createReconciliationPreview(input, [item]);
    expect(isReconciliationPreviewStale(preview, input, [item])).toBe(false);
    expect(preview.migrationReady).toBe(false);
    expect(preview.comparisons.every(row => row.unbatchedQuantity === null)).toBe(true);
    expect(preview.coverage.assessed).not.toContain('transfer_history');
  });
  it('blocks proposals whose resulting item and warehouse totals still disagree', () => {
    const preview = createReconciliationPreview(source(), [item], [{ target: 'warehouse', itemId: item.id,
      warehouseId: 'wh-1', batchId: null, proposedQuantity: 350, reason: 'Physical count' }]);
    expect(preview.proposalAssessment).toBe('blocked');
    expect(preview.proposalIssues.map(i => i.code)).toContain('item_warehouse_mismatch');
    expect(preview.proposedComparisons[0]).toMatchObject({ itemQuantity: 500, warehouseQuantity: 550 });
    expect(preview.issues.filter(i => i.code === 'warehouse_batch_coverage')).toHaveLength(2);
  });
  it('assesses coordinated proposals together without changing original evidence or caller data', () => {
    const input = source();
    const before = structuredClone(input);
    const proposals = input.stockLevels.map((s, index) => ({ target: 'warehouse' as const, itemId: item.id,
      warehouseId: s.warehouseId, batchId: null, proposedQuantity: index === 0 ? 350 : 150, reason: 'Verified counts for preview' }));
    const preview = createReconciliationPreview(input, [item], proposals);
    expect(preview.proposalAssessment).toBe('consistent_with_assessed_records');
    expect(preview.proposalIssues).toEqual([]);
    expect(preview.proposedComparisons[0]).toMatchObject({ itemQuantity: 500, warehouseQuantity: 500, batchQuantity: 500 });
    expect(preview.issues).toHaveLength(2);
    expect(preview.unresolvedItemIds).toEqual([item.id]);
    expect(input).toEqual(before);
    proposals[0].proposedQuantity = 999;
    expect(preview.proposedCorrections[0].proposedQuantity).toBe(350);
    expect(Object.isFrozen(preview.proposedComparisons[0])).toBe(true);
    expect(preview.approvalImplemented).toBe(false);
  });
  it('blocks wrong batch ownership, missing targets and duplicate global batch identities', () => {
    const input = source();
    const proposal = { target: 'batch' as const, itemId: item.id, warehouseId: 'wh-2', batchId: 'b1', proposedQuantity: 1, reason: 'Review' };
    for (const candidate of [input, { ...input, batches: [...input.batches, { ...input.batches[0], warehouseId: 'wh-2' }] }]) {
      const preview = createReconciliationPreview(candidate, [item], [proposal]);
      expect(preview.proposalAssessment).toBe('blocked');
      expect(preview.proposalIssues.map(i => i.code)).toContain('proposal_batch_identity');
      expect(preview.proposedComparisons).toEqual([]);
    }
    const missing = createReconciliationPreview(input, [item], [{ ...proposal, warehouseId: 'missing' }]);
    expect(missing.proposalIssues.map(i => i.code)).toContain('proposal_warehouse_identity');
    expect(missing.proposedCorrections[0]).toMatchObject({ currentQuantity: null, delta: null });
  });
  it('blocks proposals with ambiguous item identity, unit mismatch or invalid current quantities', () => {
    const input = source();
    const proposal = { target: 'item' as const, itemId: item.id, warehouseId: null, batchId: null, proposedQuantity: 500, reason: 'Review' };
    for (const candidate of [
      { ...input, items: [...input.items, input.items[0]] },
      { ...input, items: [{ ...input.items[0], unit: 'lb' }] },
      { ...input, items: [{ ...input.items[0], currentStock: NaN }] }
    ]) {
      const preview = createReconciliationPreview(candidate, [item], [proposal]);
      expect(preview.proposalAssessment).toBe('blocked');
      expect(preview.proposalIssues.length).toBeGreaterThan(0);
      expect(preview.proposedComparisons).toEqual([]);
    }
  });
  it('attributes duplicate batch identities to every owner even when totals match', () => {
    const other = { ...item, id: 'other' };
    const input = source();
    const preview = createReconciliationPreview({ ...input,
      items: [...input.items, { id: other.id, unit: other.unit, currentStock: 350 }],
      stockLevels: [...input.stockLevels, { itemId: other.id, warehouseId: 'wh-1', quantity: 350 }],
      batches: [...input.batches, { ...input.batches[0], itemId: other.id }]
    }, [item, other]);
    expect(preview.issues.filter(i => i.code === 'duplicate_batch').map(i => i.itemId).sort()).toEqual(['fabric', 'other']);
    expect(preview.unresolvedItemIds).toEqual(['fabric', 'other']);
    expect(preview.comparisons.filter(c => c.warehouseId === null).every(c => c.batchQuantity === null)).toBe(true);
  });
  it('keeps invalid batch and duplicate warehouse identities attached to affected items', () => {
    const input = source();
    const preview = createReconciliationPreview({ ...input,
      warehouses: [...input.warehouses, input.warehouses[0]],
      batches: input.batches.map(b => ({ ...b, id: '' }))
    }, [item]);
    expect(preview.issues.map(i => i.code)).toEqual(expect.arrayContaining(['duplicate_warehouse', 'invalid_batch_id']));
    expect(preview.unresolvedItemIds).toEqual([item.id]);
    expect(preview.comparisons[0]).toMatchObject({ warehouseQuantity: null, batchQuantity: null });
  });
  it('retains unreferenced invalid warehouse identities as workspace blockers', () => {
    const input = source();
    const preview = createReconciliationPreview({ ...input, warehouses: [...input.warehouses, { id: ' ' }] }, [item]);
    expect(preview.unresolvedWorkspaceIssues).toEqual([expect.objectContaining({ code: 'invalid_warehouse_id', itemId: null, warehouseId: ' ' })]);
    expect(Object.isFrozen(preview.unresolvedWorkspaceIssues[0])).toBe(true);
  });
  it('reports blank item references and rejects malformed source containers explicitly', () => {
    const input = source();
    const preview = createReconciliationPreview({ ...input, stockLevels: [{ ...input.stockLevels[0], itemId: '' }] }, [item]);
    expect(preview.unresolvedItemIds).toContain('');
    expect(preview.issues.some(i => i.code === 'invalid_item_id')).toBe(true);
    expect(() => createReconciliationPreview({ ...input, batches: null } as unknown as ReconciliationSource, [item])).toThrow('arrays of source records');
  });
  it('detects location disagreements even when all item-wide totals match', () => {
    const preview = createReconciliationPreview(source(), [item]);
    expect(preview.comparisons[0]).toMatchObject({ itemQuantity: 500, warehouseQuantity: 500, batchQuantity: 500 });
    expect(preview.issues.filter(i => i.code === 'warehouse_batch_coverage')).toHaveLength(2);
    expect(preview.unresolvedItemIds).toEqual([item.id]);
  });
  it('detects item/warehouse/batch disagreements separately', () => {
    const input = { ...source(), items: [{ id: item.id, unit: item.unit, currentStock: 490 }] };
    const preview = createReconciliationPreview(input, [item]);
    expect(preview.issues.map(i => i.code)).toContain('item_warehouse_mismatch');
    expect(preview.issues.map(i => i.code)).toContain('item_batch_coverage');
    expect(preview.proposedCorrections).toEqual([]);
  });
  it('does not infer unbatched stock or invent missing warehouse balances', () => {
    const preview = createReconciliationPreview({ ...source(), batches: [], stockLevels: [] }, [item]);
    expect(preview.comparisons[0]).toMatchObject({ itemQuantity: 500, warehouseQuantity: null, batchQuantity: 0, unbatchedQuantity: null });
    expect(preview.issues.map(i => i.code)).toEqual(expect.arrayContaining(['missing_batch_records', 'missing_warehouse_balance']));
  });
  it('identifies orphan records, unknown warehouses and missing balance rows', () => {
    const original = source();
    const preview = createReconciliationPreview({ ...original, stockLevels: [], warehouses: [], batches: [
      ...original.batches, { ...original.batches[0], id: 'orphan', itemId: 'missing-item' }
    ] }, [item]);
    expect(preview.issues.map(i => i.code)).toEqual(expect.arrayContaining(['orphan_item', 'missing_warehouse', 'missing_warehouse_balance', 'missing_unit_policy']));
    expect(preview.unresolvedItemIds).toContain('missing-item');
  });
  it('does not freeze or mutate source arrays or nested records', () => {
    const input = source();
    const before = structuredClone(input);
    const preview = createReconciliationPreview(input, [item]);
    expect(input).toEqual(before);
    expect(Object.isFrozen(input.batches[0])).toBe(false);
    expect(Object.isFrozen(preview.comparisons[0])).toBe(true);
    expect(preview.approvalImplemented).toBe(false);
  });
  it('records the revision and detects changed revision, workspace, content or precision', () => {
    const input = source();
    const preview = createReconciliationPreview(input, [item]);
    expect(preview.sourceRevision).toBe(7);
    expect(isReconciliationPreviewStale(preview, structuredClone(input), [item])).toBe(false);
    expect(isReconciliationPreviewStale(preview, { ...input, revision: 8 }, [item])).toBe(true);
    expect(isReconciliationPreviewStale(preview, { ...input, workspaceId: 'other' }, [item])).toBe(true);
    expect(isReconciliationPreviewStale(preview, { ...input, batches: [] }, [item])).toBe(true);
    expect(isReconciliationPreviewStale(preview, input, [{ ...item, quantityPolicy: { kind: 'measurable', decimalPlaces: 2 } }])).toBe(true);
  });
  it('previews caller-proposed quantities without selecting or applying a correction', () => {
    const input = source();
    const proposal = { target: 'warehouse' as const, itemId: item.id, warehouseId: 'wh-1', batchId: null,
      proposedQuantity: 350, reason: 'Physical count proposed for review' };
    const preview = createReconciliationPreview(input, [item], [proposal]);
    expect(preview.proposedCorrections[0]).toMatchObject({ currentQuantity: 300, proposedQuantity: 350, delta: 50 });
    expect(input.stockLevels[0].quantity).toBe(300);
    expect(preview.issues).toHaveLength(2);
    expect(preview.unresolvedItemIds).toContain(item.id);
  });
  it('shows unknown before/delta for a missing proposed balance rather than assuming zero', () => {
    const preview = createReconciliationPreview(source(), [item], [{ target: 'warehouse', itemId: item.id,
      warehouseId: 'missing', batchId: null, proposedQuantity: 4, reason: 'Investigate location' }]);
    expect(preview.proposedCorrections[0]).toMatchObject({ currentQuantity: null, delta: null });
  });
  it('reports ambiguous duplicate rows without treating their sum as truth', () => {
    const input = source();
    const preview = createReconciliationPreview({ ...input, stockLevels: [...input.stockLevels, input.stockLevels[0]], batches: [...input.batches, input.batches[0]] }, [item]);
    expect(preview.issues.map(i => i.code)).toEqual(expect.arrayContaining(['duplicate_balance', 'duplicate_batch']));
    expect(preview.comparisons[0]).toMatchObject({ warehouseQuantity: null, batchQuantity: null });
  });
  it.each([-1, NaN, Infinity, 1.0001])('identifies invalid legacy quantity %s without changing it', quantity => {
    const input = source();
    const preview = createReconciliationPreview({ ...input, stockLevels: [{ ...input.stockLevels[0], quantity }] }, [item]);
    expect(preview.comparisons[0].warehouseQuantity).toBeNull();
    expect(preview.issues.some(i => i.code === 'invalid_quantity')).toBe(true);
  });
  it('includes recalled batches in physical totals and reports unknown expiry', () => {
    const input = source();
    const preview = createReconciliationPreview({ ...input, batches: input.batches.map(b => ({ ...b, recalled: true, expiryDate: '' })) }, [item]);
    expect(preview.comparisons[0].batchQuantity).toBe(500);
    expect(preview.issues.filter(i => i.code === 'unknown_expiry')).toHaveLength(2);
  });
  it('rejects duplicate/malformed proposals and invalid source revisions', () => {
    const proposal = { target: 'item' as const, itemId: item.id, warehouseId: null, batchId: null, proposedQuantity: 1, reason: 'Count' };
    expect(() => createReconciliationPreview(source(), [item], [proposal, proposal])).toThrow('Duplicate');
    expect(() => createReconciliationPreview(source(), [item], [{ ...proposal, proposedQuantity: -1 }])).toThrow();
    expect(() => createReconciliationPreview({ ...source(), revision: -1 }, [item])).toThrow();
  });
  it('fingerprints are stable across object key order and distinguish delimiter-containing strings', () => {
    expect(canonicalSource({ a: 1, b: 2 })).toBe(canonicalSource({ b: 2, a: 1 }));
    expect(canonicalSource(['a,string:b'])).not.toBe(canonicalSource(['a', 'b']));
  });
  it('does not report floating-point discrepancies for exact decimal totals', () => {
    const input = source();
    const preview = createReconciliationPreview({ ...input,
      items: [{ id: item.id, unit: item.unit, currentStock: 0.3 }],
      stockLevels: input.stockLevels.map((s, i) => ({ ...s, quantity: i === 0 ? 0.1 : 0.2 })),
      batches: input.batches.map((b, i) => ({ ...b, quantity: i === 0 ? 0.1 : 0.2 }))
    }, [item]);
    expect(preview.issues).toEqual([]);
    expect(preview.comparisons[0]).toMatchObject({ itemQuantity: 0.3, warehouseQuantity: 0.3, batchQuantity: 0.3 });
  });
  it('keeps invalid unit policies and duplicate item identities unresolved', () => {
    const input = source();
    const preview = createReconciliationPreview({ ...input, items: [...input.items, input.items[0]] }, []);
    expect(preview.comparisons[0].itemQuantity).toBeNull();
    expect(preview.issues.map(i => i.code)).toEqual(expect.arrayContaining(['duplicate_item', 'missing_unit_policy']));
  });
});
