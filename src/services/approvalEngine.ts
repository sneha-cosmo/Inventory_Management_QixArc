import { hasSalesHold } from '../rules/stockAllocation/salesDrafts';
import type { Staff } from '../types';
import { normalizePostingRecords, type PostingRecords } from '../persistence/postingRecords';
import { buildSnapshot, deepClone, estimateSnapshotBytes, MAX_SNAPSHOT_BYTES, validateSnapshot, type BackupSnapshot, type PersistedStoreData } from '../persistence/snapshot';
import type { SnapshotStorage } from '../persistence/snapshotStorage';
import { createAuditEvent } from '../rules/audit';
import { Clock } from '../rules/clock';
import { can, ROLE_PERMISSIONS, type PermissionKey, type UserLike } from '../rules/permissions';
import {
  advanceApproval, approvalBinding, approvalEventBinding, approvalObject, approvalReceipt, ApprovalError, isApprovalId,
  readApprovalHistory, validateApprovalCommand, type ApprovalCommand, type ApprovalEvent, type ApprovalReceipt, type ApprovalRequest
} from '../rules/approvalWorkflow';

type CollectionKey = {
  [Key in keyof PersistedStoreData]-?: NonNullable<PersistedStoreData[Key]> extends readonly unknown[] ? Key : never;
}[keyof PersistedStoreData];

export type ApprovalPostingKey = Exclude<CollectionKey, 'staff' | 'auditLogs'>;
type WritePermission = Exclude<PermissionKey, 'viewReports' | 'viewFinancials'>;

export interface ApprovalPostingContext {
  /** A detached copy. Return explicit collection replacements to apply a change. */
  readonly snapshot: BackupSnapshot;
  readonly request: ApprovalRequest;
  readonly operationId: string;
  readonly actorId: string;
}

export interface ApprovalPostingResult {
  changes: Partial<Pick<PersistedStoreData, ApprovalPostingKey>>;
  /** Globally unique namespaced effect IDs, stable for this request. */
  effectIds: string[];
}

export interface ApprovalPolicy {
  readonly makerPermissions: readonly WritePermission[];
  readonly postingPermissions: readonly WritePermission[];
  readonly writableCollections: readonly ApprovalPostingKey[];
  /** Throws on invalid or stale business evidence. Must be synchronous and side-effect free. */
  planPosting(context: ApprovalPostingContext): ApprovalPostingResult;
}

export interface ExecuteApprovalOptions {
  /** Selected operator identity from the trusted application session. Roles are read from the persisted snapshot. */
  actorId: string;
  expectedSnapshotRevision: number;
  command: ApprovalCommand;
}

export type ExecuteApprovalResult = ApprovalReceipt & { replayed: boolean };

function requirePermissions(actor: Staff, permissions: readonly WritePermission[]) {
  // The registration API must not use an empty or read-only policy for a write capability.
  if (!permissions.length || permissions.some(permission =>
    !ROLE_PERMISSIONS.admin.includes(permission) || ['viewReports', 'viewFinancials'].includes(permission) || !can(actor as UserLike, permission))) {
    throw new ApprovalError('denied', 'The operator is not authorized for this approval action.');
  }
}

function isPostingJson(value: unknown, depth = 0): boolean {
  if (depth > 32) return false;
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return Array.from(value).every(child => isPostingJson(child, depth + 1));
  return approvalObject(value) && Object.entries(value).every(([key, child]) =>
    key !== '__proto__' && key !== 'constructor' && key !== 'prototype' && isPostingJson(child, depth + 1));
}

function validatePostingResult(raw: unknown, policy: ApprovalPolicy, current: BackupSnapshot): ApprovalPostingResult {
  if (!approvalObject(raw) || Object.keys(raw).length !== 2 || !approvalObject(raw.changes) ||
      !Array.isArray(raw.effectIds) || raw.effectIds.length === 0 || raw.effectIds.length > 128 ||
      !raw.effectIds.every(isApprovalId) || new Set(raw.effectIds).size !== raw.effectIds.length) {
    throw new ApprovalError('invalid', 'Posting must return explicit collection changes and unique effect identifiers.');
  }
  const changes = Object.entries(raw.changes);
  if (!changes.length || changes.some(([key, value]) =>
    key === 'staff' || key === 'auditLogs' || !policy.writableCollections.includes(key as ApprovalPostingKey) ||
    !Object.hasOwn(current.data, key) || !Array.isArray(current.data[key as ApprovalPostingKey]) || !Array.isArray(value) ||
    !value.every(row => approvalObject(row)) || !isPostingJson(value))) {
    throw new ApprovalError('invalid', 'Posting attempted to update an unsupported snapshot collection.');
  }
  const posted = normalizePostingRecords(current.data);
  for (const [key, value] of changes) {
    if (!Object.hasOwn(posted, key)) continue;
    const before = posted[key as keyof PostingRecords];
    if (before.some((row, index) => JSON.stringify(row) !== JSON.stringify((value as unknown[])[index]))) {
      throw new ApprovalError('invalid', 'Posting history can only be appended.');
    }
  }
  if (changes.every(([key, value]) => JSON.stringify(current.data[key as ApprovalPostingKey]) === JSON.stringify(value))) {
    throw new ApprovalError('invalid', 'Posting must make a business change before recording an effect.');
  }
  return raw as unknown as ApprovalPostingResult;
}

/** Application-owned policy registration. Client input selects a request, never executable posting logic. */
export function createApprovalEngine(storage: SnapshotStorage, policies: ReadonlyMap<string, ApprovalPolicy>) {
  const registered = new Map([...policies].map(([kind, policy]) => [kind, {
    ...policy, makerPermissions: [...policy.makerPermissions], postingPermissions: [...policy.postingPermissions],
    writableCollections: [...policy.writableCollections]
  }]));

  return {
    async execute(input: ExecuteApprovalOptions): Promise<ExecuteApprovalResult> {
      validateApprovalCommand(input.command);
      if (!isApprovalId(input.actorId) || !Number.isSafeInteger(input.expectedSnapshotRevision) || input.expectedSnapshotRevision < 0) {
        throw new ApprovalError('invalid', 'Invalid operator or workspace revision.');
      }
      const { actorId, expectedSnapshotRevision } = input;
      const command = JSON.parse(approvalBinding(input.command)) as ApprovalCommand;
      return storage.transactCurrent<ExecuteApprovalResult>(current => {
        if (!current) throw new ApprovalError('unavailable', 'Save the workspace before creating an approval.');
        const validated = validateSnapshot(current);
        if (validated.valid === false) throw new ApprovalError('invalid', 'The current snapshot is invalid.');
        const actor = validated.snapshot.data.staff.find(member => member.id === actorId);
        if (!actor) throw new ApprovalError('denied', 'The operator is not registered in the current workspace.');

        const state = validated.snapshot.data.approvalWorkflow;
        const { requests, commands } = readApprovalHistory(state);
        const prior = requests.get(command.requestId);
        const kind = command.action === 'create' ? command.kind : prior?.kind;
        const policy = kind && registered.get(kind);
        if (!policy) throw new ApprovalError('invalid', 'Unknown approval request or workflow kind.');
        if (command.action === 'post') requirePermissions(actor, policy.postingPermissions);
        else if (command.action === 'approve' || command.action === 'reject') requirePermissions(actor, ['manageAuditLogs']);
        else requirePermissions(actor, policy.makerPermissions);

        const previous = commands.get(command.commandId);
        if (previous) {
          if (actorId !== previous.event.actorId || approvalBinding(command) !== approvalBinding(previous.event.command)) {
            throw new ApprovalError('conflict', 'This command ID is already bound to a different approval operation.');
          }
          return { result: { ...previous.receipt, replayed: true } };
        }
        if (current.revision !== expectedSnapshotRevision) {
          throw new ApprovalError('stale', 'The workspace changed since the request was read.');
        }

        const timestamp = Clock.getCurrentDate().toISOString();
        const payloadBinding = approvalEventBinding(prior, command.action);
        const event: ApprovalEvent = {
          command, actorId, actorName: actor.name, actorRole: actor.role, timestamp, auditId: command.commandId,
          ...(payloadBinding === undefined ? {} : { payloadBinding })
        };
        const request = advanceApproval(prior, event);
        let changes: ApprovalPostingResult['changes'] = {};
        if (command.action === 'post') {
          const approver = validated.snapshot.data.staff.find(member => member.id === prior?.approverId);
          if (!approver || !can(approver as UserLike, 'manageAuditLogs')) {
            throw new ApprovalError('denied', 'The reviewer is no longer authorized. Revise and resubmit the request.');
          }
          const result = validatePostingResult(policy.planPosting({
            snapshot: deepClone(validated.snapshot), request: deepClone(prior!), operationId: command.commandId, actorId
          }), policy, validated.snapshot);
          if (request.kind === 'purchase-return' && result.changes.inventory?.some(item =>
            item.currentStock < (validated.snapshot.data.inventory.find(row => row.id === item.id)?.currentStock ?? 0) &&
            hasSalesHold(validated.snapshot.data.salesAllocation, item.id))) {
            throw new ApprovalError('conflict', 'Purchase return would reduce stock held for a sales draft.');
          }
          event.effectIds = [...result.effectIds];
          changes = result.changes;
        }

        const details = JSON.stringify({ commandId: command.commandId, workflow: request.kind, status: request.status,
          requestRevision: request.revision, approvedRevision: request.approvedRevision,
          reason: 'reason' in command ? command.reason : undefined, effectIds: event.effectIds });
        const audit = createAuditEvent({
          action: 'Approval ' + command.action, entityType: 'ApprovalRequest', entityId: request.id, details,
          customTimestamp: timestamp, operatorId: actorId, operatorName: actor.name, operatorRole: actor.role
        });
        event.auditId = audit.id;
        const next = buildSnapshot({
          data: { ...validated.snapshot.data, ...changes,
            approvalWorkflow: { version: 1, events: [...state?.events ?? [], event] },
            auditLogs: [audit, ...validated.snapshot.data.auditLogs] },
          revision: current.revision + 1, createdAt: timestamp, appVersion: current.appVersion, localStorage: current.localStorage
        });
        if (estimateSnapshotBytes(next) > MAX_SNAPSHOT_BYTES) {
          throw new ApprovalError('invalid', 'Approval would exceed the supported backup size.');
        }
        const output = validateSnapshot(next);
        if (output.valid === false) throw new ApprovalError('invalid', 'Posting did not produce a valid snapshot: ' + output.errors[0]);
        return { next: output.snapshot, result: { ...approvalReceipt(request, event), replayed: false } };
      });
    }
  };
}
