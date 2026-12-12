import { validateSnapshot, type BackupSnapshot } from '../persistence/snapshot';
import type { SnapshotStorage } from '../persistence/snapshotStorage';
import { ApprovalError, readApprovalHistory, type ApprovalCommand } from '../rules/approvalWorkflow';
import { createApprovalEngine, type ApprovalPolicy, type ExecuteApprovalResult } from './approvalEngine';

export type Phase2WorkflowKind = 'stock-take' | 'sales-return' | 'customer-refund' | 'purchase-return' | 'supplier-return-settlement';

export interface ApprovalWorkspaceSession {
  /** Lock editing and flush pending changes. Return the selected operator and the saved revision. */
  begin(): Promise<{ actorId: string; revision: number }>;
  /** Apply the full committed snapshot and update the store's revision and autosave baseline together. */
  publish(snapshot: BackupSnapshot): void;
  /** Keep the UI blocked against stale edits if the committed snapshot could not be published. */
  end(result: 'ready' | 'reload_required'): void;
}

export type WorkspaceApprovalResult =
  | { status: 'ready'; receipt: ExecuteApprovalResult }
  | { status: 'reload_required'; receipt?: ExecuteApprovalResult };

/** Intended for the coordinator-owned store boundary, never for an individual feature panel. */
export function createWorkspaceApprovalAdapter(
  storage: SnapshotStorage, policies: Readonly<Record<Phase2WorkflowKind, ApprovalPolicy>>, session: ApprovalWorkspaceSession
) {
  const engine = createApprovalEngine(storage, new Map(Object.entries(policies)));
  let busy = false;
  return async function execute(command: ApprovalCommand): Promise<WorkspaceApprovalResult> {
    if (storage.kind !== 'indexeddb') throw new ApprovalError('unavailable', 'Persistent IndexedDB storage is required.');
    if (busy) throw new ApprovalError('conflict', 'Another workspace approval command is running.');
    busy = true;
    let result: 'ready' | 'reload_required' = 'ready';
    let receipt: ExecuteApprovalResult | undefined;
    try {
      const sessionState = await session.begin();
      try {
        receipt = await engine.execute({ actorId: sessionState.actorId, expectedSnapshotRevision: sessionState.revision, command });
      } catch (error) {
        if (error instanceof ApprovalError && error.code === 'stale') {
          result = 'reload_required';
          return { status: result };
        }
        throw error;
      }
      try {
        const saved = validateSnapshot(await storage.load('current'));
        if ('errors' in saved) throw new Error('Could not verify the committed snapshot.');
        const committed = readApprovalHistory(saved.snapshot.data.approvalWorkflow).commands.get(command.commandId);
        if (committed?.receipt.auditId !== receipt.auditId) throw new Error('The approval receipt is missing.');
        session.publish(saved.snapshot);
      } catch {
        result = 'reload_required';
        return { status: result, receipt };
      }
      return { status: result, receipt };
    } finally {
      try { session.end(result); }
      finally { busy = false; }
    }
  };
}
