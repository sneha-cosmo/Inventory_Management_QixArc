# Approval Workflow Engine contract

Phase 1 provides an implementation for later Stock Take, Sales Returns, and Purchase Returns integrations. It adds no UI, feature policy, or production stock or financial posting caller.

## Integration API

- Register a trusted `ApprovalPolicy` for each workflow kind with `createApprovalEngine(storage, policies)` in `src/services/approvalEngine.ts`. Set the maker permissions, posting permissions, and the business collections that policy may replace. Permissions use the existing application permission matrix. A policy must declare write permissions, and review always uses the existing `manageAuditLogs` permission.
- Call `execute({ actorId, expectedSnapshotRevision, command })` from an application service that knows the selected operator. Supply an existing, saved workspace. The engine reads the current staff record from the same transaction as the request and ignores caller-supplied roles. This client-local application model depends on the host for operator selection and does not provide server authentication or protection from someone editing the IndexedDB database.
- Each command includes a request ID, a unique stable command ID, and any action-specific content. For every action after creation, send the last observed request revision. Request revision starts at one. Workspace revision is separate and advances once per successful new command.
- Use `readApprovalHistory(snapshot.data.approvalWorkflow)` to project requests and lookup recorded command receipts. The stored event log records the actor, timestamp, command, and audit ID. Submission, review, and posting bind canonical JSON for the exact payload being considered. Key order is immaterial. Values, array order, and field presence are significant. These checks detect inconsistency and are not authentication signatures.

| Command | Required status | Result |
| --- | --- | --- |
| `create` | New request ID | Draft owned by the maker |
| `revise` | Draft, submitted, rejected, or approved | New draft revision with a replacement payload and no current approval |
| `submit` | Draft | Submitted by the owner for review |
| `approve` / `reject` | Submitted | Reviewed by a different operator with authorization and a reason |
| `cancel` | Any status before posting or cancellation | Cancelled by the owner with a reason |
| `post` | Approved | Posted once, after current permission and business evidence checks |

A posting checks that the recorded reviewer still has review authority and that the posting actor has the registered permission. Approval itself applies no effects. A successful retry with the same command ID, same operator, and identical command returns the recorded receipt without running the planner or writing again. The retry may still carry the original workspace revision. Reusing a command ID with changed intent or identity fails. The caller must retain the command ID across retries and obtain a fresh revision when a new command fails due to stale state.

## Posting contract

`planPosting({ snapshot, request, operationId, actorId })` is synchronous and runs inside the IndexedDB current-snapshot transaction. It receives detached copies of the persisted snapshot and the approved request. Revalidate approved business evidence against the current snapshot. Throw on a stock discrepancy, changed document, insufficient quantity, or an unsupported financial condition. The generic engine cannot verify domain-specific stock and accounting invariants.

Return whole-array replacements for explicitly registered business collections and stable, globally unique effect IDs. Use namespaced IDs, including enough context to resolve the created records, and reuse `operationId` where appropriate. At least one collection must actually change. Return plain JSON rows with finite values and omit fields that have no value. Approvals, audit logs, staff, snapshot revision, and LocalStorage are outside the planner's writable scope. Mutating the detached input has no persistence effect. Planners must avoid network calls, LocalStorage, React setters, background jobs, or external effects. Such writes cannot share the IndexedDB transaction.

On success the storage adapter commits the business changes, posting event, and standard audit log entry together. The workflow event preserves attribution and effect IDs independently of visibility in the audit log. A rejected planner or failed transaction commits none of these records. Only a completed transaction returns success.

Later UI integrations must handle the new revision and rehydrate or reconcile the committed snapshot before allowing further edits. New writers use `transactCurrent` or the ordinary guarded `saveCurrentSnapshot` path. The low-level `save` method remains for initializing a fixture or deliberately restoring a whole workspace, and for writing the existing previous backup slot. It does not protect a normal current-snapshot write against concurrent changes.

## Compatibility boundaries

IndexedDB retains database `invpredict`, version 1, and the existing `snapshots` object store. A single read-write transaction reads and conditionally writes the existing `current` key. Ordinary autosave uses the same transaction and rejects a revision or approval history mismatch. Both adapters return detached snapshot data. Native IndexedDB provides cross-tab serialization for clients using the guarded API. A previous application version with unguarded writes is outside this contract.

The backup schema retains version 1 with optional `data.approvalWorkflow`, whose event format is versioned independently. Backups without it still validate. Backup parsing checks event shape, lifecycle, maker/checker, unique command/effect/audit IDs, and bound payloads. Additive backup merge requires identical approval history, which prevents importing receipts without their effects. Prior-snapshot undo is blocked when an approval history is present. The existing authorized full workspace reset remains a deliberate destructive boundary and clears the entire local dataset. Cross-version clients and partial import of approval history are unsupported.

## Verification

Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, `npm run check:lock`, and `npm run check:bundle`. For native IndexedDB coverage, run `node scripts/check-approval-indexeddb.mjs` with a supported Node release and local Chrome or Chromium. Set `INVPREDICT_CHROME_PATH` if needed. It uses a temporary browser profile and loopback server. The smoke test exercises rollback, a competing ordinary autosave, durable replay through a new connection, and exactly one persisted effect, posting receipt, and audit entry.
