import { describe, expect, it } from 'vitest';
import { createSeedData } from '../src/constants';
import { buildSnapshot, parseSnapshot, planMerge, serializeSnapshot, type BackupSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage, saveCurrentSnapshot } from '../src/persistence/snapshotStorage';
import { readAllocationBalances } from '../src/rules/stockAllocation/contracts';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { transactSalesAllocation, type SalesAllocationCommand, type SalesAllocationTransactionResult, type SalesStockEvidence } from '../src/services/stockAllocationTransactions';
import { commitBackupUndo } from '../src/services/backupTransactions';
import { replayLedger } from '../src/stock/ledger';
import { createStockManifest, manifestFingerprint } from '../src/stock/model';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';

const at = '2026-12-13T08:00:00.000Z';
const expiryDate = '2099-12-31';
const manufactureDate = '2026-01-01';

function fixture() {
  const seed = createSeedData();
  const actor = seed.staff.find(row => row.role === 'admin')!;
  const viewer = seed.staff.find(row => row.role === 'viewer')!;
  const item = { ...seed.inventory[0], currentStock: 10 };
  const warehouse = seed.warehouses[0];
  const batch = {
    id: 'fixture-lot', batchNumber: 'fixture-lot', itemId: item.id, warehouseId: warehouse.id,
    manufactureDate, expiryDate, quantity: 10
  };
  const snapshot = buildSnapshot({
    revision: 1, createdAt: at,
    data: {
      ...seed, inventory: [item], batches: [batch], stockLevels: [{ itemId: item.id, warehouseId: warehouse.id, quantity: 10 }],
      adaptiveSettings: {}, notificationSettings: DEFAULT_NOTIFICATION_SETTINGS, taxSettings: DEFAULT_TAX_SETTINGS,
      ewbSettings: DEFAULT_EWAY_BILL_SETTINGS, userNotificationStates: {}
    }
  });
  const manifest = createStockManifest('test-sales-stock', [
    { id: item.id, unit: item.unit, quantityPolicy: { kind: 'measurable', decimalPlaces: 3 } }
  ]);
  const stock = replayLedger([{
    id: 'opening', ledgerId: manifest.ledgerId, sequence: 1, kind: 'opening', status: 'committed',
    manifestFingerprint: manifestFingerprint(manifest), operation: { id: 'opening', requestKey: 'opening' },
    metadata: { actorId: actor.id, committedAt: at, reason: 'Fixture opening', reference: 'fixture' },
    entries: [{ delta: 10, position: {
      itemId: item.id, batchId: batch.id, manufactureDate, expiryDate, recalled: false, quarantined: false,
      location: { kind: 'warehouse', warehouseId: warehouse.id }
    } }]
  }], manifest);
  const draft = {
    id: 'draft-test', customerId: seed.customers[0].id,
    lines: [{ id: 'line-stable', itemId: item.id, quantity: 4, rate: 100 }]
  };
  return { snapshot, actor, viewer, stock, draft, warehouse };
}

function success(result: SalesAllocationTransactionResult) {
  if (result.ok === false) throw Error(result.error);
  return result;
}

async function setup() {
  const source = fixture();
  const storage = new MemorySnapshotStorage();
  await storage.save(source.snapshot);
  const run = (command: SalesAllocationCommand, operationId: string, expectedRevision: number, stock?: SalesStockEvidence, actorId = source.actor.id) =>
    transactSalesAllocation(storage, { command, operationId, expectedRevision, actorId }, stock);
  return { ...source, run, storage };
}

function editable(snapshot: BackupSnapshot) {
  return snapshot.data.salesAllocation!.drafts[0];
}

describe('Option A persisted sales workflow', () => {
  it('saves and reloads an open draft while ordinary Create Order still deducts stock and creates an invoice', async () => {
    const { run, draft, snapshot, storage } = await setup();
    const saved = success(await run({ kind: 'saveDraft', draft }, 'save', 1));
    expect(saved.snapshot.data.stockLevels).toEqual(snapshot.data.stockLevels);
    expect(saved.snapshot.data.invoices).toEqual(snapshot.data.invoices);
    expect(editable((await storage.load())!)).toMatchObject({ status: 'open', lines: [{ id: 'line-stable' }] });
    const command = { kind: 'createOrder' as const, draftId: draft.id };
    const posted = success(await run(command, 'post', 2));
    expect(editable(posted.snapshot)).toMatchObject({ status: 'posted', postedOrderId: posted.orderId });
    expect(posted.snapshot.data.inventory[0].currentStock).toBe(6);
    expect(posted.snapshot.data.stockLevels[0].quantity).toBe(6);
    expect(posted.snapshot.data.batches[0].quantity).toBe(6);
    expect(posted.snapshot.data.invoices[0].orderId).toBe(posted.orderId);
    expect(posted.snapshot.data.salesOrders[0].status).toBe('pending');
    const repeated = success(await run(command, 'post', 2));
    expect(repeated.replayed).toBe(true);
    expect(repeated.snapshot).toEqual(posted.snapshot);
    expect(await run(command, 'different-key', 3)).toEqual({ ok: false, error: 'invalidDraft' });
  });

  it('moves verified holds through commitment and issue exactly once in the posting transaction', async () => {
    const { run, draft, stock, warehouse, snapshot } = await setup();
    const scoped = { ...draft, lines: [{ ...draft.lines[0], warehouseId: warehouse.id }] };
    success(await run({ kind: 'saveDraft', draft: scoped }, 'save', 1));
    const reservation = { kind: 'reservation' as const, command: {
      kind: 'reserve' as const, draftId: draft.id, lineId: draft.lines[0].id, warehouseId: warehouse.id, quantity: 3
    } };
    expect(await run(reservation, 'hold', 2)).toEqual({ ok: false, error: 'unavailable' });
    const held = success(await run(reservation, 'hold', 2, () => stock));
    expect(held.snapshot.data.stockLevels).toEqual(snapshot.data.stockLevels);
    const post = { kind: 'createOrder' as const, draftId: draft.id };
    expect(await run(post, 'post', 3)).toEqual({ ok: false, error: 'unavailable' });
    const { snapshot: issued } = success(await run(post, 'post', 3, () => stock));
    const history = issued.data.salesAllocation!.history;
    expect(history.events.map(row => row.kind)).toEqual(['reserve', 'commit', 'consume', 'directCommit', 'consume']);
    expect(readAllocationBalances(history.events)[0]).toMatchObject({ reservedUnits: 0, committedUnits: 0, consumedUnits: 4000 });
    expect(issued.data.inventory[0].currentStock).toBe(6);
    expect(issued.data.stockLevels[0].quantity).toBe(6);
    expect(issued.data.batches[0].quantity).toBe(6);
    expect(history.receipts.at(-1)?.effect.issue?.[0]).toMatchObject({ delta: -4, position: { batchId: 'fixture-lot' } });
    expect(success(await run(post, 'post', 3)).snapshot).toEqual(issued);
  });

  it('rejects a stale concurrent operation and writes no draft for a viewer', async () => {
    const { run, draft, viewer } = await setup();
    const save = { kind: 'saveDraft' as const, draft };
    expect(await run(save, 'viewer-save', 1, undefined, viewer.id)).toEqual({ ok: false, error: 'denied' });
    const results = await Promise.all([run(save, 'first', 1), run(save, 'second', 1)]);
    expect(results.filter(row => row.ok)).toHaveLength(1);
    expect(results).toContainEqual({ ok: false, error: 'stale' });
  });

  it('releases holds when a draft line changes or a draft is cancelled, without changing physical stock', async () => {
    const { draft, run, stock, warehouse, snapshot } = await setup();
    success(await run({ kind: 'saveDraft', draft }, 'save', 1));
    const reserve = { kind: 'reservation' as const, command: {
      kind: 'reserve' as const, draftId: draft.id, lineId: draft.lines[0].id, warehouseId: warehouse.id, quantity: 3
    } };
    success(await run(reserve, 'hold', 2, () => stock));
    const revised = { ...draft, lines: [{ ...draft.lines[0], quantity: 2 }] };
    const next = success(await run({ kind: 'saveDraft', draft: revised }, 'edit', 3));
    expect(readAllocationBalances(next.snapshot.data.salesAllocation!.history.events)[0].reservedUnits).toBe(0);
    success(await run({ ...reserve, command: { ...reserve.command, quantity: 2 } }, 'hold-again', 4, () => stock));
    const cancelled = success(await run({ kind: 'cancelDraft', draftId: draft.id }, 'cancel', 5));
    expect(editable(cancelled.snapshot).status).toBe('cancelled');
    expect(cancelled.snapshot.data.stockLevels).toEqual(snapshot.data.stockLevels);
    expect(readAllocationBalances(cancelled.snapshot.data.salesAllocation!.history.events)[0])
      .toMatchObject({ reservedUnits: 0, releasedUnits: 5000 });
  });

  it('leaves stock, draft, and history unchanged on failed issue or storage write', async () => {
    const { draft, run, stock, storage, warehouse } = await setup();
    const saved = success(await run({ kind: 'saveDraft', draft: {
      ...draft, lines: [{ ...draft.lines[0], warehouseId: warehouse.id, quantity: 40 }]
    } }, 'save', 1));
    expect(await run({ kind: 'createOrder', draftId: draft.id }, 'post', 2, () => stock))
      .toEqual({ ok: false, error: 'insufficientStock' });
    expect((await storage.load())).toEqual(saved.snapshot);
    class WriteFailureStorage extends MemorySnapshotStorage {
      override async transactCurrent<T>(): Promise<T> { throw Error('write failed'); }
    }
    const failed = new WriteFailureStorage();
    await failed.save(saved.snapshot);
    expect(await transactSalesAllocation(failed, {
      actorId: editable(saved.snapshot).actorId, operationId: 'post', expectedRevision: 2,
      command: { kind: 'createOrder', draftId: draft.id }
    })).toEqual({ ok: false, error: 'unavailable' });
    expect(await failed.load()).toEqual(saved.snapshot);
  });

  it('keeps a draft and verified hold intact when invoice validation rejects the sale', async () => {
    const { draft, run, storage, stock, warehouse, snapshot } = await setup();
    const invalidGst = { ...snapshot, data: {
      ...snapshot.data, inventory: snapshot.data.inventory.map(item => ({ ...item, gstRate: 99 }))
    } };
    await storage.save(invalidGst);
    success(await run({ kind: 'saveDraft', draft: {
      ...draft, lines: [{ ...draft.lines[0], warehouseId: warehouse.id }]
    } }, 'save', 1));
    const held = success(await run({ kind: 'reservation', command: {
      kind: 'reserve', draftId: draft.id, lineId: draft.lines[0].id, warehouseId: warehouse.id, quantity: 4
    } }, 'hold', 2, () => stock));
    expect(await run({ kind: 'createOrder', draftId: draft.id }, 'post', 3, () => stock))
      .toEqual({ ok: false, error: 'invoiceInvalid' });
    expect(await storage.load()).toEqual(held.snapshot);
  });

  it('preserves old backups and prevents ordinary writes or undo from dropping new draft history', async () => {
    const { run, draft, snapshot, storage, actor } = await setup();
    const saved = success(await run({ kind: 'saveDraft', draft }, 'save', 1)).snapshot;
    expect(parseSnapshot(serializeSnapshot(snapshot)).valid).toBe(true);
    expect(parseSnapshot(serializeSnapshot(saved)).valid).toBe(true);
    const malformed = structuredClone(saved);
    malformed.data.salesAllocation = { ...saved.data.salesAllocation!, history: { revision: 1, events: [], receipts: [] } };
    expect(parseSnapshot(serializeSnapshot(malformed)).valid).toBe(false);
    expect(planMerge(saved, snapshot).blockingErrors).toContainEqual(expect.stringContaining('allocation history differs'));
    await storage.save(snapshot, 'previous');
    expect(await commitBackupUndo(storage, saved, actor)).toEqual({ ok: false, reason: 'allocation_history' });
    expect(await saveCurrentSnapshot(storage, { ...snapshot, revision: 3 }, 2)).toBe(false);
    await expect(storage.clearAll()).rejects.toMatchObject({ code: 'protected_history' });
    expect(await storage.load()).toEqual(saved);
  });
});
