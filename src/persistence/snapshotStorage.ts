import { BackupSnapshot, deepClone } from './snapshot';

export type SnapshotSlotKey = 'current' | 'previous';

export type StorageErrorCode =
  | 'unavailable'
  | 'quota_exceeded'
  | 'blocked'
  | 'read_failed'
  | 'write_failed';

export class SnapshotStorageError extends Error {
  public readonly code: StorageErrorCode;

  constructor(code: StorageErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'SnapshotStorageError';
    this.code = code;
    if (cause !== undefined) {
      (this as { cause?: unknown }).cause = cause;
    }
  }
}

export interface SnapshotStorage {
  readonly kind: 'indexeddb' | 'memory';
  isAvailable(): Promise<boolean>;
  load(slot?: SnapshotSlotKey): Promise<BackupSnapshot | null>;
  save(snapshot: BackupSnapshot, slot?: SnapshotSlotKey): Promise<void>;
  clear(slot?: SnapshotSlotKey): Promise<void>;
  clearAll(): Promise<void>;
  has(slot: SnapshotSlotKey): Promise<boolean>;
}

const DB_NAME = 'invpredict';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';

function classifyDomError(err: unknown, fallbackCode: StorageErrorCode): SnapshotStorageError {
  if (err instanceof SnapshotStorageError) return err;
  const name = err instanceof Error ? err.name : '';
  const msg = err instanceof Error ? err.message : String(err);
  if (name === 'QuotaExceededError' || /quota/i.test(msg)) {
    return new SnapshotStorageError('quota_exceeded', `Browser storage quota exceeded: ${msg}`, err);
  }
  if (name === 'SecurityError' || /blocked|denied|private/i.test(msg)) {
    return new SnapshotStorageError('blocked', `Browser storage access blocked: ${msg}`, err);
  }
  return new SnapshotStorageError(fallbackCode, msg || 'Storage operation failed', err);
}

export class MemorySnapshotStorage implements SnapshotStorage {
  public readonly kind = 'memory' as const;
  private readonly store = new Map<SnapshotSlotKey, BackupSnapshot>();
  private readonly available: boolean;
  private readonly failWrites: boolean;

  constructor(options?: { available?: boolean; failWrites?: boolean }) {
    this.available = options?.available ?? true;
    this.failWrites = options?.failWrites ?? false;
  }

  async isAvailable(): Promise<boolean> {
    return this.available;
  }

  async load(slot: SnapshotSlotKey = 'current'): Promise<BackupSnapshot | null> {
    if (!this.available) {
      throw new SnapshotStorageError('unavailable', 'Memory storage marked unavailable');
    }
    const found = this.store.get(slot);
    return found ? deepClone(found) : null;
  }

  async save(snapshot: BackupSnapshot, slot: SnapshotSlotKey = 'current'): Promise<void> {
    if (!this.available) {
      throw new SnapshotStorageError('unavailable', 'Memory storage marked unavailable');
    }
    if (this.failWrites) {
      throw new SnapshotStorageError('write_failed', 'Simulated write failure');
    }
    this.store.set(slot, deepClone(snapshot));
  }

  async clear(slot: SnapshotSlotKey = 'current'): Promise<void> {
    if (!this.available) {
      throw new SnapshotStorageError('unavailable', 'Memory storage marked unavailable');
    }
    this.store.delete(slot);
  }

  async clearAll(): Promise<void> {
    if (!this.available) {
      throw new SnapshotStorageError('unavailable', 'Memory storage marked unavailable');
    }
    this.store.clear();
  }

  async has(slot: SnapshotSlotKey): Promise<boolean> {
    if (!this.available) return false;
    return this.store.has(slot);
  }
}

export class IndexedDbSnapshotStorage implements SnapshotStorage {
  public readonly kind = 'indexeddb' as const;
  private persistRequested = false;

  private getFactory(): IDBFactory | null {
    try {
      if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
        return globalThis.indexedDB;
      }
      return null;
    } catch {
      return null;
    }
  }

  private requestPersistentStorageOnce(): void {
    if (this.persistRequested) return;
    this.persistRequested = true;
    try {
      const nav = typeof navigator !== 'undefined' ? navigator : undefined;
      if (nav && nav.storage && typeof nav.storage.persist === 'function') {
        void nav.storage.persist().catch(() => {
          // Ignore persist denial or unsupported browsers
        });
      }
    } catch {
      // Ignore errors in restricted contexts
    }
  }

  private openDb(): Promise<IDBDatabase> {
    const factory = this.getFactory();
    if (!factory) {
      return Promise.reject(
        new SnapshotStorageError('unavailable', 'IndexedDB is not available in this browser.')
      );
    }

    return new Promise<IDBDatabase>((resolve, reject) => {
      let req: IDBOpenDBRequest;
      try {
        req = factory.open(DB_NAME, DB_VERSION);
      } catch (err: unknown) {
        reject(classifyDomError(err, 'unavailable'));
        return;
      }

      req.onupgradeneeded = () => {
        try {
          const db = req.result;
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME);
          }
        } catch (err: unknown) {
          reject(classifyDomError(err, 'write_failed'));
        }
      };

      req.onsuccess = () => {
        resolve(req.result);
      };

      req.onerror = () => {
        reject(classifyDomError(req.error, 'unavailable'));
      };

      req.onblocked = () => {
        reject(new SnapshotStorageError('blocked', 'IndexedDB open request was blocked.'));
      };
    });
  }

  async isAvailable(): Promise<boolean> {
    try {
      const db = await this.openDb();
      db.close();
      return true;
    } catch {
      return false;
    }
  }

  async load(slot: SnapshotSlotKey = 'current'): Promise<BackupSnapshot | null> {
    let db: IDBDatabase | null = null;
    try {
      db = await this.openDb();
      const result = await new Promise<BackupSnapshot | null>((resolve, reject) => {
        const tx = db!.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(slot);
        req.onsuccess = () => {
          const val = req.result as BackupSnapshot | undefined;
          resolve(val ? deepClone(val) : null);
        };
        req.onerror = () => reject(classifyDomError(req.error, 'read_failed'));
        tx.onerror = () => reject(classifyDomError(tx.error, 'read_failed'));
      });
      return result;
    } catch (err: unknown) {
      throw classifyDomError(err, 'read_failed');
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      }
    }
  }

  async save(snapshot: BackupSnapshot, slot: SnapshotSlotKey = 'current'): Promise<void> {
    this.requestPersistentStorageOnce();
    let db: IDBDatabase | null = null;
    try {
      db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db!.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put(deepClone(snapshot), slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(classifyDomError(tx.error, 'write_failed'));
        tx.onabort = () => reject(classifyDomError(tx.error, 'write_failed'));
      });
    } catch (err: unknown) {
      throw classifyDomError(err, 'write_failed');
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      }
    }
  }

  async clear(slot: SnapshotSlotKey = 'current'): Promise<void> {
    let db: IDBDatabase | null = null;
    try {
      db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db!.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.delete(slot);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(classifyDomError(tx.error, 'write_failed'));
        tx.onabort = () => reject(classifyDomError(tx.error, 'write_failed'));
      });
    } catch (err: unknown) {
      throw classifyDomError(err, 'write_failed');
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      }
    }
  }

  async clearAll(): Promise<void> {
    let db: IDBDatabase | null = null;
    try {
      db = await this.openDb();
      await new Promise<void>((resolve, reject) => {
        const tx = db!.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(classifyDomError(tx.error, 'write_failed'));
        tx.onabort = () => reject(classifyDomError(tx.error, 'write_failed'));
      });
    } catch (err: unknown) {
      throw classifyDomError(err, 'write_failed');
    } finally {
      if (db) {
        try {
          db.close();
        } catch {
          // ignore close errors
        }
      }
    }
  }

  async has(slot: SnapshotSlotKey): Promise<boolean> {
    try {
      const loaded = await this.load(slot);
      return loaded !== null;
    } catch {
      return false;
    }
  }
}

export function createDefaultSnapshotStorage(): SnapshotStorage {
  try {
    if (typeof globalThis !== 'undefined' && 'indexedDB' in globalThis && globalThis.indexedDB) {
      return new IndexedDbSnapshotStorage();
    }
  } catch {
    // Fall back silently when IndexedDB getter throws (e.g. restricted iframe / privacy mode)
  }
  return new MemorySnapshotStorage();
}
