import {
  canonicalSource, compareText, immutableCopy, isStockDate, quantityFromUnits, quantityUnits,
  requireStock, stockItemMap, validId, StockValidationError,
  type ProposedStockCorrection, type ReconciliationComparison, type ReconciliationIssue,
  type ReconciliationSource, type StockCorrectionPreview, type StockItem, type StockReconciliationPreview
} from './model';

/** Read-only legacy inspection. Missing coverage remains unknown, not inferred unbatched stock. */
function inspectSource(source: ReconciliationSource, items: readonly StockItem[]) {
  requireStock(source && validId(source.workspaceId) && Number.isSafeInteger(source.revision) && source.revision >= 0,
    'invalid_revision', 'Source workspace and nonnegative revision are required.');
  const catalog = stockItemMap(items);
  requireStock([source.items, source.warehouses, source.stockLevels, source.batches].every(rows =>
    Array.isArray(rows) && rows.every(row => row !== null && typeof row === 'object')),
  'invalid_source', 'Reconciliation requires arrays of source records.');
  requireStock(source.items.every(row => typeof row.id === 'string') && source.warehouses.every(row => typeof row.id === 'string') &&
    source.stockLevels.every(row => typeof row.itemId === 'string' && typeof row.warehouseId === 'string') &&
    source.batches.every(row => typeof row.id === 'string' && typeof row.itemId === 'string' && typeof row.warehouseId === 'string'),
  'invalid_source', 'Source identities must be strings; malformed records require explicit investigation.');
  const issues: ReconciliationIssue[] = [];
  const comparisons: ReconciliationComparison[] = [];
  const issue = (code: string, itemId: string | null, warehouseId: string | null, explanation: string) => {
    issues.push({ code, itemId, warehouseId, explanation });
  };
  const seen = (values: readonly string[], entity: 'item' | 'warehouse' | 'batch') => {
    const ids = new Set<string>();
    for (const id of values) {
      if (!validId(id) || ids.has(id)) {
        const owners = entity === 'item' ? [id] : entity === 'batch'
          ? source.batches.filter(row => row.id === id).map(row => row.itemId)
          : [...source.stockLevels, ...source.batches].filter(row => row.warehouseId === id).map(row => row.itemId);
        for (const owner of new Set<string | null>(owners.length ? owners : [null])) {
          issue(validId(id) ? `duplicate_${entity}` : `invalid_${entity}_id`, owner, entity === 'warehouse' ? id : null,
            `Invalid or duplicate ${entity} ID: ${JSON.stringify(id)}. Identity must be resolved before quantities can be trusted.`);
        }
      }
      ids.add(id);
    }
  };
  seen(source.items.map(i => i.id), 'item');
  seen(source.warehouses.map(w => w.id), 'warehouse');
  seen(source.batches.map(b => b.id), 'batch');
  const sourceItems = new Set(source.items.map(i => i.id));
  const warehouseIds = new Set(source.warehouses.map(w => w.id));
  const pairs = new Set<string>();
  for (const row of source.stockLevels) {
    const pair = JSON.stringify([row.itemId, row.warehouseId]);
    if (pairs.has(pair)) issue('duplicate_balance', row.itemId, row.warehouseId, 'Multiple warehouse balances exist for the same item/location.');
    pairs.add(pair);
  }
  for (const row of [...source.stockLevels, ...source.batches]) {
    if (!validId(row.itemId)) issue('invalid_item_id', row.itemId, row.warehouseId, 'Stock has an invalid item identity.');
    if (!validId(row.warehouseId)) issue('invalid_warehouse_id', row.itemId, row.warehouseId, 'Stock has an invalid warehouse identity.');
    if (!sourceItems.has(row.itemId)) issue('orphan_item', row.itemId, row.warehouseId, 'Stock references a missing item.');
    if (!warehouseIds.has(row.warehouseId)) issue('missing_warehouse', row.itemId, row.warehouseId, 'Stock references a missing warehouse.');
    if (!catalog.has(row.itemId)) issue('missing_unit_policy', row.itemId, row.warehouseId, 'No verified unit precision policy exists.');
  }
  for (const batch of source.batches) {
    if (!isStockDate(batch.expiryDate)) issue('unknown_expiry', batch.itemId, batch.warehouseId, `Verify expiry for batch ${batch.id}.`);
    if (!isStockDate(batch.manufactureDate)) issue('unknown_manufacture_date', batch.itemId, batch.warehouseId, `Verify manufacturing date for batch ${batch.id}.`);
    if (isStockDate(batch.manufactureDate) && isStockDate(batch.expiryDate) && batch.manufactureDate > batch.expiryDate) {
      issue('invalid_dates', batch.itemId, batch.warehouseId, `Expiry precedes manufacturing for batch ${batch.id}.`);
    }
  }
  const total = (quantities: readonly number[], itemId: string, warehouseId: string | null): number | null => {
    const item = catalog.get(itemId);
    if (!item) return null;
    try {
      const units = quantities.map(q => {
        requireStock(q >= 0, 'invalid_quantity', 'Negative legacy quantity.');
        return quantityUnits(q, item);
      }).reduce((sum, q) => sum + q, 0);
      return quantityFromUnits(units, item);
    } catch (error) {
      if (!(error instanceof StockValidationError)) throw error;
      issue('invalid_quantity', itemId, warehouseId, 'Quantity is negative, nonfinite, out of range or incompatible with unit precision.');
      return null;
    }
  };
  const allItemIds = [...new Set([...sourceItems, ...source.stockLevels.map(s => s.itemId), ...source.batches.map(b => b.itemId)])].sort(compareText);
  for (const itemId of allItemIds) {
    const records = source.items.filter(i => i.id === itemId);
    const policy = catalog.get(itemId);
    if (!policy) issue('missing_unit_policy', itemId, null, 'No verified unit precision policy exists.');
    if (policy && records.some(i => i.unit !== policy.unit)) issue('unit_mismatch', itemId, null, 'Source unit differs from the supplied quantity policy.');
    const itemQuantity = validId(itemId) && records.length === 1 ? total([records[0].currentStock], itemId, null) : null;
    const levels = source.stockLevels.filter(s => s.itemId === itemId);
    const batches = source.batches.filter(b => b.itemId === itemId);
    const validWarehouse = (id: string) => validId(id) && source.warehouses.filter(w => w.id === id).length === 1;
    const duplicateLevel = new Set(levels.map(l => l.warehouseId)).size !== levels.length || levels.some(l => !validWarehouse(l.warehouseId));
    const duplicateBatch = batches.some(b => !validId(b.id) || source.batches.filter(other => other.id === b.id).length !== 1);
    const warehouseQuantity = levels.length && !duplicateLevel ? total(levels.map(l => l.quantity), itemId, null) : null;
    const batchQuantity = duplicateBatch ? null : total(batches.map(b => b.quantity), itemId, null);
    comparisons.push({ itemId, warehouseId: null, itemQuantity, warehouseQuantity, batchQuantity, unbatchedQuantity: null });
    if (!levels.length) issue('missing_warehouse_balance', itemId, null, 'No warehouse balances exist; zero cannot be assumed.');
    if (!batches.length) issue('missing_batch_records', itemId, null, 'No batch records exist; verify whether stock is unbatched or batch records are missing.');
    if (itemQuantity !== null && warehouseQuantity !== null && itemQuantity !== warehouseQuantity) {
      issue('item_warehouse_mismatch', itemId, null, 'Item total differs from warehouse total; neither is selected automatically.');
    }
    if (itemQuantity !== null && batchQuantity !== null && itemQuantity !== batchQuantity) {
      issue('item_batch_coverage', itemId, null, 'Batch coverage differs from item quantity; the difference is unresolved, not automatically unbatched.');
    }
    const locations = [...new Set([...levels.map(l => l.warehouseId), ...batches.map(b => b.warehouseId)])].sort(compareText);
    for (const warehouseId of locations) {
      const localLevels = levels.filter(l => l.warehouseId === warehouseId);
      const localBatches = batches.filter(b => b.warehouseId === warehouseId);
      const w = validWarehouse(warehouseId) && localLevels.length === 1 ? total([localLevels[0].quantity], itemId, warehouseId) : null;
      const b = duplicateBatch ? null : total(localBatches.map(batch => batch.quantity), itemId, warehouseId);
      comparisons.push({ itemId, warehouseId, itemQuantity, warehouseQuantity: w, batchQuantity: b, unbatchedQuantity: null });
      if (!localLevels.length) issue('missing_warehouse_balance', itemId, warehouseId, 'Batch location has no warehouse balance.');
      if (w !== null && b !== null && w !== b) issue('warehouse_batch_coverage', itemId, warehouseId, 'Batch and warehouse quantities differ; verify lot and unbatched positions.');
    }
  }
  return { catalog, sourceItems, issues, comparisons, total };
}

/** Returns original evidence and a separate hypothetical assessment; never applies corrections. */
export function createReconciliationPreview(
  source: ReconciliationSource, items: readonly StockItem[], proposals: readonly ProposedStockCorrection[] = []
): StockReconciliationPreview {
  const { catalog, sourceItems, issues, comparisons, total } = inspectSource(source, items);
  requireStock(Array.isArray(proposals), 'invalid_proposal', 'Proposals must be an array.');
  const proposalKeys = new Set<string>();
  const proposalIssues: ReconciliationIssue[] = [];
  const hypothetical = {
    ...source, items: source.items.map(row => ({ ...row })), warehouses: source.warehouses.map(row => ({ ...row })),
    stockLevels: source.stockLevels.map(row => ({ ...row })), batches: source.batches.map(row => ({ ...row }))
  };
  const proposedCorrections: StockCorrectionPreview[] = proposals.map(proposal => {
    requireStock(proposal && typeof proposal === 'object', 'invalid_proposal', 'Proposal must be a record.');
    const item = catalog.get(proposal.itemId);
    requireStock(item && sourceItems.has(proposal.itemId) && validId(proposal.reason), 'invalid_proposal', 'Proposal requires a known item and reason.');
    requireStock(proposal.proposedQuantity >= 0, 'invalid_proposal', 'Proposed quantity must be nonnegative.');
    const after = quantityUnits(proposal.proposedQuantity, item);
    requireStock(['item', 'warehouse', 'batch'].includes(proposal.target), 'invalid_proposal', 'Unknown correction target.');
    requireStock(proposal.target === 'item'
      ? proposal.warehouseId === null && proposal.batchId === null
      : validId(proposal.warehouseId) && (proposal.target === 'batch' ? validId(proposal.batchId) : proposal.batchId === null),
    'invalid_proposal', 'Correction target must identify its exact item/location/batch.');
    const key = JSON.stringify([proposal.target, proposal.itemId, proposal.warehouseId, proposal.batchId]);
    requireStock(!proposalKeys.has(key), 'invalid_proposal', 'Duplicate correction target.');
    proposalKeys.add(key);
    const quantities = proposal.target === 'item'
      ? source.items.filter(i => i.id === proposal.itemId).map(i => i.currentStock)
      : proposal.target === 'warehouse'
        ? source.stockLevels.filter(s => s.itemId === proposal.itemId && s.warehouseId === proposal.warehouseId).map(s => s.quantity)
        : source.batches.filter(b => b.id === proposal.batchId && b.itemId === proposal.itemId && b.warehouseId === proposal.warehouseId).map(b => b.quantity);
    const currentQuantity = quantities.length === 1 ? total(quantities, proposal.itemId, proposal.warehouseId) : null;
    const block = (code: string, explanation: string) => proposalIssues.push({ code, itemId: proposal.itemId, warehouseId: proposal.warehouseId, explanation });
    const owners = source.items.filter(row => row.id === proposal.itemId);
    if (owners.length !== 1 || owners[0].unit !== item.unit) block('proposal_item_identity', 'Proposal requires one item with a verified matching base unit.');
    if (proposal.target !== 'item' && source.warehouses.filter(w => w.id === proposal.warehouseId).length !== 1) {
      block('proposal_warehouse_identity', 'Proposal requires one existing warehouse; creation or identity resolution is not supported.');
    }
    if (proposal.target === 'batch') {
      const records = source.batches.filter(b => b.id === proposal.batchId);
      if (records.length !== 1 || records[0].itemId !== proposal.itemId || records[0].warehouseId !== proposal.warehouseId) {
        block('proposal_batch_identity', 'Batch identity must be globally unique and owned by the specified item and warehouse.');
      }
    }
    if (currentQuantity === null) block('proposal_unknown_before', 'Missing, ambiguous or invalid current quantity cannot be assumed zero or corrected by a quantity-only proposal.');
    // Mutate only this private hypothetical copy. No records are added or inferred.
    if (proposal.target === 'item') {
      for (const row of hypothetical.items.filter(row => row.id === proposal.itemId)) row.currentStock = proposal.proposedQuantity;
    } else if (proposal.target === 'warehouse') {
      for (const row of hypothetical.stockLevels.filter(row => row.itemId === proposal.itemId && row.warehouseId === proposal.warehouseId)) row.quantity = proposal.proposedQuantity;
    } else {
      for (const row of hypothetical.batches.filter(row => row.id === proposal.batchId && row.itemId === proposal.itemId && row.warehouseId === proposal.warehouseId)) row.quantity = proposal.proposedQuantity;
    }
    return { ...proposal, currentQuantity, delta: currentQuantity === null ? null : quantityFromUnits(after - quantityUnits(currentQuantity, item), item) };
  });
  let proposedComparisons: ReconciliationComparison[] = [];
  if (proposals.length && !proposalIssues.length) {
    const assessed = inspectSource(hypothetical, items);
    proposedComparisons = assessed.comparisons;
    proposalIssues.push(...assessed.issues);
  }
  return immutableCopy({
    workspaceId: source.workspaceId, sourceRevision: source.revision,
    sourceFingerprint: canonicalSource({ source, items }), comparisons, issues, proposedCorrections,
    unresolvedItemIds: [...new Set(issues.flatMap(i => i.itemId === null ? [] : [i.itemId]))].sort(compareText),
    unresolvedWorkspaceIssues: issues.filter(issue => issue.itemId === null),
    proposalAssessment: !proposals.length ? 'not_requested' as const : proposalIssues.length ? 'blocked' as const : 'consistent_with_assessed_records' as const,
    proposalIssues, proposedComparisons,
    coverage: {
      assessed: ['item_quantities', 'warehouse_balance_quantities', 'batch_quantities', 'source_identities', 'batch_dates', 'unit_policy_match'],
      notAssessed: ['explicit_unbatched_positions', 'in_transit_positions', 'transfer_history',
        'sales_purchase_adjustment_posting_history', 'production_and_billing_history',
        'quarantine_and_recall_event_history', 'physical_count_evidence', 'historical_unit_policies',
        'persisted_revision_atomicity', 'opening_movement_authorization']
    },
    migrationAssessment: 'not_assessed' as const, migrationReady: false as const,
    approvalImplemented: false as const
  });
}

export function isReconciliationPreviewStale(
  preview: StockReconciliationPreview, source: ReconciliationSource, items: readonly StockItem[]
): boolean {
  return preview.workspaceId !== source.workspaceId || preview.sourceRevision !== source.revision ||
    preview.sourceFingerprint !== canonicalSource({ source, items });
}
