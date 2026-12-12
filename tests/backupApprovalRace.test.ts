import { describe, expect, it, vi } from 'vitest';
import { deepClone, parseSnapshot, serializeSnapshot, validateSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { normalizePostingRecords } from '../src/persistence/postingRecords';
import { commitBackupMerge, commitBackupUndo } from '../src/services/backupTransactions';
import { approvalFixture, post, seedApproval } from './approvalEngineFixtures';

const operator = { id: 'backup-admin', name: 'Backup operator', role: 'admin' as const };
function incomingFrom(current: ReturnType<typeof approvalFixture>) {
  const incoming = deepClone(current);
  incoming.data.categories.push({ id: 'backup-unique', name: 'Backup category' });
  return incoming;
}

describe('backup and approval transaction compatibility', () => {
  it('saves the imported current and pre-merge slots together, then commits undo and clears the previous slot', async () => {
    const storage = new MemorySnapshotStorage();
    const before = approvalFixture();
    await storage.save(before);
    const merged = await commitBackupMerge(storage, before, incomingFrom(before), operator);
    expect(merged).toMatchObject({ ok: true, hasPrevious: true, addedCount: 1 });
    expect(await storage.load('previous')).toEqual(before);
    const current = (await storage.load())!;
    expect(current.data.categories.some(row => row.id === 'backup-unique')).toBe(true);
    expect(await commitBackupUndo(storage, current, operator)).toMatchObject({ ok: true });
    expect(await storage.load('previous')).toBeNull();
    const restored = (await storage.load())!;
    expect(restored.revision).toBe(before.revision + 2);
    expect(restored.data.categories).toEqual(before.data.categories);
    expect(restored.data.auditLogs[0].action).toBe('Merge undone');
  });

  it('when posting wins, a stale backup cannot publish records, replace the undo slot, or discard the post', async () => {
    const storage = new MemorySnapshotStorage();
    const engine = await seedApproval(storage);
    const before = (await storage.load())!;
    const savedUndo = approvalFixture();
    await storage.save(savedUndo, 'previous');
    const [receipt, backup] = await Promise.all([
      engine.execute(post), commitBackupMerge(storage, before, incomingFrom(before), operator)
    ]);
    expect(backup).toEqual({ ok: false, reason: 'conflict' });
    expect(await storage.load('previous')).toEqual(savedUndo);
    const committed = (await storage.load())!;
    expect(committed.data.auditLogs[0].id).toBe(receipt.auditId);
    expect(committed.data.categories.some(row => row.id === 'backup-unique')).toBe(false);
    expect(await commitBackupUndo(storage, committed, operator)).toEqual({ ok: false, reason: 'approval_history' });
    expect(await storage.load()).toEqual(committed);
  });

  it('when backup wins, post must re-read the snapshot before applying its effect', async () => {
    const storage = new MemorySnapshotStorage();
    const engine = await seedApproval(storage);
    const before = (await storage.load())!;
    const [backup, rejected] = await Promise.allSettled([
      commitBackupMerge(storage, before, incomingFrom(before), operator), engine.execute(post)
    ]);
    expect(backup).toMatchObject({ status: 'fulfilled', value: { ok: true } });
    expect(rejected).toMatchObject({ status: 'rejected', reason: { code: 'stale' } });
    const imported = (await storage.load())!;
    await expect(engine.execute({ ...post, expectedSnapshotRevision: imported.revision })).resolves.toMatchObject({ status: 'posted' });
    expect((await storage.load())?.data.categories.some(row => row.id === 'backup-unique')).toBe(true);
    expect(await storage.load('previous')).toEqual(before);
  });

  it('does not report success for a failed write and leaves both slots unchanged', async () => {
    const storage = new MemorySnapshotStorage();
    const before = approvalFixture();
    await storage.save(before);
    await storage.save(before, 'previous');
    vi.spyOn(storage, 'transactCurrent').mockRejectedValueOnce(new Error('write aborted')).mockRejectedValueOnce(new Error('write aborted'));
    expect(await commitBackupMerge(storage, before, incomingFrom(before), operator)).toEqual({ ok: false, reason: 'storage_failed' });
    expect(await commitBackupUndo(storage, before, operator)).toEqual({ ok: false, reason: 'storage_failed' });
    expect(await storage.load()).toEqual(before);
    expect(await storage.load('previous')).toEqual(before);
  });
});

describe('posting record normalization and validation', () => {
  it('normalizes all seven collections when loading a legacy backup and rejects malformed present collections', () => {
    const snapshot = approvalFixture();
    const legacy = structuredClone(snapshot);
    for (const key of Object.keys(normalizePostingRecords())) delete legacy.data[key as keyof typeof legacy.data];
    const result = parseSnapshot(serializeSnapshot(legacy));
    expect(result).toMatchObject({ valid: true, snapshot: { data: normalizePostingRecords() } });
    expect(validateSnapshot({ ...snapshot, data: { ...snapshot.data, stockTakes: null } })).toMatchObject({ valid: false });
  });

  it('rejects plausible posted records that lack an approval event and effect ID', () => {
    const snapshot = approvalFixture();
    snapshot.data.stockTakes = [{ id: 'take:01', operationId: 'post:01', requestId: 'request:01', postedAt: snapshot.createdAt,
      postedBy: 'staff-01', lines: [{ itemId: 'item-01', warehouseId: 'warehouse-01', expected: 4, counted: 4, variance: 0, counts: [4] }] }];
    expect(validateSnapshot(snapshot)).toMatchObject({ valid: false,
      errors: expect.arrayContaining([expect.stringMatching(/without its matching approval effect/)]) });
  });
});
