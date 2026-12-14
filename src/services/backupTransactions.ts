import { applyMergePlan, buildSnapshot, MAX_SNAPSHOT_BYTES, estimateSnapshotBytes, planMerge, validateSnapshot,
  type BackupSnapshot, type MergePlan, type PersistedStoreData } from '../persistence/snapshot';
import { SnapshotStorageError, type SnapshotStorage } from '../persistence/snapshotStorage';
import { matchesSalesAllocation } from '../rules/stockAllocation/salesDrafts';
import { matchesPostingRecords } from '../persistence/postingRecords';
import { matchesApprovalHistory } from '../rules/approvalWorkflow';
import { createAuditEvent } from '../rules/audit';
import { Clock } from '../rules/clock';
import type { Staff } from '../types';

type Operator = Pick<Staff, 'id' | 'name' | 'role'>;
type Failure = { ok: false; reason: 'conflict' | 'storage_failed' };
export type BackupMergeCommit = Failure |
  { ok: false; reason: 'blocking_errors' | 'nothing_to_add' | 'previous_save_failed'; plan: MergePlan } |
  { ok: true; snapshot: BackupSnapshot; hasPrevious: boolean; plan: MergePlan; addedCount: number };
export type BackupUndoCommit = Failure | { ok: false; reason: 'no_previous' | 'approval_history' | 'allocation_history' } |
  { ok: true; snapshot: BackupSnapshot };

function matchesWorkspace(current: BackupSnapshot | null, expected: BackupSnapshot) {
  return (current?.revision ?? 0) === expected.revision &&
    matchesApprovalHistory(current?.data.approvalWorkflow, expected.data.approvalWorkflow) &&
    matchesPostingRecords(current?.data, expected.data) &&
    matchesSalesAllocation(current?.data.salesAllocation, expected.data.salesAllocation);
}

function commitSnapshot(source: BackupSnapshot, data: PersistedStoreData, expected: BackupSnapshot) {
  const next = buildSnapshot({ data, revision: expected.revision + 1, createdAt: Clock.getCurrentDate().toISOString(),
    appVersion: expected.appVersion, localStorage: source.localStorage });
  const validated = validateSnapshot(next);
  if ('errors' in validated || estimateSnapshotBytes(next) > MAX_SNAPSHOT_BYTES) {
    throw new Error('Backup operation would produce an invalid or oversized snapshot.');
  }
  return validated.snapshot;
}

export async function commitBackupMerge(
  storage: SnapshotStorage, expected: BackupSnapshot, incoming: BackupSnapshot, operator: Operator,
  confirmedWithoutUndo = false
): Promise<BackupMergeCommit> {
  let attempted: MergePlan | undefined;
  try {
    return await storage.transactCurrent<BackupMergeCommit>(current => {
      if (!matchesWorkspace(current, expected)) return { result: { ok: false, reason: 'conflict' } };
      const plan = planMerge(expected, incoming);
      attempted = plan;
      if (plan.blockingErrors.length) return { result: { ok: false, reason: 'blocking_errors', plan } };
      const addedCount = plan.totalToAdd + plan.totalLocalStorageAdded;
      if (!addedCount) return { result: { ok: false, reason: 'nothing_to_add', plan } };
      const merged = applyMergePlan(expected, plan);
      const hasPrevious = !confirmedWithoutUndo;
      const audit = createAuditEvent({
        action: 'Backup data added', entityType: 'System', entityId: incoming.createdAt,
        details: JSON.stringify({ addedCount, conflicts: plan.totalConflicts, cascadeSkips: plan.totalCascadeSkipped, undoSaved: hasPrevious }),
        operatorId: operator.id, operatorName: operator.name, operatorRole: operator.role
      });
      const next = commitSnapshot(merged, { ...merged.data, auditLogs: [audit, ...merged.data.auditLogs] }, expected);
      return { next, previous: hasPrevious ? expected : null,
        result: { ok: true, snapshot: next, hasPrevious, plan, addedCount } };
    }, true);
  } catch (error) {
    if (!confirmedWithoutUndo && attempted && error instanceof SnapshotStorageError && error.code === 'previous_write_failed') {
      return { ok: false, reason: 'previous_save_failed', plan: attempted };
    }
    return { ok: false, reason: 'storage_failed' };
  }
}

export async function commitBackupUndo(storage: SnapshotStorage, expected: BackupSnapshot, operator: Operator): Promise<BackupUndoCommit> {
  try {
    return await storage.transactCurrent<BackupUndoCommit>((current, previous) => {
      if (!matchesWorkspace(current, expected)) return { result: { ok: false, reason: 'conflict' } };
      if (!previous) return { result: { ok: false, reason: 'no_previous' } };
      if (!matchesSalesAllocation(expected.data.salesAllocation, previous.data.salesAllocation)) {
        return { result: { ok: false, reason: 'allocation_history' } };
      }
      if (expected.data.approvalWorkflow?.events.length || previous.data.approvalWorkflow?.events.length) {
        return { result: { ok: false, reason: 'approval_history' } };
      }
      const audit = createAuditEvent({
        action: 'Merge undone', entityType: 'System', entityId: previous.createdAt,
        details: 'Reverted workspace to the pre-merge state captured at ' + previous.createdAt + '.',
        operatorId: operator.id, operatorName: operator.name, operatorRole: operator.role
      });
      const next = commitSnapshot(previous, { ...previous.data, auditLogs: [audit, ...previous.data.auditLogs] }, expected);
      return { next, previous: null, result: { ok: true, snapshot: next } };
    }, true);
  } catch {
    return { ok: false, reason: 'storage_failed' };
  }
}
