import { afterEach, describe, expect, it, vi } from 'vitest';
import { INITIAL_INVENTORY, INITIAL_WAREHOUSES } from '../src/constants';
import { BACKUP_FORMAT, type BackupSnapshot } from '../src/persistence/snapshot';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { immutableCopy } from '../src/stock/model';
import { createReconciliationSession, mapReconciliationSnapshot, runReconciliationSession, getReconciliationViewState } from '../src/components/StockReconciliationPanel';
import { editReconciliationDraft, parseReconciliationDraft, type ReconciliationDraft, type ProposalDraft } from '../src/components/StockReconciliationPanel';
import { createReconciliationReview } from '../src/stock/reconciliationReview';

function fixture(): BackupSnapshot {
  return { format: BACKUP_FORMAT, schemaVersion: 1, appVersion: 'test', createdAt: '2026-01-01T00:00:00Z', revision: 7, localStorage: {}, data: {
    inventory: [{ ...INITIAL_INVENTORY[0], id: 'item', unit: 'kg', currentStock: 5 }],
    warehouses: [{ ...INITIAL_WAREHOUSES[0], id: 'w1' }, { ...INITIAL_WAREHOUSES[0], id: 'w2' }],
    stockLevels: [{ itemId: 'item', warehouseId: 'w1', quantity: 5 }],
    batches: [{ id: 'b1', batchNumber: 'LOT', itemId: 'item', warehouseId: 'w1', quantity: 4, manufactureDate: '', expiryDate: '' }],
    transfers: [{ id: 't1', itemId: 'item', sourceWarehouseId: 'w1', destWarehouseId: 'w2', quantity: 1, date: '2026-01-01', status: 'transit', carrier: '', trackingNumber: '' }],
    adjustments: [{ id: 'a1', itemId: 'item', warehouseId: 'w1', quantity: -1, date: '2026-01-01', type: 'damage', reason: 'Inspect', disposition: 'Quarantined' }],
    orders: [], categories: [], suppliers: [], customers: [], invoices: [], payments: [], purchaseOrders: [], salesOrders: [], staff: [], auditLogs: [], ewayBills: [], syncStatuses: [],
    adaptiveSettings: {}, notificationSettings: DEFAULT_NOTIFICATION_SETTINGS, taxSettings: DEFAULT_TAX_SETTINGS, ewbSettings: DEFAULT_EWAY_BILL_SETTINGS, userNotificationStates: {}
  } };
}
afterEach(() => vi.unstubAllGlobals());

describe('read-only reconciliation session', () => {
  it('starts not_run without inspecting stock or generating a review', () => {
    const session = createReconciliationSession('session-a');
    const snapshot = new Proxy({} as BackupSnapshot, { get() { throw new Error('Must not inspect before Run'); } });
    expect(getReconciliationViewState(session, snapshot)).toEqual({ kind: 'not_run' });
    expect(session.lastSuccessfulReview).toBeNull();
    expect(session.refreshError).toBeNull();
    expect(Object.isFrozen(session)).toBe(true);
  });
  it.each(['', ' ', ' padded'])('rejects invalid temporary identity %j', identity => {
    expect(() => createReconciliationSession(identity)).toThrow();
  });
  it('maps the six existing collections and revision exactly without inventing values', () => {
    const snapshot = fixture();
    const before = structuredClone(snapshot);
    const result = mapReconciliationSnapshot(snapshot, 'session-a');
    expect(result.source).toEqual({ workspaceId: 'session-a', revision: 7, items: snapshot.data.inventory,
      warehouses: snapshot.data.warehouses, stockLevels: snapshot.data.stockLevels, batches: snapshot.data.batches });
    expect(result.evidence).toEqual({ transfers: snapshot.data.transfers, adjustments: snapshot.data.adjustments });
    expect(Object.keys(result.source).sort()).toEqual(['batches', 'items', 'revision', 'stockLevels', 'warehouses', 'workspaceId']);
    expect(snapshot).toEqual(before);
  });
  it('never reads excluded timestamp, localStorage or unrelated collections', () => {
    const snapshot = fixture();
    for (const key of ['createdAt', 'localStorage']) Object.defineProperty(snapshot, key, { get() { throw new Error(`Unexpected ${key}`); } });
    Object.defineProperty(snapshot.data, 'salesOrders', { get() { throw new Error('Unexpected history access'); } });
    const session = runReconciliationSession(createReconciliationSession('session-a'), snapshot);
    expect(session.refreshError).toBeNull();
    expect(getReconciliationViewState(session, snapshot).kind).toBe('current');
  });
  it('Run produces a detached review with null policy, empty proposals and unresolved policy-dependent quantities', () => {
    const snapshot = fixture();
    const initial = createReconciliationSession('session-a');
    const session = runReconciliationSession(initial, snapshot);
    expect(initial.lastSuccessfulReview).toBeNull();
    expect(session.lastSuccessfulReview!.policyManifest).toBeNull();
    expect(session.lastSuccessfulReview!.requestedProposals).toEqual([]);
    expect(session.lastSuccessfulReview!.corePreview.proposedCorrections).toEqual([]);
    expect(session.lastSuccessfulReview!.corePreview.comparisons[0]).toMatchObject({ itemQuantity: null, warehouseQuantity: null, batchQuantity: null });
    expect(session.lastSuccessfulReview!.corePreview.issues.map(i => i.code)).toContain('missing_unit_policy');
    expect(session.lastSuccessfulReview!.source.items[0].currentStock).toBe(5);
    expect(getReconciliationViewState(session, snapshot).kind).toBe('current');
    snapshot.data.inventory[0].currentStock = 99;
    expect(session.lastSuccessfulReview!.source.items[0].currentStock).toBe(5);
    expect(Object.isFrozen(session.lastSuccessfulReview!.source.items[0])).toBe(true);
  });
  it.each(['item', 'warehouse', 'balance', 'batch', 'transfer', 'adjustment', 'revision'] as const)(
    'marks changed %s data stale without creating a new review', field => {
      const snapshot = fixture();
      const session = runReconciliationSession(createReconciliationSession('session-a'), snapshot);
      const oldReview = session.lastSuccessfulReview;
      const changed = structuredClone(snapshot);
      if (field === 'item') changed.data.inventory[0].currentStock = 6;
      if (field === 'warehouse') changed.data.warehouses[0].id = 'renamed';
      if (field === 'balance') changed.data.stockLevels[0].quantity = 6;
      if (field === 'batch') changed.data.batches[0].quantity = 3;
      if (field === 'transfer') changed.data.transfers[0].status = 'received';
      if (field === 'adjustment') changed.data.adjustments[0].disposition = 'Repaired';
      if (field === 'revision') changed.revision++;
      else expect(changed.revision).toBe(snapshot.revision);
      expect(getReconciliationViewState(session, changed)).toEqual({ kind: 'stale', review: oldReview });
      expect(session.lastSuccessfulReview).toBe(oldReview);
    });
  it('checks in-place content changes when explicitly evaluated, without revision or reference-only caching', () => {
    const snapshot = fixture();
    const session = runReconciliationSession(createReconciliationSession('session-a'), snapshot);
    snapshot.data.transfers[0].quantity = 2;
    expect(getReconciliationViewState(session, snapshot).kind).toBe('stale');
  });
  it('ignores timestamp-only changes and unrelated backup payload changes', () => {
    const snapshot = fixture();
    const session = runReconciliationSession(createReconciliationSession('session-a'), snapshot);
    const changed = { ...snapshot, createdAt: '2026-01-02T00:00:00Z', appVersion: 'other', localStorage: { opaque: 'changed' },
      data: { ...snapshot.data, adaptiveSettings: { unrelated: 2 } } };
    expect(getReconciliationViewState(session, changed).kind).toBe('current');
  });
  it('Refresh replaces the result explicitly, preserving the previous immutable review', () => {
    const snapshot = fixture();
    const first = runReconciliationSession(createReconciliationSession('session-a'), snapshot);
    const old = structuredClone(first);
    snapshot.data.inventory[0].currentStock = 6;
    const refreshed = runReconciliationSession(first, snapshot);
    expect(first).toEqual(old);
    expect(refreshed.workspaceId).toBe(first.workspaceId);
    expect(refreshed.lastSuccessfulReview).not.toBe(first.lastSuccessfulReview);
    expect(refreshed.lastSuccessfulReview!.source.items[0].currentStock).toBe(6);
    expect(getReconciliationViewState(refreshed, snapshot).kind).toBe('current');
  });
  it.each(['missingData', 'missingTransfers', 'nullBalances', 'invalidRevision'] as const)(
    'handles %s as invalid input and preserves the last successful review', field => {
      const snapshot = fixture();
      const first = runReconciliationSession(createReconciliationSession('session-a'), snapshot);
      const invalid = {
        missingData: { ...snapshot, data: undefined },
        missingTransfers: { ...snapshot, data: { ...snapshot.data, transfers: undefined } },
        nullBalances: { ...snapshot, data: { ...snapshot.data, stockLevels: null } },
        invalidRevision: { ...snapshot, revision: -1 }
      }[field] as unknown as BackupSnapshot;
      expect(getReconciliationViewState(first, invalid).kind).toBe('invalid_input');
      const failed = runReconciliationSession(first, invalid);
      expect(failed.refreshError).not.toBeNull();
      expect(failed.lastSuccessfulReview).toBe(first.lastSuccessfulReview);
      // Fixing source does not silently clear a failed explicit refresh.
      expect(getReconciliationViewState(failed, snapshot).kind).toBe('invalid_input');
      const recovered = runReconciliationSession(failed, snapshot);
      expect(recovered.refreshError).toBeNull();
      expect(getReconciliationViewState(recovered, snapshot).kind).toBe('current');
    });
  it('retains safely malformed individual evidence instead of silently filtering it', () => {
    const snapshot = fixture();
    const malformed = { ...snapshot, data: { ...snapshot.data, transfers: [null, ...snapshot.data.transfers] } } as unknown as BackupSnapshot;
    const session = runReconciliationSession(createReconciliationSession('session-a'), malformed);
    expect(session.refreshError).toBeNull();
    expect(session.lastSuccessfulReview!.evidence[0].raw).toBeNull();
    expect(session.lastSuccessfulReview!.evidence).toHaveLength(3);
  });
  it('can recover from a first-run failure without inventing a previous success', () => {
    const snapshot = fixture();
    const failed = runReconciliationSession(createReconciliationSession('session-a'), null as unknown as BackupSnapshot);
    expect(failed.lastSuccessfulReview).toBeNull();
    expect(getReconciliationViewState(failed, snapshot).kind).toBe('invalid_input');
    expect(getReconciliationViewState(runReconciliationSession(failed, snapshot), snapshot).kind).toBe('current');
  });
  it('starts a fresh independent session for a new mount instead of retaining results by user ID globally', () => {
    const first = runReconciliationSession(createReconciliationSession('mount-1'), fixture());
    const newMount = createReconciliationSession('mount-2');
    expect(getReconciliationViewState(newMount, fixture()).kind).toBe('not_run');
    expect(first.lastSuccessfulReview!.source.workspaceId).toBe('mount-1');
    expect(newMount.lastSuccessfulReview).toBeNull();
  });
  it('never writes to storage or alters inventory/history on success, freshness checks or failure', () => {
    const snapshot = immutableCopy(fixture());
    const before = structuredClone(snapshot);
    const forbidden = new Proxy({}, { get() { throw new Error('Storage access forbidden'); } });
    vi.stubGlobal('localStorage', forbidden); vi.stubGlobal('indexedDB', forbidden);
    const session = runReconciliationSession(createReconciliationSession('session-a'), snapshot);
    expect(getReconciliationViewState(session, snapshot).kind).toBe('current');
    const failed = runReconciliationSession(session, { ...snapshot, revision: -1 });
    expect(failed.lastSuccessfulReview).toBe(session.lastSuccessfulReview);
    expect(snapshot).toEqual(before);
  });
});

function proposalDraft(overrides: Partial<ProposalDraft> = {}): ProposalDraft {
  return { target: 'warehouse', itemId: 'item', warehouseId: { text: 'w1', isNull: false },
    batchId: { text: '', isNull: true }, proposedQuantity: '6', reason: 'Hypothesis A', ...overrides };
}
function policyDraft(): ReconciliationDraft {
  return { policyEnabled: true, ledgerId: 'caller-ledger', version: '2',
    items: [{ id: 'item', unit: 'kg', kind: 'measurable', decimalPlaces: '3' }], proposals: [] };
}
function reviewDraft(draft: ReconciliationDraft) {
  return runReconciliationSession(editReconciliationDraft(createReconciliationSession('draft-session'), draft), fixture());
}

describe('temporary policy and proposal drafts', () => {
  it('starts with an explicit null policy and empty proposals, without filling policy fields', () => {
    const session = createReconciliationSession('session');
    expect(parseReconciliationDraft(session.draft)).toEqual({ policyManifest: null, proposals: [] });
    expect(session.draft).toEqual({ policyEnabled: false, ledgerId: '', version: '', items: [], proposals: [] });
    expect(session.draftEdited).toBe(false);
  });
  it('passes the exact existing contracts without adding provenance or using a default version', () => {
    const draft = { ...policyDraft(), proposals: [proposalDraft()] };
    const parsed = parseReconciliationDraft(draft);
    expect(parsed).toEqual({ policyManifest: { schemaVersion: 1, ledgerId: 'caller-ledger', version: 2,
      items: [{ id: 'item', unit: 'kg', quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } }] },
    proposals: [{ target: 'warehouse', itemId: 'item', warehouseId: 'w1', batchId: null, proposedQuantity: 6, reason: 'Hypothesis A' }] });
    expect(Object.isFrozen(parsed.proposals[0])).toBe(true);
    const { source, evidence } = mapReconciliationSnapshot(fixture(), 'draft-session');
    expect(reviewDraft(draft).lastSuccessfulReview).toEqual(createReconciliationReview(source, parsed.policyManifest, evidence, parsed.proposals));
  });
  it.each(['ledgerId', 'version'] as const)('does not infer missing policy %s', field => {
    expect(() => parseReconciliationDraft({ ...policyDraft(), [field]: '' })).toThrow();
  });
  it.each(['id', 'unit', 'kind', 'decimalPlaces'] as const)('does not infer missing policy item %s', field => {
    const draft = policyDraft();
    const invalid = { ...draft, items: [{ ...draft.items[0], [field]: '' }] };
    expect(() => parseReconciliationDraft(invalid)).toThrow();
    expect(reviewDraft(invalid).draft).toEqual(invalid);
  });
  it.each([
    { version: '0' }, { version: '1.5' }, { version: 'NaN' }, { ledgerId: ' padded ' },
    { items: [{ id: 'item', unit: 'kg', kind: 'indivisible' as const, decimalPlaces: '1' }] },
    { items: [{ id: 'item', unit: 'kg', kind: 'measurable' as const, decimalPlaces: '7' }] }
  ])('delegates invalid policy rules to the frozen manifest validator: %j', change => {
    const session = reviewDraft({ ...policyDraft(), ...change });
    expect(session.refreshError).not.toBeNull();
    expect(session.lastSuccessfulReview).toBeNull();
  });
  it('retains duplicate policy rows and rejects them without deduplication', () => {
    const draft = policyDraft();
    const session = reviewDraft({ ...draft, items: [draft.items[0], draft.items[0]] });
    expect(session.refreshError).toContain('Duplicate item');
    expect(session.draft.items).toHaveLength(2);
  });
  it('keeps partial/empty policies explicit, without filling missing item policies', () => {
    const session = reviewDraft({ ...policyDraft(), items: [], proposals: [proposalDraft()] });
    expect(session.refreshError).toBeNull();
    expect(session.lastSuccessfulReview!.policyManifest!.items).toEqual([]);
    expect(session.lastSuccessfulReview!.proposalAssessment).toBe('blocked');
    expect(session.lastSuccessfulReview!.requestedProposals).toHaveLength(1);
  });
  it('retains disabled policy fields exactly and uses null only after explicit mode selection', () => {
    const draft = { ...policyDraft(), version: 'malformed', policyEnabled: false };
    const session = reviewDraft(draft);
    expect(session.refreshError).toBeNull();
    expect(session.lastSuccessfulReview!.policyManifest).toBeNull();
    expect(session.draft.version).toBe('malformed');
    expect(reviewDraft({ ...draft, policyEnabled: true }).refreshError).not.toBeNull();
  });
  it.each(['', ' ', 'undefined', 'null', '1,5', '2xyz', '0x10'])('retains non-numeric quantity %j and never substitutes zero', proposedQuantity => {
    const draft = { ...policyDraft(), proposals: [proposalDraft({ proposedQuantity })] };
    const session = reviewDraft(draft);
    expect(session.refreshError).toContain('Proposals[0].proposedQuantity');
    expect(session.lastSuccessfulReview).toBeNull();
    expect(session.draft.proposals[0].proposedQuantity).toBe(proposedQuantity);
  });
  it.each(['9007199254740993', '0.10000000000000001', '1e-400', '1e400'])('rejects precision-changing text conversion of %s without rounding', proposedQuantity => {
    const session = reviewDraft({ ...policyDraft(), proposals: [proposalDraft({ proposedQuantity })] });
    expect(session.refreshError).toContain('conversion would change');
    expect(session.draft.proposals[0].proposedQuantity).toBe(proposedQuantity);
  });
  it.each([['0', 0], ['-0', -0], ['+01.2500', 1.25], ['.5', 0.5], ['1.25e-3', 0.00125], ['1e6', 1000000]] as const)(
    'converts decimal text %s without changing its value or original spelling', (text, expected) => {
      const draft = { ...policyDraft(), proposals: [proposalDraft({ proposedQuantity: text })] };
      expect(parseReconciliationDraft(draft).proposals[0].proposedQuantity).toBe(expected);
      expect(draft.proposals[0].proposedQuantity).toBe(text);
    });
  it.each(['NaN', 'Infinity', '+Infinity', '-Infinity', '-1', '0.0001'])('lets the engine block semantic quantity %s, preserving the whole proposal set', proposedQuantity => {
    const session = reviewDraft({ ...policyDraft(), proposals: [proposalDraft({ proposedQuantity }),
      proposalDraft({ target: 'batch', batchId: { text: 'b1', isNull: false }, proposedQuantity: '4' })] });
    expect(session.refreshError).toBeNull();
    expect(session.lastSuccessfulReview!.proposalAssessment).toBe('blocked');
    expect(session.lastSuccessfulReview!.requestedProposals).toHaveLength(2);
    expect(session.lastSuccessfulReview!.corePreview.proposedCorrections).toEqual([]);
  });
  it.each(['9007199254740991', '9007199254740992'])('delegates the safe quantity boundary for %s to the engine', proposedQuantity => {
    const draft = { ...policyDraft(), items: [{ ...policyDraft().items[0], decimalPlaces: '0' }], proposals: [proposalDraft({ proposedQuantity })] };
    const session = reviewDraft(draft);
    expect(session.refreshError).toBeNull();
    expect(session.lastSuccessfulReview!.requestedProposals[0].proposedQuantity).toBe(Number(proposedQuantity));
    expect(session.lastSuccessfulReview!.corePreview.proposedCorrections).toHaveLength(proposedQuantity === '9007199254740991' ? 1 : 0);
  });
  it('uses indivisible precision from explicit policy, never from a familiar unit label', () => {
    const session = reviewDraft({ ...policyDraft(), items: [{ id: 'item', unit: 'kg', kind: 'indivisible', decimalPlaces: '0' }],
      proposals: [proposalDraft({ proposedQuantity: '1.5' })] });
    expect(session.refreshError).toBeNull();
    expect(session.lastSuccessfulReview!.proposalAssessment).toBe('blocked');
    expect(session.lastSuccessfulReview!.policyManifest!.items[0].quantityPolicy.kind).toBe('indivisible');
  });
  it('retains proposal order and index-aligned assessments with independent expected deltas', () => {
    const first = proposalDraft({ target: 'batch', batchId: { text: 'b1', isNull: false }, proposedQuantity: '3', reason: 'FIRST' });
    const second = proposalDraft({ proposedQuantity: '6', reason: 'SECOND' });
    const session = reviewDraft({ ...policyDraft(), proposals: [first, second] });
    const review = session.lastSuccessfulReview!;
    expect(review.requestedProposals.map(p => p.reason)).toEqual(['FIRST', 'SECOND']);
    expect(review.corePreview.proposedCorrections.map(p => [p.reason, p.currentQuantity, p.proposedQuantity, p.delta]))
      .toEqual([['FIRST', 4, 3, -1], ['SECOND', 5, 6, 1]]);
  });
  it('retains duplicate targets and blocks the entire combined assessment', () => {
    const session = reviewDraft({ ...policyDraft(), proposals: [proposalDraft(), proposalDraft({ reason: 'Duplicate stays second' })] });
    expect(session.lastSuccessfulReview!.requestedProposals.map(p => p.reason)).toEqual(['Hypothesis A', 'Duplicate stays second']);
    expect(session.lastSuccessfulReview!.proposalAssessment).toBe('blocked');
    expect(session.lastSuccessfulReview!.corePreview.proposedCorrections).toEqual([]);
    expect(session.lastSuccessfulReview!.issues.filter(i => i.code === 'proposal_set_invalid').map(i => i.proposalIndex)).toEqual([0, 1]);
  });
  it.each([0, 1, 2])('blocks the complete array for a malformed row at index %s, never submitting a subset', index => {
    const previous = runReconciliationSession(createReconciliationSession('draft-session'), fixture());
    const proposals = [0, 1, 2].map(i => proposalDraft({ reason: `Row ${i}`, proposedQuantity: i === index ? '' : '5' }));
    const edited = editReconciliationDraft(previous, { ...policyDraft(), proposals });
    expect(getReconciliationViewState(edited, fixture()).kind).toBe('invalid_input');
    const failed = runReconciliationSession(edited, fixture());
    expect(failed.lastSuccessfulReview).toBe(previous.lastSuccessfulReview);
    expect(failed.refreshError).toContain(`Proposals[${index}]`);
    expect(failed.draft.proposals).toEqual(proposals);
    expect(previous.lastSuccessfulReview!.requestedProposals).toEqual([]);
  });
  it.each(['target', 'itemId', 'reason'] as const)('blocks missing proposal %s without filling it from the snapshot', field => {
    const draft = { ...policyDraft(), proposals: [proposalDraft({ [field]: '' })] };
    expect(reviewDraft(draft).refreshError).toContain(`Proposals[0].${field}`);
  });
  it.each(['warehouseId', 'batchId'] as const)('requires explicit null selection for missing %s and keeps the original text', field => {
    const missing = proposalDraft({ [field]: { text: '', isNull: false } });
    expect(reviewDraft({ ...policyDraft(), proposals: [missing] }).refreshError).toContain(field);
    const explicit = proposalDraft({ [field]: { text: 'preserve this draft text', isNull: true } });
    const parsed = parseReconciliationDraft({ ...policyDraft(), proposals: [explicit] });
    expect(parsed.proposals[0][field]).toBeNull();
    expect(explicit[field].text).toBe('preserve this draft text');
  });
  it('does not trim padded identifiers or reasons, and preserves core findings exactly', () => {
    const draft = { ...policyDraft(), proposals: [proposalDraft({ itemId: ' item ', reason: ' reason ' })] };
    const session = reviewDraft(draft);
    expect(session.lastSuccessfulReview!.requestedProposals[0]).toMatchObject({ itemId: ' item ', reason: ' reason ' });
    const parsed = parseReconciliationDraft(draft);
    const { source, evidence } = mapReconciliationSnapshot(fixture(), 'draft-session');
    expect(session.lastSuccessfulReview).toEqual(createReconciliationReview(source, parsed.policyManifest, evidence, parsed.proposals));
  });
  it('keeps every proposal visible when policy is missing', () => {
    const draft = { ...policyDraft(), policyEnabled: false, proposals: [proposalDraft(), proposalDraft({ reason: 'SECOND' })] };
    const session = reviewDraft(draft);
    expect(session.lastSuccessfulReview!.policyManifest).toBeNull();
    expect(session.lastSuccessfulReview!.requestedProposals.map(p => p.reason)).toEqual(['Hypothesis A', 'SECOND']);
    expect(session.lastSuccessfulReview!.proposalAssessment).toBe('blocked');
    expect(session.lastSuccessfulReview!.issues.filter(i => i.code === 'proposal_policy_missing').map(i => i.proposalIndex)).toEqual([0, 1]);
  });
  it('marks even equivalent edits and edit-then-undo stale until successful explicit Refresh', () => {
    const first = reviewDraft({ ...policyDraft(), proposals: [proposalDraft()] });
    const edited = editReconciliationDraft(first, { ...first.draft, proposals: [{ ...first.draft.proposals[0], proposedQuantity: '6.000' }] });
    expect(getReconciliationViewState(edited, fixture()).kind).toBe('stale');
    expect(edited.lastSuccessfulReview).toBe(first.lastSuccessfulReview);
    const undone = editReconciliationDraft(edited, first.draft);
    expect(getReconciliationViewState(undone, fixture()).kind).toBe('stale');
    const refreshed = runReconciliationSession(undone, fixture());
    expect(getReconciliationViewState(refreshed, fixture()).kind).toBe('current');
    expect(refreshed.draftEdited).toBe(false);
  });
  it.each(['policy', 'proposal', 'disabledPolicy'] as const)('marks %s edits stale and keeps the previous review immutable', field => {
    const first = reviewDraft({ ...policyDraft(), proposals: [proposalDraft()] });
    const before = structuredClone(first.lastSuccessfulReview);
    const draft = field === 'policy' ? { ...first.draft, version: '3' }
      : field === 'proposal' ? { ...first.draft, proposals: [{ ...first.draft.proposals[0], reason: 'Changed' }] }
      : { ...first.draft, policyEnabled: false };
    expect(getReconciliationViewState(editReconciliationDraft(first, draft), fixture()).kind).toBe('stale');
    expect(first.lastSuccessfulReview).toEqual(before);
  });
  it('does not generate a review while editing; valid drafts remain not_run before the first Run', () => {
    const session = editReconciliationDraft(createReconciliationSession('session'), policyDraft());
    expect(session.lastSuccessfulReview).toBeNull();
    expect(getReconciliationViewState(session, fixture()).kind).toBe('not_run');
  });
  it('retains the last success and all drafts after failure, requiring explicit Refresh to recover', () => {
    const first = reviewDraft({ ...policyDraft(), proposals: [proposalDraft()] });
    const failed = runReconciliationSession(editReconciliationDraft(first, { ...first.draft, version: '' }), fixture());
    expect(failed.lastSuccessfulReview).toBe(first.lastSuccessfulReview);
    expect(failed.draft.version).toBe('');
    const repaired = editReconciliationDraft(failed, first.draft);
    expect(getReconciliationViewState(repaired, fixture()).kind).toBe('invalid_input');
    expect(getReconciliationViewState(runReconciliationSession(repaired, fixture()), fixture()).kind).toBe('current');
  });
  it('retains invalid source behavior and content-based freshness with temporary inputs', () => {
    const session = reviewDraft({ ...policyDraft(), proposals: [proposalDraft()] });
    const changed = fixture(); changed.data.adjustments[0].reason = 'New evidence';
    expect(getReconciliationViewState(session, changed).kind).toBe('stale');
    expect(getReconciliationViewState(session, { ...changed, revision: -1 }).kind).toBe('invalid_input');
  });
  it('detaches draft inputs, resets them in a new session, and never accesses persistence or changes history', () => {
    const forbidden = new Proxy({}, { get() { throw new Error('No storage access'); } });
    vi.stubGlobal('localStorage', forbidden); vi.stubGlobal('indexedDB', forbidden);
    const snapshot = immutableCopy(fixture()); const before = structuredClone(snapshot);
    const input = { ...policyDraft(), proposals: [proposalDraft()] };
    const edited = editReconciliationDraft(createReconciliationSession('session'), input);
    input.proposals[0] = proposalDraft({ proposedQuantity: '999' });
    const result = runReconciliationSession(edited, snapshot);
    expect(result.lastSuccessfulReview!.requestedProposals[0].proposedQuantity).toBe(6);
    expect(getReconciliationViewState(result, snapshot).kind).toBe('current');
    expect(Object.isFrozen(edited.draft.proposals[0].warehouseId)).toBe(true);
    expect(snapshot).toEqual(before);
    const newSession = createReconciliationSession('new-user-session');
    expect(parseReconciliationDraft(newSession.draft)).toEqual({ policyManifest: null, proposals: [] });
    expect(newSession.lastSuccessfulReview).toBeNull();
  });
});
