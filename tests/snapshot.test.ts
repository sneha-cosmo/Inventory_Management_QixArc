import { describe, it, expect } from 'vitest';
import { createSeedData } from '../src/constants';
import { Clock } from '../src/rules/clock';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import {
  BACKUP_FORMAT,
  CURRENT_SCHEMA_VERSION,
  MAX_SNAPSHOT_BYTES,
  PersistedStoreData,
  buildDefaultStockLevels,
  buildSnapshot,
  ensureUniqueId,
  migrateSnapshot,
  nextSequenceId,
  parseSnapshot,
  serializeSnapshot,
  validateSnapshot
} from '../src/persistence/snapshot';

function makeSeedStoreData(): PersistedStoreData {
  const seed = createSeedData();
  return {
    inventory: seed.inventory,
    orders: seed.orders,
    warehouses: seed.warehouses,
    categories: seed.categories,
    suppliers: seed.suppliers,
    customers: seed.customers,
    invoices: seed.invoices,
    payments: seed.payments,
    purchaseOrders: seed.purchaseOrders,
    salesOrders: seed.salesOrders,
    adjustments: seed.adjustments,
    batches: seed.batches,
    staff: seed.staff,
    auditLogs: seed.auditLogs,
    ewayBills: seed.ewayBills,
    stockLevels: buildDefaultStockLevels(seed.inventory),
    transfers: seed.transfers,
    syncStatuses: seed.syncStatuses,
    adaptiveSettings: { '1': 1.2 },
    notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
    taxSettings: { ...DEFAULT_TAX_SETTINGS },
    ewbSettings: { ...DEFAULT_EWAY_BILL_SETTINGS },
    userNotificationStates: {}
  };
}

describe('Snapshot serialization, validation, migration & ID helpers', () => {
  it('round-trips buildSnapshot -> serializeSnapshot -> parseSnapshot cleanly', () => {
    const data = makeSeedStoreData();
    const createdAt = Clock.getCurrentDate().toISOString();
    const snapshot = buildSnapshot({
      data,
      createdAt,
      revision: 3,
      localStorage: {
        inventory_production_history: JSON.stringify([{ id: 'PR-1', itemId: '1' }]),
        inventory_reorder_history: JSON.stringify([{ id: 'RR-1', itemId: '2' }]),
        inventory_billing_tables: JSON.stringify([{ id: 'T-1', tableName: 'Table 1' }])
      }
    });

    const json = serializeSnapshot(snapshot);
    const parsed = parseSnapshot(json);

    expect(parsed.valid).toBe(true);
    if (!parsed.valid) return;
    expect(parsed.snapshot.format).toBe(BACKUP_FORMAT);
    expect(parsed.snapshot.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(parsed.snapshot.revision).toBe(3);
    expect(parsed.snapshot.createdAt).toBe(createdAt);
    expect(parsed.snapshot.data.inventory.length).toBe(data.inventory.length);
    expect(parsed.snapshot.data.invoices.length).toBe(data.invoices.length);
    expect(parsed.snapshot.localStorage.inventory_production_history).toContain('PR-1');
  });

  it('never throws on malformed JSON, empty input, or oversized (> 25 MB) payloads', () => {
    const emptyRes = parseSnapshot('');
    expect(emptyRes.valid).toBe(false);

    const badJson = parseSnapshot('{not valid json');
    expect(badJson.valid).toBe(false);

    const oversized = 'a'.repeat(MAX_SNAPSHOT_BYTES + 16);
    const sizeRes = parseSnapshot(oversized);
    expect(sizeRes.valid).toBe(false);
    if ('errors' in sizeRes) {
      expect(sizeRes.errors[0]).toContain('25 MB');
    }
  });

  it('rejects wrong format and newer schemaVersion with a clear error', () => {
    const snap = buildSnapshot({
      data: makeSeedStoreData(),
      createdAt: Clock.getCurrentDate().toISOString(),
      revision: 1
    });

    const badFormat = validateSnapshot({ ...snap, format: 'other-app' });
    expect(badFormat.valid).toBe(false);

    const newerVersion = validateSnapshot({ ...snap, schemaVersion: CURRENT_SCHEMA_VERSION + 5 });
    expect(newerVersion.valid).toBe(false);
    if ('errors' in newerVersion) {
      expect(newerVersion.errors.some(e => e.includes('newer schemaVersion'))).toBe(true);
    }
  });

  it('defends against prototype pollution (__proto__, constructor, prototype) in JSON and objects', () => {
    const snap = buildSnapshot({
      data: makeSeedStoreData(),
      createdAt: Clock.getCurrentDate().toISOString(),
      revision: 1
    });
    const raw = serializeSnapshot(snap);

    // Inject __proto__ key into JSON payload
    const pollutedProto = raw.replace('"revision": 1,', '"revision": 1, "__proto__": { "polluted": true },');
    const resProto = parseSnapshot(pollutedProto);
    expect(resProto.valid).toBe(false);

    // Inject constructor key nested inside data
    const pollutedCtor = raw.replace('"adaptiveSettings": {', '"adaptiveSettings": { "constructor": {},');
    const resCtor = parseSnapshot(pollutedCtor);
    expect(resCtor.valid).toBe(false);

    // Inject prototype key
    const pollutedPrototype = raw.replace('"adaptiveSettings": {', '"adaptiveSettings": { "prototype": {},');
    const resPrototype = parseSnapshot(pollutedPrototype);
    expect(resPrototype.valid).toBe(false);
  });

  it('rejects duplicate IDs, empty IDs, and non-finite numbers', () => {
    const base = makeSeedStoreData();
    const dupItems = {
      ...base,
      inventory: [...base.inventory, { ...base.inventory[0] }]
    };
    const dupRes = validateSnapshot(
      buildSnapshot({ data: dupItems, createdAt: Clock.getCurrentDate().toISOString(), revision: 1 })
    );
    expect(dupRes.valid).toBe(false);

    const emptyIdItems = {
      ...base,
      categories: [{ id: '   ', name: 'Blank' }]
    };
    const emptyIdRes = validateSnapshot(
      buildSnapshot({ data: emptyIdItems, createdAt: Clock.getCurrentDate().toISOString(), revision: 1 })
    );
    expect(emptyIdRes.valid).toBe(false);

    const nanStock = {
      ...base,
      inventory: base.inventory.map((it, idx) => (idx === 0 ? { ...it, currentStock: Number.NaN } : it))
    };
    const nanRes = validateSnapshot(
      buildSnapshot({ data: nanStock, createdAt: Clock.getCurrentDate().toISOString(), revision: 1 })
    );
    expect(nanRes.valid).toBe(false);

    const infInvoice = {
      ...base,
      invoices: base.invoices.map((inv, idx) =>
        idx === 0 ? { ...inv, totalAmount: Number.POSITIVE_INFINITY } : inv
      )
    };
    const infRes = validateSnapshot(
      buildSnapshot({ data: infInvoice, createdAt: Clock.getCurrentDate().toISOString(), revision: 1 })
    );
    expect(infRes.valid).toBe(false);
  });

  it('accepts valid backup even when backup staff list contains no admin user', () => {
    const base = makeSeedStoreData();
    const noAdminData: PersistedStoreData = {
      ...base,
      staff: base.staff.filter(s => s.role !== 'admin')
    };
    expect(noAdminData.staff.some(s => s.role === 'admin')).toBe(false);

    const snap = buildSnapshot({
      data: noAdminData,
      createdAt: Clock.getCurrentDate().toISOString(),
      revision: 1
    });
    const res = validateSnapshot(snap);
    expect(res.valid).toBe(true);
  });

  it('migrateSnapshot is a no-op for v1 and preserves newer schema versions for validator rejection', () => {
    const snap = buildSnapshot({
      data: makeSeedStoreData(),
      createdAt: Clock.getCurrentDate().toISOString(),
      revision: 1
    });
    expect(migrateSnapshot(snap)).toBe(snap);

    const future = { ...snap, schemaVersion: 99 };
    const migratedFuture = migrateSnapshot(future);
    expect(validateSnapshot(migratedFuture).valid).toBe(false);
  });

  it('nextSequenceId and ensureUniqueId continue above highest existing numeric ID without collisions', () => {
    expect(nextSequenceId('INV-', ['INV-001', 'INV-042', 'INV-009'])).toBe('INV-043');
    expect(ensureUniqueId('INV-042', ['INV-001', 'INV-042'], 'INV-')).toBe('INV-043');
    expect(ensureUniqueId('INV-099', ['INV-001', 'INV-042'], 'INV-')).toBe('INV-099');
    expect(nextSequenceId('PO-', ['PO-1000', 'PO-5000'], 4000)).toBe('PO-5001');
  });
});
