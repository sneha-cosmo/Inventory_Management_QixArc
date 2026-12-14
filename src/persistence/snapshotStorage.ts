import { BackupSnapshot, deepClone } from './snapshot';
import { matchesApprovalHistory } from '../rules/approvalWorkflow';
import { matchesSalesAllocation } from '../rules/stockAllocation/salesDrafts';
import { matchesPostingRecords } from './postingRecords';

export type SnapshotSlotKey = 'current' | 'previous';

export type StorageErrorCode =
  | 'unavailable'
  | 'quota_exceeded'
  | 'blocked'
  | 'read_failed'
  | 'write_failed'
  | 'previous_write_failed'
  | 'protected_history';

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

export interface SnapshotTransaction<T> {
  result: T;
  next?: BackupSnapshot;
  /** Omit to keep the slot unchanged. Null removes the previous snapshot. */
  previous?: BackupSnapshot | null;
}

export type SnapshotPlanner<T> = (current: BackupSnapshot | null, previous: BackupSnapshot | null) => SnapshotTransaction<T>;

export interface SnapshotStorage {
  readonly kind: 'indexeddb' | 'memory';
  isAvailable(): Promise<boolean>;
  load(slot?: SnapshotSlotKey): Promise<BackupSnapshot | null>;
  save(snapshot: BackupSnapshot, slot?: SnapshotSlotKey): Promise<void>;
  transactCurrent<T>(plan: SnapshotPlanner<T>, includePrevious?: boolean): Promise<T>;
  clear(slot?: SnapshotSlotKey): Promise<void>;
  clearAll(): Promise<void>;
  has(slot: SnapshotSlotKey): Promise<boolean>;
}

/** Shared ordinary writer guard for autosave, backup apply and other non-approval commits. */
export function saveCurrentSnapshot(storage: SnapshotStorage, next: BackupSnapshot, expectedRevision: number): Promise<boolean> {
  return storage.transactCurrent(current => {
    if ((current?.revision ?? 0) !== expectedRevision ||
        !matchesApprovalHistory(current?.data.approvalWorkflow, next.data.approvalWorkflow) ||
        !matchesPostingRecords(current?.data, next.data) ||
        !matchesSalesAllocation(current?.data.salesAllocation, next.data.salesAllocation)) {
      return { result: false };
    }
    return { result: true, next };
  });
}

const DB_NAME = 'invpredict';
const DB_VERSION = 1;
const STORE_NAME = 'snapshots';

function protectSalesHistory(...snapshots: Array<BackupSnapshot | undefined>): void {
  if (snapshots.some(snapshot => snapshot?.data.salesAllocation?.history.receipts.length)) {
    throw new SnapshotStorageError('protected_history', 'Saved sales allocation history cannot be cleared.');
  }
}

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

function planCurrent<T>(
  current: BackupSnapshot | undefined, previous: BackupSnapshot | undefined, includePrevious: boolean, plan: SnapshotPlanner<T>
): SnapshotTransaction<T> {
  const decision = plan(current ? deepClone(current) : null, previous ? deepClone(previous) : null);
  if (!decision || !Object.hasOwn(decision, 'result')) {
    throw new SnapshotStorageError('write_failed', 'Current snapshot planner must return synchronously.');
  }
  const expected = (current?.revision ?? 0) + 1;
  if (decision.next && (!Number.isSafeInteger(expected) || decision.next.revision !== expected)) {
    throw new SnapshotStorageError('write_failed', 'Current snapshot transaction revision must increase by one.');
  }
  if (decision.previous !== undefined && (!includePrevious || !decision.next)) {
    throw new SnapshotStorageError('write_failed', 'Changing the previous snapshot requires an atomic current write.');
  }
  return decision;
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

  async transactCurrent<T>(plan: SnapshotPlanner<T>, includePrevious = false): Promise<T> {
    if (!this.available) throw new SnapshotStorageError('unavailable', 'Memory storage marked unavailable');
    const decision = planCurrent(this.store.get('current'), includePrevious ? this.store.get('previous') : undefined, includePrevious, plan);
    if (decision.next) {
      if (this.failWrites) throw new SnapshotStorageError('write_failed', 'Simulated write failure');
      const next = deepClone(decision.next);
      const previous = decision.previous ? deepClone(decision.previous) : decision.previous;
      this.store.set('current', next);
      if (previous === null) this.store.delete('previous');
      else if (previous) this.store.set('previous', previous);
    }
    return decision.result;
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
    protectSalesHistory(this.store.get('current'), this.store.get('previous'));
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

  async transactCurrent<T>(plan: SnapshotPlanner<T>, includePrevious = false): Promise<T> {
    this.requestPersistentStorageOnce();
    const db = await this.openDb();
    try {
      return await new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        let decision: SnapshotTransaction<T> | undefined;
        let plannerError: unknown;
        let plannerFailed = false;
        tx.oncomplete = () => {
          if (decision) resolve(decision.result);
          else reject(new SnapshotStorageError('write_failed', 'Snapshot transaction did not run its planner.'));
        };
        tx.onabort = () => reject(plannerFailed ? plannerError : classifyDomError(tx.error, 'write_failed'));
        const run = (current?: BackupSnapshot, previous?: BackupSnapshot) => {
          try {
            decision = planCurrent(current, previous, includePrevious, plan);
            if (decision.previous !== undefined) {
              const write = decision.previous === null
                ? store.delete('previous') : store.put(deepClone(decision.previous), 'previous');
              write.onerror = () => {
                plannerFailed = true;
                plannerError = new SnapshotStorageError('previous_write_failed', 'Could not change the undo snapshot.', write.error);
              };
            }
            if (decision.next) store.put(deepClone(decision.next), 'current');
          } catch (error) {
            plannerFailed = true;
            plannerError = error;
            tx.abort();
          }
        };
        const read = store.get('current');
        read.onsuccess = () => {
          const current = read.result as BackupSnapshot | undefined;
          if (!includePrevious) return run(current);
          const previous = store.get('previous');
          previous.onsuccess = () => run(current, previous.result as BackupSnapshot | undefined);
        };
      });
    } finally {
      db.close();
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
        const current = store.get('current');
        const previous = store.get('previous');
        previous.onsuccess = () => {
          try {
            protectSalesHistory(current.result as BackupSnapshot | undefined, previous.result as BackupSnapshot | undefined);
            store.clear();
          } catch (error) {
            reject(error);
            tx.abort();
          }
        };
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
