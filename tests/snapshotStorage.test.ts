import { describe, it, expect, afterEach } from 'vitest';
import { createSeedData } from '../src/constants';
import { Clock } from '../src/rules/clock';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import {
  BackupSnapshot,
  buildDefaultStockLevels,
  buildSnapshot
} from '../src/persistence/snapshot';
import {
  IndexedDbSnapshotStorage,
  MemorySnapshotStorage,
  SnapshotStorageError,
  createDefaultSnapshotStorage
} from '../src/persistence/snapshotStorage';

function makeSnapshot(revision = 1): BackupSnapshot {
  const seed = createSeedData();
  return buildSnapshot({
    data: {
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
      adaptiveSettings: {},
      notificationSettings: { ...DEFAULT_NOTIFICATION_SETTINGS },
      taxSettings: { ...DEFAULT_TAX_SETTINGS },
      ewbSettings: { ...DEFAULT_EWAY_BILL_SETTINGS },
      userNotificationStates: {}
    },
    createdAt: Clock.getCurrentDate().toISOString(),
    revision
  });
}

function createMockIndexedDbFactory() {
  const stores = new Map<string, Map<string, unknown>>();

  const makeRequest = <T>(executor: () => T) => {
    const req: {
      result: T | undefined;
      error: Error | null;
      onsuccess: ((ev: Event) => void) | null;
      onerror: ((ev: Event) => void) | null;
      onupgradeneeded: ((ev: Event) => void) | null;
      onblocked: ((ev: Event) => void) | null;
    } = {
      result: undefined,
      error: null,
      onsuccess: null,
      onerror: null,
      onupgradeneeded: null,
      onblocked: null
    };
    queueMicrotask(() => {
      try {
        req.result = executor();
        req.onsuccess?.({} as Event);
      } catch (err) {
        req.error = err instanceof Error ? err : new Error(String(err));
        req.onerror?.({} as Event);
      }
    });
    return req;
  };

  const factory = {
    open(_name: string) {
      const db = {
        objectStoreNames: {
          contains: (storeName: string) => stores.has(storeName)
        },
        createObjectStore: (storeName: string) => {
          if (!stores.has(storeName)) {
            stores.set(storeName, new Map());
          }
          return {};
        },
        transaction: (storeName: string) => {
          const map = stores.get(storeName) || new Map<string, unknown>();
          stores.set(storeName, map);
          const tx: {
            oncomplete: ((ev: Event) => void) | null;
            onerror: ((ev: Event) => void) | null;
            onabort: ((ev: Event) => void) | null;
            error: Error | null;
            objectStore: () => unknown;
          } = {
            oncomplete: null,
            onerror: null,
            onabort: null,
            error: null,
            objectStore: () => ({
              get: (key: string) => makeRequest(() => map.get(key)),
              put: (val: unknown, key: string) => {
                map.set(key, val);
                queueMicrotask(() => tx.oncomplete?.({} as Event));
              },
              delete: (key: string) => {
                map.delete(key);
                queueMicrotask(() => tx.oncomplete?.({} as Event));
              },
              clear: () => {
                map.clear();
                queueMicrotask(() => tx.oncomplete?.({} as Event));
              }
            })
          };
          return tx;
        },
        close: () => {}
      };

      const openReq = {
        result: db,
        error: null,
        onsuccess: null as ((ev: Event) => void) | null,
        onerror: null as ((ev: Event) => void) | null,
        onupgradeneeded: null as ((ev: Event) => void) | null,
        onblocked: null as ((ev: Event) => void) | null
      };

      queueMicrotask(() => {
        if (!stores.has('snapshots')) {
          openReq.onupgradeneeded?.({} as Event);
        }
        openReq.onsuccess?.({} as Event);
      });

      return openReq;
    }
  };

  return factory as unknown as IDBFactory;
}

describe('SnapshotStorage adapters (Memory & IndexedDB)', () => {
  const originalIndexedDb = (globalThis as { indexedDB?: IDBFactory }).indexedDB;

  afterEach(() => {
    if (originalIndexedDb === undefined) {
      delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
    } else {
      (globalThis as { indexedDB?: IDBFactory }).indexedDB = originalIndexedDb;
    }
  });

  it('MemorySnapshotStorage saves, loads, isolates mutations, and clears current & previous slots', async () => {
    const storage = new MemorySnapshotStorage();
    expect(await storage.isAvailable()).toBe(true);
    expect(await storage.load('current')).toBeNull();
    expect(await storage.has('previous')).toBe(false);

    const snap1 = makeSnapshot(1);
    const snap2 = makeSnapshot(2);

    await storage.save(snap1, 'previous');
    await storage.save(snap2, 'current');

    // Mutate caller copy after save; stored copy must remain untouched
    snap2.data.inventory[0].name = 'MUTATED CALLER';

    const loadedCurrent = await storage.load('current');
    expect(loadedCurrent?.revision).toBe(2);
    expect(loadedCurrent?.data.inventory[0].name).not.toBe('MUTATED CALLER');
    expect(await storage.has('previous')).toBe(true);

    await storage.clear('previous');
    expect(await storage.has('previous')).toBe(false);
    expect((await storage.load('current'))?.revision).toBe(2);

    await storage.clearAll();
    expect(await storage.load('current')).toBeNull();
  });

  it('MemorySnapshotStorage rejects with typed SnapshotStorageError when unavailable or write fails', async () => {
    const unavailable = new MemorySnapshotStorage({ available: false });
    expect(await unavailable.isAvailable()).toBe(false);
    await expect(unavailable.load()).rejects.toBeInstanceOf(SnapshotStorageError);

    const failing = new MemorySnapshotStorage({ failWrites: true });
    await expect(failing.save(makeSnapshot(1))).rejects.toMatchObject({
      name: 'SnapshotStorageError',
      code: 'write_failed'
    });
  });

  it('IndexedDbSnapshotStorage reports unavailable cleanly when global indexedDB is missing and createDefaultSnapshotStorage falls back to memory', async () => {
    delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;

    const idb = new IndexedDbSnapshotStorage();
    expect(await idb.isAvailable()).toBe(false);
    await expect(idb.load()).rejects.toMatchObject({
      name: 'SnapshotStorageError'
    });

    const fallback = createDefaultSnapshotStorage();
    expect(fallback.kind).toBe('memory');
    expect(await fallback.isAvailable()).toBe(true);
  });

  it('IndexedDbSnapshotStorage saves, loads, detects revision updates, and clears current/previous via IDBFactory', async () => {
    (globalThis as { indexedDB?: IDBFactory }).indexedDB = createMockIndexedDbFactory();

    const idb = new IndexedDbSnapshotStorage();
    expect(await idb.isAvailable()).toBe(true);

    const s1 = makeSnapshot(1);
    const s2 = makeSnapshot(4);

    await idb.save(s1, 'previous');
    await idb.save(s2, 'current');

    expect(await idb.has('previous')).toBe(true);
    const loadedCurrent = await idb.load('current');
    expect(loadedCurrent?.revision).toBe(4);

    // Multi-tab revision detection check: another tab wrote revision 4 while local tab holds revision 1
    expect(loadedCurrent !== null && loadedCurrent.revision > s1.revision).toBe(true);

    await idb.clear('previous');
    expect(await idb.has('previous')).toBe(false);

    await idb.clearAll();
    expect(await idb.load('current')).toBeNull();
  });
});
