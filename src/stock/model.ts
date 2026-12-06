import type { Batch, InventoryItem, StockLevel, Warehouse } from '../types';

/** Pure contracts. No live store, storage, ID generation or system clock dependency. */
export interface StockItem extends Readonly<Pick<InventoryItem, 'id' | 'unit'>> {
  readonly quantityPolicy: {
    readonly kind: 'measurable' | 'indivisible';
    readonly decimalPlaces: number;
  };
}

/** One explicit, immutable interpretation of quantities for this ledger version.
 * Version transitions/conversions are not implemented by these foundations. */
export interface StockPolicyManifest {
  readonly schemaVersion: 1;
  readonly ledgerId: string;
  readonly version: number;
  readonly items: readonly StockItem[];
}

export type StockLocation =
  | { readonly kind: 'warehouse'; readonly warehouseId: string }
  | { readonly kind: 'transit'; readonly transferId: string };

/** Null dates mean unverified, never an invented receipt/manufacturing date. */
export interface StockPositionKey {
  readonly itemId: string;
  readonly location: StockLocation;
  readonly batchId: string | null;
  readonly manufactureDate: string | null;
  readonly expiryDate: string | null;
  readonly recalled: boolean;
  readonly quarantined: boolean;
}

export interface StockPosition extends StockPositionKey {
  readonly quantity: number;
}

export interface WarehouseAllocation {
  readonly itemId: string;
  readonly warehouseId: string;
  readonly quantity: number;
  readonly positions: readonly StockPosition[];
}
export interface WarehouseAllocationReadiness {
  readonly itemId: string;
  readonly warehouseId: string;
  readonly physicallyEligibleQuantity: number;
  readonly executableQuantity: number;
  readonly blockers: readonly { readonly code: 'unknown_manufacture_date'; readonly batchId: string }[];
}
export type BatchAllocation = StockPosition & { readonly batchId: string };
export type UnbatchedAllocation = StockPosition & { readonly batchId: null };

export interface StockOperationIdentity {
  readonly id: string;
  /** Stable caller-supplied identity of the request, not a newly generated retry ID. */
  readonly requestKey: string;
}
export interface MovementMetadata {
  readonly actorId: string;
  readonly reason: string;
  readonly reference: string;
  readonly committedAt: string;
}
export interface ReversalReference {
  readonly movementId: string;
}
export interface StockMovementEntry {
  readonly position: StockPositionKey;
  readonly delta: number;
}
export type StockMovementKind = 'opening' | 'receipt' | 'issue' | 'relocate' | 'reclassify' | 'reversal' | 'batch_recall';
export interface StockMovementPlan {
  readonly kind: StockMovementKind;
  readonly entries: readonly StockMovementEntry[];
  readonly reversalOf?: ReversalReference;
  /** Quantity-neutral, batch-wide and one-way. Recall release is not supported. */
  readonly batchStatus?: { readonly batchId: string; readonly itemId: string; readonly status: 'recalled' };
}
/** One atomic operation is represented by one aggregate movement, with multiple entries. */
export interface StockMovement extends StockMovementPlan {
  readonly id: string;
  readonly ledgerId: string;
  readonly sequence: number;
  readonly status: 'committed';
  readonly operation: StockOperationIdentity;
  readonly metadata: MovementMetadata;
  readonly manifestFingerprint: string;
}
export interface StockProjection {
  readonly ledgerId: string;
  readonly throughSequence: number;
  readonly positions: readonly StockPosition[];
}
declare const validatedLedgerContext: unique symbol;
export interface HistoricalBatchFact {
  readonly batchId: string;
  readonly itemId: string;
  readonly manufactureDate: string | null;
  readonly expiryDate: string | null;
  readonly firstSequence: number;
  readonly recalled: boolean;
  readonly recalledAtSequence: number | null;
}
export interface ValidatedLedgerContext extends StockProjection {
  readonly [validatedLedgerContext]: true;
  readonly manifest: StockPolicyManifest;
  readonly manifestFingerprint: string;
  readonly history: readonly StockMovement[];
  readonly batches: readonly HistoricalBatchFact[];
}
/** Checkpoints are untrusted caches: validation replays their complete history prefix. */
export interface StockCheckpoint extends StockProjection {
  readonly schemaVersion: 1;
  readonly manifestFingerprint: string;
  readonly historyFingerprint: string;
  readonly batches: readonly HistoricalBatchFact[];
}

export interface ReconciliationSource {
  readonly workspaceId: string;
  readonly revision: number;
  readonly items: readonly Readonly<Pick<InventoryItem, 'id' | 'unit' | 'currentStock'>>[];
  readonly warehouses: readonly Readonly<Pick<Warehouse, 'id'>>[];
  readonly stockLevels: readonly Readonly<StockLevel>[];
  readonly batches: readonly Readonly<Batch>[];
}
export interface ReconciliationIssue {
  readonly code: string;
  readonly itemId: string | null;
  readonly warehouseId: string | null;
  readonly explanation: string;
}
export interface ReconciliationComparison {
  readonly itemId: string;
  readonly warehouseId: string | null;
  readonly itemQuantity: number | null;
  readonly warehouseQuantity: number | null;
  readonly batchQuantity: number | null;
  /** Legacy data has no explicit unbatched records; a difference is not proof. */
  readonly unbatchedQuantity: null;
}
export interface ProposedStockCorrection {
  readonly target: 'item' | 'warehouse' | 'batch';
  readonly itemId: string;
  readonly warehouseId: string | null;
  readonly batchId: string | null;
  readonly proposedQuantity: number;
  readonly reason: string;
}
export interface StockCorrectionPreview extends ProposedStockCorrection {
  readonly currentQuantity: number | null;
  readonly delta: number | null;
}
export interface StockReconciliationPreview {
  readonly workspaceId: string;
  readonly sourceRevision: number;
  /** Exact canonical source content, not a security signature or approval token. */
  readonly sourceFingerprint: string;
  readonly comparisons: readonly ReconciliationComparison[];
  readonly issues: readonly ReconciliationIssue[];
  readonly proposedCorrections: readonly StockCorrectionPreview[];
  readonly unresolvedItemIds: readonly string[];
  /** Identity problems with no attributable item are never lost. */
  readonly unresolvedWorkspaceIssues: readonly ReconciliationIssue[];
  readonly proposalAssessment: 'not_requested' | 'blocked' | 'consistent_with_assessed_records';
  readonly proposalIssues: readonly ReconciliationIssue[];
  readonly proposedComparisons: readonly ReconciliationComparison[];
  readonly coverage: {
    readonly assessed: readonly string[];
    readonly notAssessed: readonly string[];
  };
  /** Matching legacy totals are insufficient evidence for an opening ledger. */
  readonly migrationAssessment: 'not_assessed';
  readonly migrationReady: false;
  readonly approvalImplemented: false;
}

export class StockValidationError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = 'StockValidationError';
  }
}
export function requireStock(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new StockValidationError(code, message);
}
export function validId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value === value.trim();
}
export function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
/** Calendar validation without parsing timezone-dependent Date objects. */
export function isStockDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return year > 0 && month >= 1 && month <= 12 && day >= 1 && day <= days[month - 1];
}
export function assertStockItem(item: StockItem): void {
  requireStock(item && validId(item.id) && validId(item.unit), 'invalid_item', 'An item ID and unit are required.');
  const p = item.quantityPolicy;
  requireStock(p && (p.kind === 'measurable' || p.kind === 'indivisible') &&
    Number.isInteger(p.decimalPlaces) && p.decimalPlaces >= 0 && p.decimalPlaces <= 6 &&
    (p.kind !== 'indivisible' || p.decimalPlaces === 0), 'invalid_precision', 'Specify unit precision from 0 to 6; indivisible goods require 0.');
}
export function stockItemMap(items: readonly StockItem[]): ReadonlyMap<string, StockItem> {
  requireStock(Array.isArray(items), 'invalid_items', 'Item policies must be an array.');
  const map = new Map<string, StockItem>();
  for (const item of items) {
    assertStockItem(item);
    requireStock(!map.has(item.id), 'duplicate_item', `Duplicate item ${item.id}.`);
    map.set(item.id, item);
  }
  return map;
}
export function createStockManifest(ledgerId: string, items: readonly StockItem[], version = 1): StockPolicyManifest {
  requireStock(validId(ledgerId) && Number.isSafeInteger(version) && version > 0, 'invalid_manifest', 'Explicit ledger identity and positive policy version are required.');
  stockItemMap(items);
  return immutableCopy({ schemaVersion: 1 as const, ledgerId, version, items: [...items].sort((a, b) => compareText(a.id, b.id)) });
}
export function manifestFingerprint(manifest: StockPolicyManifest): string {
  requireStock(manifest && manifest.schemaVersion === 1, 'invalid_manifest', 'Unsupported policy manifest.');
  return canonicalSource(createStockManifest(manifest.ledgerId, manifest.items, manifest.version));
}
export function positiveQuantityUnits(quantity: number, item: StockItem, allowZero = false): number {
  const units = quantityUnits(quantity, item);
  requireStock(allowZero ? units >= 0 : units > 0, 'invalid_quantity', 'A positive quantity is required.');
  return units;
}
/** Exact decimal-to-minor-unit conversion; never rounds invalid caller quantities. */
export function quantityUnits(quantity: number, item: StockItem): number {
  assertStockItem(item);
  requireStock(typeof quantity === 'number' && Number.isFinite(quantity), 'invalid_quantity', 'Quantity must be finite.');
  const [coefficient, exponentText] = Math.abs(quantity).toString().toLowerCase().split('e');
  const [whole, fraction = ''] = coefficient.split('.');
  const shift = item.quantityPolicy.decimalPlaces + Number(exponentText ?? 0) - fraction.length;
  let units = BigInt(whole + fraction);
  if (shift >= 0) units *= 10n ** BigInt(shift);
  else {
    const divisor = 10n ** BigInt(-shift);
    requireStock(units % divisor === 0n, 'quantity_precision', `Quantity does not match the precision of ${item.unit}.`);
    units /= divisor;
  }
  requireStock(units <= BigInt(Number.MAX_SAFE_INTEGER), 'quantity_overflow', 'Quantity exceeds safe integer precision.');
  return Number(units) * (quantity < 0 ? -1 : 1);
}
export function quantityFromUnits(units: number, item: StockItem): number {
  requireStock(Number.isSafeInteger(units), 'quantity_overflow', 'Quantity sum exceeds safe integer precision.');
  const quantity = units / 10 ** item.quantityPolicy.decimalPlaces;
  requireStock(quantityUnits(quantity, item) === units, 'quantity_overflow', 'Quantity cannot be represented safely.');
  return quantity;
}
export function positionKey(position: StockPositionKey): string {
  const location = position.location.kind === 'warehouse'
    ? ['warehouse', position.location.warehouseId] : ['transit', position.location.transferId];
  return JSON.stringify([position.itemId, location, position.batchId, position.manufactureDate,
    position.expiryDate, position.recalled, position.quarantined]);
}
export function assertPositionKey(position: StockPositionKey, items: ReadonlyMap<string, StockItem>): void {
  requireStock(position && items.has(position.itemId), 'unknown_item', 'Position must reference a known item.');
  const loc = position.location;
  requireStock(loc && ((loc.kind === 'warehouse' && validId(loc.warehouseId)) ||
    (loc.kind === 'transit' && validId(loc.transferId))), 'invalid_location', 'Explicit warehouse or transfer identity required.');
  requireStock(position.batchId === null || validId(position.batchId), 'invalid_batch', 'Batch ID must be explicit or null.');
  requireStock(position.manufactureDate === null || isStockDate(position.manufactureDate), 'invalid_date', 'Invalid manufacture date.');
  requireStock(position.expiryDate === null || isStockDate(position.expiryDate), 'invalid_date', 'Invalid expiry date.');
  requireStock(!position.manufactureDate || !position.expiryDate || position.manufactureDate <= position.expiryDate,
    'invalid_date', 'Expiry cannot precede manufacturing.');
  requireStock(typeof position.recalled === 'boolean' && typeof position.quarantined === 'boolean',
    'invalid_restriction', 'Restriction flags must be explicit booleans.');
}
/** Freeze only detached objects owned by this module, never caller input. */
export function immutableCopy<T>(value: T): T {
  if (Array.isArray(value)) return Object.freeze(value.map(entry => immutableCopy(entry))) as T;
  if (value !== null && typeof value === 'object') {
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, immutableCopy(entry)]))) as T;
  }
  return value;
}
export function canonicalSource(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalSource).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    return `{${Object.keys(value).sort(compareText).map(key =>
      `${JSON.stringify(key)}:${canonicalSource((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify([typeof value, String(value)]);
}
