import {
  canonicalSource, compareText, isStockDate, manifestFingerprint, quantityUnits,
  requireStock, stockItemMap, StockValidationError, validId,
  type ProposedStockCorrection, type ReconciliationIssue, type ReconciliationSource,
  type StockPolicyManifest, type StockReconciliationPreview
} from './model';
import { createReconciliationPreview, isReconciliationPreviewStale } from './reconciliation';

/** Null means evidence was not supplied. An empty array does not prove complete history. */
export interface ReconciliationEvidence {
  readonly transfers: readonly unknown[] | null;
  readonly adjustments: readonly unknown[] | null;
}

export interface ReconciliationReviewIssue extends ReconciliationIssue {
  readonly evidenceKind: 'transfer' | 'adjustment' | null;
  readonly sourceIndex: number | null;
  readonly proposalIndex: number | null;
}

export interface ReconciliationEvidenceRow {
  readonly kind: 'transfer' | 'adjustment';
  readonly sourceIndex: number;
  readonly recordId: string | null;
  readonly itemId: string | null;
  readonly raw: unknown;
  readonly recordedQuantity: unknown;
  /** A document is not proof of current transit, quarantine or warehouse positions. */
  readonly verifiedPositionQuantity: null;
  readonly issues: readonly ReconciliationReviewIssue[];
}

export interface ReconciliationReview {
  readonly source: ReconciliationSource;
  readonly policyManifest: StockPolicyManifest | null;
  /** Unchanged core findings; supplemental evidence never replaces them. */
  readonly corePreview: StockReconciliationPreview;
  readonly evidence: readonly ReconciliationEvidenceRow[];
  readonly requestedProposals: readonly ProposedStockCorrection[];
  readonly proposalAssessment: StockReconciliationPreview['proposalAssessment'];
  readonly issues: readonly ReconciliationReviewIssue[];
  readonly unresolvedItemIds: readonly string[];
  readonly unresolvedWorkspaceIssues: readonly (ReconciliationIssue | ReconciliationReviewIssue)[];
  /** Content freshness only: neither authorization nor proof of physical accuracy. */
  readonly fingerprint: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Limits apply independently to the combined current-input envelope and to the whole
 * supplied/generated review. A generated review that exceeds them is also rejected,
 * so successful creation never returns a review too large for this boundary.
 * Values count the root and every expanded occurrence; strings include property names
 * (including array indices), measured in UTF-16 code units. Array length is structural.
 * Limits reject the entire operation: no truncation or partial result. */
const DATA_LIMITS = { containers: 64, values: 100_000, stringUnits: 4_000_000 } as const;

/** Contract: inert, same-realm plain records (also null-prototype records) and dense
 * ordinary arrays; own enumerable data fields only. Primitives: null, undefined,
 * boolean, string and number, including NaN, +/-Infinity and signed zero. BigInt,
 * symbol values/keys and functions are rejected, never coerced or discarded.
 * Shared objects are expanded into independent copies per occurrence, in sorted-key
 * order, and charged each time. Ancestor cycles are rejected; alias identity is not
 * stock evidence. Caller methods/getters on ordinary objects are never invoked.
 *
 * Proxies are outside this contract, NOT reliably detected. Reflection can execute
 * their traps, cause side effects or return inconsistent data before a snapshot exists.
 * A successful snapshot is not proof that the caller was inert or atomically observed.
 * Limits cannot bound trap execution or reflection's temporary key allocation.
 * Assume unmodified standard built-ins; overridden global prototypes are unsupported. */
function snapshotData<T>(input: T): T {
  const errors = new WeakSet<object>();
  function check(condition: unknown, code: string, message: string): asserts condition {
    if (!condition) {
      const error = new StockValidationError(code, message);
      errors.add(error);
      throw error;
    }
  }
  let values = 0;
  let stringUnits = 0;
  const ancestors = new Set<object>();
  const string = (value: string) => {
    stringUnits += value.length;
    check(stringUnits <= DATA_LIMITS.stringUnits, 'review_input_limit', 'Review data exceeds 4000000 string code units.');
  };
  const copy = (value: unknown): unknown => {
    check(++values <= DATA_LIMITS.values, 'review_input_limit', 'Review data exceeds 100000 visited values.');
    if (typeof value === 'string') { string(value); return value; }
    if (value === null || value === undefined || typeof value === 'boolean' || typeof value === 'number') return value;
    check(typeof value === 'object', 'invalid_review_input', 'Expected ordinary data; BigInt, symbols and functions are unsupported.');
    const object = value as object;
    check(!ancestors.has(object), 'invalid_review_input', 'Cyclic review data is unsupported.');
    check(ancestors.size < DATA_LIMITS.containers, 'review_input_limit', 'Review data exceeds 64 nested containers.');
    const array = Array.isArray(object);
    const prototype = Object.getPrototypeOf(object);
    check(array ? prototype === Array.prototype : prototype === Object.prototype || prototype === null,
      'invalid_review_input', 'Expected a plain record or ordinary array; custom prototypes and Array subclasses are unsupported.');
    const length = array ? Object.getOwnPropertyDescriptor(object, 'length') : null;
    check(!array || length && 'value' in length && Number.isSafeInteger(length.value) && length.value >= 0,
      'invalid_review_input', 'Invalid array length.');
    const size: number = length?.value ?? 0;
    check(size <= DATA_LIMITS.values - values, 'review_input_limit', 'Array exceeds the remaining visited-value budget.');
    const keys = Reflect.ownKeys(object);
    check(!array || keys.length === size + 1, 'invalid_review_input', 'Sparse arrays and extra array properties are unsupported.');
    check(keys.length - (array ? 1 : 0) <= DATA_LIMITS.values - values,
      'review_input_limit', 'Record exceeds the remaining visited-value budget.');
    const names: string[] = [];
    for (const key of keys) {
      if (array && key === 'length') continue;
      check(typeof key === 'string' && (!array || /^(0|[1-9]\d*)$/.test(key) && Number(key) < size),
        'invalid_review_input', 'Symbol keys and extra array properties are unsupported.');
      string(key);
      names.push(key);
    }
    names.sort(compareText);
    const result: Record<string, unknown> | unknown[] = array ? [] : Object.create(null);
    ancestors.add(object);
    for (const key of names) {
      const descriptor = Object.getOwnPropertyDescriptor(object, key);
      check(descriptor && descriptor.enumerable && 'value' in descriptor,
        'invalid_review_input', 'Accessors, hidden fields and inconsistent descriptors are unsupported.');
      Object.defineProperty(result, key, { value: copy(descriptor.value), enumerable: true, writable: true, configurable: true });
    }
    ancestors.delete(object);
    return Object.freeze(result);
  };
  try { return copy(input) as T; }
  catch (error) {
    if (error !== null && typeof error === 'object' && errors.has(error)) throw error;
    // Do not inspect/coerce the thrown value: it may itself be executable data.
    throw new StockValidationError('invalid_review_input', 'Review data could not be inspected; unsupported objects may throw during reflection.');
  }
}

function validateInputs(
  source: ReconciliationSource, manifest: StockPolicyManifest | null,
  evidence: ReconciliationEvidence, proposals: readonly ProposedStockCorrection[]
): void {
  requireStock(isRecord(source), 'invalid_review_input', 'Source must be a reconciliation record.');
  requireStock(manifest === null || isRecord(manifest), 'invalid_manifest', 'Supply an explicit policy manifest or null for missing policy.');
  if (manifest !== null) {
    // The core manifest factory has a default version; a review must never infer it.
    requireStock(Number.isSafeInteger(manifest.version) && manifest.version > 0,
      'invalid_manifest', 'An explicit positive policy version is required.');
    manifestFingerprint(manifest);
  }
  requireStock(isRecord(evidence) && [evidence.transfers, evidence.adjustments].every(rows => rows === null || Array.isArray(rows)),
    'invalid_review_input', 'Evidence requires transfers and adjustments arrays, or explicit null for unavailable evidence.');
  requireStock(Array.isArray(proposals) && proposals.every(p => isRecord(p) &&
    typeof p.target === 'string' && typeof p.itemId === 'string' && typeof p.reason === 'string' &&
    typeof p.proposedQuantity === 'number' && (p.warehouseId === null || typeof p.warehouseId === 'string') &&
    (p.batchId === null || typeof p.batchId === 'string')),
  'invalid_review_input', 'Proposals must be an array of complete correction records.');
}

/** Both entry points use exactly the same snapshot and core source validation. */
function prepareInputs(source: ReconciliationSource, policyManifest: StockPolicyManifest | null,
  evidence: ReconciliationEvidence, proposals: readonly ProposedStockCorrection[]) {
  const data = snapshotData({ source, policyManifest, evidence, proposals });
  validateInputs(data.source, data.policyManifest, data.evidence, data.proposals);
  const corePreview = createReconciliationPreview(data.source, data.policyManifest?.items ?? []);
  return { ...data, corePreview };
}

/** Validate the entire ordinary-data review shape, not its authenticity or accuracy.
 * In particular, matching fingerprints in a fabricated well-shaped review prove nothing. */
function validateReview(review: ReconciliationReview): void {
  const nullableString = (v: unknown) => v === null || typeof v === 'string';
  const index = (v: unknown) => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
  const nullableIndex = (v: unknown) => v === null || index(v);
  const quantity = (v: unknown) => v === null || typeof v === 'number' && Number.isFinite(v);
  const list = (v: unknown, predicate: (row: unknown) => boolean) => Array.isArray(v) && v.every(predicate);
  const strings = (v: unknown) => list(v, row => typeof row === 'string');
  const issue = (v: unknown) => isRecord(v) && typeof v.code === 'string' && typeof v.explanation === 'string' &&
    nullableString(v.itemId) && nullableString(v.warehouseId);
  const reviewIssueShape = (v: unknown) => issue(v) && isRecord(v) &&
    (v.evidenceKind === null || v.evidenceKind === 'transfer' || v.evidenceKind === 'adjustment') &&
    nullableIndex(v.sourceIndex) && nullableIndex(v.proposalIndex);
  const comparison = (v: unknown) => isRecord(v) && typeof v.itemId === 'string' && nullableString(v.warehouseId) &&
    quantity(v.itemQuantity) && quantity(v.warehouseQuantity) && quantity(v.batchQuantity) && v.unbatchedQuantity === null;
  const assessment = (v: unknown) => v === 'not_requested' || v === 'blocked' || v === 'consistent_with_assessed_records';
  const correction = (v: unknown) => isRecord(v) && typeof v.target === 'string' && ['item', 'warehouse', 'batch'].includes(v.target) &&
    typeof v.itemId === 'string' && nullableString(v.warehouseId) && nullableString(v.batchId) &&
    typeof v.proposedQuantity === 'number' && Number.isFinite(v.proposedQuantity) && typeof v.reason === 'string' &&
    quantity(v.currentQuantity) && quantity(v.delta);
  requireStock(isRecord(review) && typeof review.fingerprint === 'string' && assessment(review.proposalAssessment) &&
    list(review.unresolvedItemIds, validId) && list(review.issues, reviewIssueShape) && list(review.unresolvedWorkspaceIssues, issue) &&
    list(review.evidence, row => isRecord(row) && (row.kind === 'transfer' || row.kind === 'adjustment') && index(row.sourceIndex) &&
      nullableString(row.recordId) && nullableString(row.itemId) && Object.hasOwn(row, 'raw') && Object.hasOwn(row, 'recordedQuantity') &&
      row.verifiedPositionQuantity === null && list(row.issues, reviewIssueShape)),
  'invalid_review', 'Supplied review has invalid structure.');
  const core = review.corePreview;
  requireStock(isRecord(core) && validId(core.workspaceId) && index(core.sourceRevision) && typeof core.sourceFingerprint === 'string' &&
    list(core.comparisons, comparison) && list(core.proposedComparisons, comparison) && list(core.proposedCorrections, correction) &&
    list(core.issues, issue) && list(core.proposalIssues, issue) && list(core.unresolvedWorkspaceIssues, issue) && strings(core.unresolvedItemIds) &&
    assessment(core.proposalAssessment) && isRecord(core.coverage) && strings(core.coverage.assessed) && strings(core.coverage.notAssessed) &&
    core.migrationAssessment === 'not_assessed' && core.migrationReady === false && core.approvalImplemented === false,
  'invalid_review', 'Supplied core preview has invalid structure.');
  validateInputs(review.source, review.policyManifest, { transfers: null, adjustments: null }, review.requestedProposals);
  createReconciliationPreview(review.source, review.policyManifest?.items ?? []);
}

function reviewIssue(code: string, explanation: string, itemId: string | null = null,
  warehouseId: string | null = null, evidenceKind: ReconciliationReviewIssue['evidenceKind'] = null,
  sourceIndex: number | null = null, proposalIndex: number | null = null): ReconciliationReviewIssue {
  return { code, explanation, itemId, warehouseId, evidenceKind, sourceIndex, proposalIndex };
}

function inspectEvidence(
  source: ReconciliationSource, manifest: StockPolicyManifest | null, evidence: ReconciliationEvidence
): { rows: ReconciliationEvidenceRow[]; issues: ReconciliationReviewIssue[] } {
  const catalog = stockItemMap(manifest?.items ?? []);
  const rows: ReconciliationEvidenceRow[] = [];
  const issues: ReconciliationReviewIssue[] = [];
  for (const kind of ['transfer', 'adjustment'] as const) {
    const records = kind === 'transfer' ? evidence.transfers : evidence.adjustments;
    issues.push(reviewIssue('unverified_evidence_coverage', records === null
      ? `${kind} evidence was not supplied; coverage and current positions are unknown.`
      : `Supplied ${kind} documents do not establish complete history or current stock positions.`, null, null, kind));
    if (records === null) continue;
    const counts = new Map<string, number>();
    for (const raw of records) if (isRecord(raw) && validId(raw.id)) counts.set(raw.id, (counts.get(raw.id) ?? 0) + 1);
    records.forEach((raw, sourceIndex) => {
      const record = isRecord(raw) ? raw : null;
      const itemId = record && typeof record.itemId === 'string' ? record.itemId : null;
      const recordId = record && typeof record.id === 'string' ? record.id : null;
      const rowIssues: ReconciliationReviewIssue[] = [];
      const issue = (code: string, message: string, warehouseId: string | null = null) =>
        rowIssues.push(reviewIssue(code, message, itemId, warehouseId, kind, sourceIndex));
      if (!record) issue('malformed_evidence', 'Evidence is not a record; its original value is retained for investigation.');
      else {
        if (!validId(record.id)) issue('invalid_evidence_id', 'Evidence ID is missing or invalid; source index preserves this record.');
        else if ((counts.get(record.id) ?? 0) > 1) issue('duplicate_evidence_id', 'Duplicate document ID; no records are merged or selected.');
        const owners = source.items.filter(item => item.id === itemId);
        if (!validId(itemId) || owners.length !== 1) issue('unresolved_evidence_item', 'Item reference is missing, invalid or ambiguous.');
        const locationFields = kind === 'transfer' ? ['sourceWarehouseId', 'destWarehouseId'] : ['warehouseId'];
        for (const field of locationFields) {
          const id = record[field];
          if (!validId(id) || source.warehouses.filter(w => w.id === id).length !== 1) {
            issue('unresolved_evidence_warehouse', `${field} is missing, invalid or ambiguous.`, typeof id === 'string' ? id : null);
          }
        }
        if (kind === 'transfer' && validId(record.sourceWarehouseId) && record.sourceWarehouseId === record.destWarehouseId) {
          issue('ambiguous_transfer_location', 'Transfer source and destination are the same warehouse.', record.sourceWarehouseId);
        }
        if (!isStockDate(record.date)) issue('unknown_evidence_date', 'Document date is missing or invalid; no date is inferred.');
        const policy = itemId === null ? undefined : catalog.get(itemId);
        if (!policy || owners.length !== 1 || owners[0].unit !== policy.unit) {
          issue('unverified_quantity_policy', 'Quantity precision and base unit cannot be verified for this document.');
        }
        if (typeof record.quantity !== 'number' || !Number.isFinite(record.quantity) || kind === 'transfer' && record.quantity <= 0) {
          issue('invalid_evidence_quantity', 'Recorded quantity is missing, nonfinite or invalid for a transfer; it is retained unchanged.');
        } else if (policy && owners.length === 1 && owners[0].unit === policy.unit) {
          try { quantityUnits(record.quantity, policy); }
          catch (error) {
            if (!(error instanceof StockValidationError)) throw error;
            issue('invalid_evidence_quantity', `Recorded quantity fails the supplied policy: ${error.message}`);
          }
        }
        if (kind === 'transfer') {
          if (typeof record.status !== 'string' || !['pending', 'transit', 'received', 'cancelled'].includes(record.status)) {
            issue('invalid_transfer_status', 'Transfer status is missing or unsupported.');
          }
          issue('unverified_transfer_position', 'Transfer status and quantity do not prove posting or a current in-transit position.');
        } else {
          if (typeof record.type !== 'string' || !['damage', 'theft', 'return', 'correction'].includes(record.type)) issue('invalid_adjustment_type', 'Adjustment type is missing or unsupported.');
          if (record.disposition !== undefined && (typeof record.disposition !== 'string' || !['Quarantined', 'Scrapped', 'Returned to Supplier', 'Sold at Discount', 'Repaired'].includes(record.disposition))) {
            issue('invalid_adjustment_disposition', 'Adjustment disposition is unsupported.');
          }
          if (record.disposition === 'Quarantined') issue('quarantine_position_unknown', 'Quarantine evidence does not establish current physical quantity or overlap with other restrictions.');
          issue('unverified_adjustment_position', 'Signed adjustment quantity is a document claim, not a verified stock delta or restricted position.');
        }
        issue('allocation_evidence_unverified', 'Warehouse and batch allocations are not proven by this document; no batch linkage is inferred.');
      }
      rows.push({ kind, sourceIndex, recordId, itemId, raw, recordedQuantity: record?.quantity,
        verifiedPositionQuantity: null, issues: rowIssues });
      issues.push(...rowIssues);
    });
  }
  return { rows, issues };
}

/** Pure review of caller-supplied records. Never generates proposals, movements or writes.
 * Core source structure remains mandatory; malformed supplemental rows are retained.
 * All proposals remain visible even when policy absence prevents a combined assessment. */
export function createReconciliationReview(
  source: ReconciliationSource, policyManifest: StockPolicyManifest | null,
  evidence: ReconciliationEvidence, proposals: readonly ProposedStockCorrection[] = []
): ReconciliationReview {
  const prepared = prepareInputs(source, policyManifest, evidence, proposals);
  ({ source, policyManifest, evidence, proposals } = prepared);
  const items = policyManifest?.items ?? [];
  let corePreview = prepared.corePreview;
  const { rows, issues } = inspectEvidence(source, policyManifest, evidence);
  const catalog = stockItemMap(items);
  const missingPolicy = proposals.some(p => !catalog.has(p.itemId));
  let proposalAssessment = corePreview.proposalAssessment;
  if (proposals.length && missingPolicy) {
    proposalAssessment = 'blocked';
    proposals.forEach((p, index) => issues.push(reviewIssue(
      catalog.has(p.itemId) ? 'proposal_set_deferred' : 'proposal_policy_missing',
      'Combined proposal assessment is blocked by missing policy; this request is retained without inferring precision or a correction.',
      p.itemId, p.warehouseId, null, null, index)));
  } else if (proposals.length) {
    try {
      corePreview = createReconciliationPreview(source, items, proposals);
      proposalAssessment = corePreview.proposalAssessment;
    } catch (error) {
      if (!(error instanceof StockValidationError)) throw error;
      proposalAssessment = 'blocked';
      proposals.forEach((p, index) => issues.push(reviewIssue('proposal_set_invalid',
        `Combined proposal assessment rejected (${error.code}): ${error.message} All requests remain unassessed and retained.`,
        p.itemId, p.warehouseId, null, null, index)));
    }
  }
  const allIssues = [...corePreview.issues, ...corePreview.proposalIssues, ...issues];
  return snapshotData({ source, policyManifest, corePreview, evidence: rows, requestedProposals: proposals,
    proposalAssessment, issues,
    unresolvedItemIds: [...new Set(allIssues.flatMap(i => validId(i.itemId) ? [i.itemId] : []))].sort(compareText),
    // Keep original identifiers and provenance. Workspace classification is not erasure.
    unresolvedWorkspaceIssues: allIssues.filter(i => !validId(i.itemId) ||
      i.warehouseId !== null && !validId(i.warehouseId) || i.code === 'invalid_evidence_id' || i.code === 'invalid_batch_id'),
    fingerprint: canonicalSource({ source, policyManifest, evidence, proposals }) });
}

/** Both the complete review and current inputs must satisfy the ordinary-data boundary.
 * Invalid input throws; valid changed content returns true. A well-shaped review is
 * still unauthenticated. False cannot establish approval, atomicity or stock accuracy. */
export function isReconciliationReviewStale(
  review: ReconciliationReview, source: ReconciliationSource, policyManifest: StockPolicyManifest | null,
  evidence: ReconciliationEvidence, proposals: readonly ProposedStockCorrection[] = []
): boolean {
  review = snapshotData(review);
  validateReview(review);
  ({ source, policyManifest, evidence, proposals } = prepareInputs(source, policyManifest, evidence, proposals));
  return isReconciliationPreviewStale(review.corePreview, source, policyManifest?.items ?? []) ||
    review.fingerprint !== canonicalSource({ source, policyManifest, evidence, proposals });
}
