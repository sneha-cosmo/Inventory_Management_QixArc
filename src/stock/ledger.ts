import {
  canonicalSource, immutableCopy, isStockDate, requireStock, stockItemMap, validId,
  assertPositionKey, compareText, positionKey, quantityFromUnits, quantityUnits, positiveQuantityUnits,
  manifestFingerprint, createStockManifest,
  type StockCheckpoint, type StockItem, type StockMovement, type StockProjection,
  type StockPolicyManifest, type ValidatedLedgerContext, type StockPosition,
  type StockMovementEntry, type StockMovementPlan, type HistoricalBatchFact
} from './model';

type LedgerData = StockProjection & {
  readonly manifest: StockPolicyManifest;
  readonly manifestFingerprint: string;
  readonly history: readonly StockMovement[];
  readonly batches: readonly HistoricalBatchFact[];
};
const contextToken = Symbol('validated-ledger-construction');
/** Runtime ownership is private, not a writable marker or a mutable global registry. */
class VerifiedLedger {
  #verified = true;
  constructor(token: symbol, data: LedgerData) {
    requireStock(token === contextToken, 'invalid_context', 'Ledger contexts must be created by replay.');
    Object.assign(this, immutableCopy(data));
    Object.freeze(this);
  }
  static owns(value: unknown): boolean {
    return typeof value === 'object' && value !== null && #verified in value && value.#verified;
  }
}
export function assertValidatedContext(value: unknown): asserts value is ValidatedLedgerContext {
  requireStock(VerifiedLedger.owns(value), 'invalid_context', 'Supply a replay-validated context; deserialize through replay.');
}
export function contextItem(context: ValidatedLedgerContext, item: StockItem): StockItem {
  assertValidatedContext(context);
  const registered = context.manifest.items.find(i => i.id === item.id);
  requireStock(registered && canonicalSource(registered) === canonicalSource(item),
    'policy_mismatch', 'Item unit/precision does not match the historical manifest.');
  return registered;
}

function validTimestamp(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,3})?Z$/.exec(value);
  return !!match && isStockDate(match[1]) && Number(match[2]) < 24 && Number(match[3]) < 60 && Number(match[4]) < 60;
}
export function validateCommittedMovement(movement: StockMovement, manifest: StockPolicyManifest): StockMovement {
  const fingerprint = manifestFingerprint(manifest);
  requireStock(movement && validId(movement.id) && validId(movement.ledgerId), 'invalid_identity', 'Movement and ledger IDs are required.');
  requireStock(movement.manifestFingerprint === fingerprint, 'policy_mismatch', 'Movement does not match the immutable unit/precision policy version.');
  requireStock(movement.status === 'committed', 'uncommitted_movement', 'Only committed movements can be replayed.');
  requireStock(Number.isSafeInteger(movement.sequence) && movement.sequence > 0, 'invalid_sequence', 'Sequence must be a positive safe integer.');
  requireStock(movement.operation && validId(movement.operation.id) && validId(movement.operation.requestKey),
    'invalid_operation', 'A stable operation ID and request key are required.');
  const metadata = movement.metadata;
  requireStock(metadata && validId(metadata.actorId) && validId(metadata.reason) && validId(metadata.reference) &&
    validTimestamp(metadata.committedAt), 'invalid_metadata', 'Actor, reason, reference and a valid UTC commit timestamp are required.');
  validateStockConservation(movement, manifest.items);
  return immutableCopy(movement);
}
function sameEntries(a: StockMovement['entries'], b: StockMovement['entries']): boolean {
  const canonical = (entries: StockMovement['entries']) => entries.map(entry => canonicalSource(entry)).sort();
  return canonicalSource(canonical(a)) === canonicalSource(canonical(b));
}
function reversalPlan(history: readonly StockMovement[], positions: readonly StockPosition[], items: readonly StockItem[], movementId: string): StockMovementPlan {
  const matches = history.filter(m => m.id === movementId);
  requireStock(matches.length === 1, 'invalid_reversal', 'Original committed movement must be unique and present.');
  const original = matches[0];
  requireStock(original.kind !== 'reversal', 'invalid_reversal', 'Use an explicit correction instead of reversing a reversal.');
  requireStock(original.kind !== 'batch_recall', 'recall_release_unsupported', 'Recall release is not implemented.');
  requireStock(!history.some(m => m.reversalOf?.movementId === movementId), 'already_reversed', 'Movement has already been reversed.');
  const affected = new Set(original.entries.map(e => JSON.stringify([e.position.itemId, e.position.batchId])));
  const byId = new Map(history.map(m => [m.id, m]));
  const changesEligibility = (m: StockMovement): boolean => m.kind === 'reclassify' || m.kind === 'batch_recall' ||
    (m.kind === 'reversal' && byId.get(m.reversalOf!.movementId)?.kind === 'reclassify');
  const touchesAffectedStock = (m: StockMovement): boolean => m.kind === 'batch_recall'
    ? affected.has(JSON.stringify([m.batchStatus!.itemId, m.batchStatus!.batchId]))
    : m.entries.some(e => affected.has(JSON.stringify([e.position.itemId, e.position.batchId])));
  requireStock(!history.some(m => m.sequence > original.sequence && changesEligibility(m) && touchesAffectedStock(m)),
    'reversal_requires_review', 'Later reclassification, recall or reversal of eligibility requires review, not restoration of old eligibility.');
  const plan: StockMovementPlan = {
    kind: 'reversal', reversalOf: { movementId },
    entries: original.entries.map(e => ({ position: e.position, delta: -e.delta }))
  };
  projectPositions(positions, plan, items, true);
  return immutableCopy(plan);
}
export function planContextReversal(context: ValidatedLedgerContext, movementId: string): StockMovementPlan {
  assertValidatedContext(context);
  const plan = reversalPlan(context.history, context.positions, context.manifest.items, movementId);
  validateRecallConsistency(context.batches, projectPositions(context.positions, plan, context.manifest.items, true));
  return plan;
}

function advanceBatchFacts(previous: readonly HistoricalBatchFact[], entries: readonly StockMovementEntry[], sequence: number): readonly HistoricalBatchFact[] {
  const facts = new Map(previous.map(b => [b.batchId, b]));
  for (const { position: p } of entries) {
    if (p.batchId === null) continue;
    const old = facts.get(p.batchId);
    requireStock(!old || (old.itemId === p.itemId && old.manufactureDate === p.manufactureDate && old.expiryDate === p.expiryDate),
      'inconsistent_batch', 'A historical batch must retain its item and dates, including after depletion. Explicit metadata correction is required.');
    if (!old) facts.set(p.batchId, { batchId: p.batchId, itemId: p.itemId, manufactureDate: p.manufactureDate,
      expiryDate: p.expiryDate, firstSequence: sequence, recalled: p.recalled, recalledAtSequence: p.recalled ? sequence : null });
    else if (p.recalled && !old.recalled) facts.set(p.batchId, { ...old, recalled: true, recalledAtSequence: sequence });
  }
  return [...facts.values()].sort((a, b) => compareText(a.batchId, b.batchId));
}
function applyBatchRecall(batches: readonly HistoricalBatchFact[], positions: readonly StockPosition[], plan: StockMovementPlan, sequence: number) {
  const status = plan.batchStatus!;
  const batch = batches.find(b => b.batchId === status.batchId);
  requireStock(batch && batch.itemId === status.itemId, 'unknown_batch', 'Recall must identify a known historical batch and its item.');
  requireStock(!batch.recalled, 'already_recalled', 'Batch is already recalled.');
  return {
    batches: batches.map(b => b.batchId === batch.batchId ? { ...b, recalled: true, recalledAtSequence: sequence } : b),
    positions: positions.map(p => p.batchId === batch.batchId ? { ...p, recalled: true } : p)
      .sort((a, b) => compareText(positionKey(a), positionKey(b)))
  };
}
function validateRecallConsistency(batches: readonly HistoricalBatchFact[], positions: readonly StockPosition[]): void {
  const recalled = new Set(batches.filter(b => b.recalled).map(b => b.batchId));
  requireStock(!positions.some(p => p.batchId !== null && recalled.has(p.batchId) && !p.recalled),
    'batch_recalled', 'Every position of a recalled batch must remain recalled; release is not implemented.');
}
/** Authoritative dry-run validation; the returned context is never mutated. */
export function validatePlanAgainstContext(context: ValidatedLedgerContext, plan: StockMovementPlan): void {
  assertValidatedContext(context);
  validateStockConservation(plan, context.manifest.items);
  requireStock(plan.kind !== 'opening' || !context.history.some(m => m.kind !== 'opening'), 'late_opening', 'Opening movements must precede operational movements.');
  if (plan.kind === 'batch_recall') {
    applyBatchRecall(context.batches, context.positions, plan, context.throughSequence + 1);
    return;
  }
  const batches = advanceBatchFacts(context.batches, plan.entries, context.throughSequence + 1);
  const positions = projectPositions(context.positions, plan, context.manifest.items);
  validateRecallConsistency(batches, positions);
}

/** Input order is the committed sequence. No sorting, repair, conversion or storage. */
export function replayLedger(history: readonly StockMovement[], manifest: StockPolicyManifest): ValidatedLedgerContext {
  const fingerprint = manifestFingerprint(manifest);
  requireStock(Array.isArray(history), 'invalid_history', 'History must be an array.');
  const stableManifest = createStockManifest(manifest.ledgerId, manifest.items, manifest.version);
  const movementIds = new Set<string>(), operationIds = new Set<string>(), requestKeys = new Set<string>();
  const committed: StockMovement[] = [];
  let positions: readonly StockPosition[] = [];
  let batches: readonly HistoricalBatchFact[] = [];
  let openingClosed = false;
  for (const input of history) {
    const movement = validateCommittedMovement(input, stableManifest);
    requireStock(movement.ledgerId === manifest.ledgerId, 'foreign_ledger', 'Movement belongs to a different ledger.');
    requireStock(!movementIds.has(movement.id), 'duplicate_movement', 'Duplicate movement ID.');
    requireStock(!operationIds.has(movement.operation.id) && !requestKeys.has(movement.operation.requestKey),
      'duplicate_operation', 'An operation/request may be committed only once.');
    requireStock(movement.sequence === committed.length + 1, 'invalid_sequence', 'Movement sequence must be contiguous and ordered.');
    requireStock(movement.kind !== 'opening' || !openingClosed, 'late_opening', 'Opening movements must precede operational movements.');
    if (movement.kind !== 'opening') openingClosed = true;
    if (movement.kind === 'reversal') {
      const expected = reversalPlan(committed, positions, manifest.items, movement.reversalOf!.movementId);
      requireStock(sameEntries(movement.entries, expected.entries), 'invalid_reversal', 'Reversal must exactly negate the referenced movement.');
    }
    if (movement.kind === 'batch_recall') {
      const next = applyBatchRecall(batches, positions, movement, movement.sequence);
      batches = next.batches;
      positions = next.positions;
    } else {
      batches = advanceBatchFacts(batches, movement.entries, movement.sequence);
      positions = projectPositions(positions, movement, manifest.items, true);
    }
    validateRecallConsistency(batches, positions);
    committed.push(movement);
    movementIds.add(movement.id); operationIds.add(movement.operation.id); requestKeys.add(movement.operation.requestKey);
  }
  return new VerifiedLedger(contextToken, {
    ledgerId: manifest.ledgerId, throughSequence: committed.length, positions,
    manifest: stableManifest, manifestFingerprint: fingerprint, history: committed, batches
  }) as unknown as ValidatedLedgerContext;
}
export function createCheckpoint(context: ValidatedLedgerContext): StockCheckpoint {
  assertValidatedContext(context);
  return immutableCopy({
    schemaVersion: 1 as const, ledgerId: context.ledgerId, throughSequence: context.throughSequence,
    positions: context.positions, manifestFingerprint: context.manifestFingerprint,
    historyFingerprint: canonicalSource(context.history), batches: context.batches
  });
}
export function validateCheckpoint(checkpoint: StockCheckpoint, history: readonly StockMovement[], manifest: StockPolicyManifest): ValidatedLedgerContext {
  requireStock(checkpoint && checkpoint.schemaVersion === 1 && checkpoint.ledgerId === manifest.ledgerId,
    'invalid_checkpoint', 'Unsupported or foreign checkpoint.');
  requireStock(Number.isSafeInteger(checkpoint.throughSequence) && checkpoint.throughSequence >= 0 &&
    checkpoint.throughSequence <= history.length, 'invalid_checkpoint', 'Checkpoint is outside the supplied history.');
  replayLedger(history, manifest);
  const expected = replayLedger(history.slice(0, checkpoint.throughSequence), manifest);
  const entries = (positions: StockProjection['positions']) => positions.map(p => canonicalSource(p)).sort();
  requireStock(checkpoint.manifestFingerprint === expected.manifestFingerprint &&
    checkpoint.historyFingerprint === canonicalSource(expected.history) && canonicalSource(checkpoint.batches) === canonicalSource(expected.batches),
    'checkpoint_mismatch', 'Checkpoint policy or historical facts disagree with history.');
  requireStock(Array.isArray(checkpoint.positions) &&
    canonicalSource(entries(checkpoint.positions)) === canonicalSource(entries(expected.positions)),
  'checkpoint_mismatch', 'Checkpoint disagrees with committed history; review is required.');
  return expected;
}
export function validateProjectionConsistency(projection: StockProjection, history: readonly StockMovement[], manifest: StockPolicyManifest): void {
  const expected = replayLedger(history, manifest);
  requireStock(projection.ledgerId === expected.ledgerId && projection.throughSequence === expected.throughSequence &&
    canonicalSource(projection.positions) === canonicalSource(expected.positions), 'projection_mismatch', 'Projection must match the complete supplied history.');
}

/** Low-level, detached simulation only. Cannot produce a ValidatedLedgerContext. */
export function projectMovement(positions: readonly StockPosition[], plan: StockMovementPlan, items: readonly StockItem[]): readonly StockPosition[] {
  return projectPositions(positions, plan, items);
}

/** Validate positions before planning; callers cannot inject duplicate/negative buckets. */
export function validatePositions(positions: readonly StockPosition[], items: readonly StockItem[]): void {
  const catalog = stockItemMap(items);
  const keys = new Set<string>();
  const totals = new Map<string, number>();
  const lots = new Map<string, string>();
  for (const p of positions) {
    assertPositionKey(p, catalog);
    const item = catalog.get(p.itemId)!;
    const units = positiveQuantityUnits(p.quantity, item);
    const key = positionKey(p);
    requireStock(!keys.has(key), 'duplicate_position', 'Duplicate position buckets are not allowed.');
    keys.add(key);
    if (p.batchId !== null) {
      const identity = JSON.stringify([p.itemId, p.manufactureDate, p.expiryDate]);
      requireStock(!lots.has(p.batchId) || lots.get(p.batchId) === identity,
        'inconsistent_batch', 'A batch must retain its item and dates across all locations and restrictions.');
      lots.set(p.batchId, identity);
    }
    const total = (totals.get(item.id) ?? 0) + units;
    quantityFromUnits(total, item);
    totals.set(item.id, total);
  }
}

function conservationKey(entry: StockMovementEntry, kind: StockMovementPlan['kind']): string {
  const p = entry.position;
  if (kind === 'relocate') {
    return JSON.stringify([p.itemId, p.batchId, p.manufactureDate, p.expiryDate, p.recalled, p.quarantined]);
  }
  // Reclassification may assign lots or change restrictions, but never change location or item.
  return JSON.stringify([p.itemId, p.location.kind, p.location.kind === 'warehouse' ? p.location.warehouseId : p.location.transferId]);
}
export function validateStockConservation(plan: StockMovementPlan, items: readonly StockItem[]): void {
  const catalog = stockItemMap(items);
  requireStock(plan && ['opening', 'receipt', 'issue', 'relocate', 'reclassify', 'reversal', 'batch_recall'].includes(plan.kind),
    'invalid_movement', 'Unknown movement kind.');
  if (plan.kind === 'batch_recall') {
    requireStock(Array.isArray(plan.entries) && plan.entries.length === 0 && plan.reversalOf === undefined &&
      plan.batchStatus?.status === 'recalled' && validId(plan.batchStatus.batchId) && catalog.has(plan.batchStatus.itemId),
    'invalid_recall', 'A recall requires a known item, batch ID and recalled status, without quantity entries or reversal.');
    return;
  }
  requireStock(plan.batchStatus === undefined, 'invalid_movement', 'Only batch recall events may carry batch status.');
  requireStock(Array.isArray(plan.entries) && plan.entries.length > 0, 'invalid_movement', 'Movement entries are required.');
  requireStock(plan.kind === 'reversal' ? validId(plan.reversalOf?.movementId) : plan.reversalOf === undefined,
    'invalid_reversal', 'Only reversals may contain a reversal reference.');
  const keys = new Set<string>();
  const balances = new Map<string, number>();
  for (const entry of plan.entries) {
    requireStock(entry && entry.position, 'invalid_movement', 'Position required.');
    assertPositionKey(entry.position, catalog);
    const units = quantityUnits(entry.delta, catalog.get(entry.position.itemId)!);
    requireStock(units !== 0, 'invalid_quantity', 'Zero movement entries are not permitted.');
    const key = positionKey(entry.position);
    requireStock(!keys.has(key), 'duplicate_position', 'Aggregate each position into one movement entry.');
    keys.add(key);
    if (plan.kind === 'opening' || plan.kind === 'receipt') {
      requireStock(units > 0, 'invalid_movement', 'Incoming movements must increase stock.');
    }
    if (plan.kind === 'issue') requireStock(units < 0, 'invalid_movement', 'Issues must decrease stock.');
    const group = conservationKey(entry, plan.kind);
    const sum = (balances.get(group) ?? 0) + units;
    requireStock(Number.isSafeInteger(sum), 'quantity_overflow', 'Movement sum exceeds safe precision.');
    balances.set(group, sum);
  }
  if (plan.kind === 'relocate' || plan.kind === 'reclassify') {
    requireStock([...balances.values()].every(sum => sum === 0), 'stock_not_conserved', 'Internal movements must conserve each stock group.');
  }
}

/** Applies a plan to detached positions only. No mutation of caller state or persistence. */
function projectPositions(positions: readonly StockPosition[], plan: StockMovementPlan, items: readonly StockItem[], allowReversal = false): readonly StockPosition[] {
  requireStock(plan.kind !== 'batch_recall', 'invalid_context', 'Batch status events require full history context.');
  requireStock(plan.kind !== 'reversal' || allowReversal, 'unvalidated_reversal', 'Reversals require a validated history context.');
  validatePositions(positions, items);
  validateStockConservation(plan, items);
  const catalog = stockItemMap(items);
  const result = new Map(positions.map(p => [positionKey(p), p]));
  for (const entry of plan.entries) {
    const key = positionKey(entry.position);
    const item = catalog.get(entry.position.itemId)!;
    const next = quantityUnits(result.get(key)?.quantity ?? 0, item) + quantityUnits(entry.delta, item);
    requireStock(next >= 0, 'insufficient_stock', `Insufficient stock for item ${item.id} at the specified position.`);
    if (next === 0) result.delete(key);
    else result.set(key, { ...entry.position, quantity: quantityFromUnits(next, item) });
  }
  const projected = [...result.values()].sort((a, b) => compareText(positionKey(a), positionKey(b)));
  validatePositions(projected, items);
  return immutableCopy(projected);
}
