import { IndexedDbSnapshotStorage, saveCurrentSnapshot } from '../src/persistence/snapshotStorage';
import { createApprovalEngine } from '../src/services/approvalEngine';
import { commitBackupMerge, commitBackupUndo } from '../src/services/backupTransactions';
import { deepClone } from '../src/persistence/snapshot';
import { fixturePolicy, post, reviewer, seedApproval } from './approvalEngineFixtures';

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

/** Invoked by the disposable Chrome smoke runner against the production storage adapter. */
export async function runNativeIndexedDbApprovalSmoke() {
  const storage = new IndexedDbSnapshotStorage();
  const second = new IndexedDbSnapshotStorage();
  const original = fixturePolicy();
  let calls = 0;
  let fail = true;
  const policy = fixturePolicy(context => {
    calls++;
    if (fail) {
      context.snapshot.data.categories.length = 0;
      throw new Error('Rollback probe');
    }
    return original.planPosting(context);
  });
  const engine = await seedApproval(storage, policy);
  const before = (await storage.load())!;
  try {
    await engine.execute(post);
    throw new Error('The rollback probe unexpectedly succeeded.');
  } catch (error) {
    assert(error instanceof Error && error.message === 'Rollback probe', 'The planner failure was not propagated.');
  }
  assert(JSON.stringify(await second.load()) === JSON.stringify(before), 'A failed native transaction altered the snapshot.');
  fail = false;

  // Ordinary autosave and posting begin from the same revision in separate connections.
  const ordinary = { ...before, revision: before.revision + 1 };
  const [posted, ordinarySaved] = await Promise.allSettled([
    engine.execute(post), saveCurrentSnapshot(second, ordinary, before.revision)
  ]);
  assert(ordinarySaved.status === 'fulfilled', 'Ordinary autosave failed unexpectedly.');
  const autosaveWonRace = ordinarySaved.value;
  if (posted.status === 'rejected') {
    assert(autosaveWonRace && posted.reason?.code === 'stale', 'Neither write completed or both used the old revision.');
    await engine.execute({ ...post, expectedSnapshotRevision: ordinary.revision });
  } else assert(!autosaveWonRace, 'A competing stale autosave also committed.');

  const reopened = createApprovalEngine(new IndexedDbSnapshotStorage(), new Map([['fixture', policy]]));
  const [replayA, replayB] = await Promise.all([reopened.execute(post), engine.execute(post)]);
  const after = (await second.load())!;
  assert(replayA.replayed && replayB.replayed && replayA.auditId === replayB.auditId && calls === 2, 'A retry reran posting.');
  assert(after.data.categories.filter(row => row.id === post.command.commandId).length === 1, 'The business effect is missing or duplicated.');
  assert(after.data.auditLogs.filter(row => row.id === replayA.auditId).length === 1, 'The native audit event is missing or duplicated.');
  assert(after.data.approvalWorkflow?.events.at(-1)?.effectIds?.[0] === replayA.effectIds[0], 'The posting receipt was not saved with its effect.');
  assert(!await saveCurrentSnapshot(second, ordinary, before.revision), 'A stale ordinary write overwrote the persisted result.');
  const newEngine = await seedApproval(storage);
  const expected = (await storage.load())!;
  const incoming = deepClone(expected);
  incoming.data.categories.push({ id: 'browser-backup-only', name: 'Browser backup check' });
  const operator = expected.data.staff.find(row => row.id === reviewer)!;
  const [backupResult, postResult] = await Promise.allSettled([
    commitBackupMerge(second, expected, incoming, operator), newEngine.execute(post)
  ]);
  assert(backupResult.status === 'fulfilled', 'Backup transaction did not return a domain result.');
  const backupWon = backupResult.value.ok;
  if (backupWon) {
    assert(postResult.status === 'rejected' && postResult.reason.code === 'stale',
      'A posting also committed at the pre-merge revision.');
    assert((await second.load('previous'))?.revision === expected.revision, 'Winning backup lost its undo snapshot.');
    const latest = (await storage.load())!;
    await newEngine.execute({ ...post, expectedSnapshotRevision: latest.revision });
  } else {
    assert('reason' in backupResult.value && backupResult.value.reason === 'conflict' && postResult.status === 'fulfilled',
      'Losing backup did not report a persistence conflict.');
    assert(await second.load('previous') === null, 'Losing backup wrote a previous snapshot.');
  }
  const final = (await second.load())!;
  assert(final.data.categories.some(row => row.id === 'browser-backup-only') === backupWon,
    'Backup data does not match the committed outcome.');
  assert(final.data.approvalWorkflow?.events.filter(event => event.command.action === 'post').length === 1 &&
    final.data.categories.filter(row => row.id === post.command.commandId).length === 1,
    'The winning posting was lost or duplicated.');
  if (backupWon) {
    const undo = await commitBackupUndo(second, final, operator);
    assert('reason' in undo && undo.reason === 'approval_history', 'Undo would discard approval history.');
    assert((await second.load('previous')) !== null, 'Rejected undo cleared the previous snapshot.');
  }
  return { backend: storage.kind, rollback: true, concurrentRevisionGuard: true, autosaveWonRace, reloadedReplay: true,
    singleEffectAndAudit: true, backupVsApproval: true, backupWon };
}
