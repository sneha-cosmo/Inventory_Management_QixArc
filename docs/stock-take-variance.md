# Stock Take and Variance

This feature implements physical counts and variance reports for the approved workflow. It includes an isolated `StockTakePanel` and a pure synchronous planner. The coordinator owns registration, storage, route placement, and the actual post-commit refresh. There are no live stock writes on this feature branch.

## Approval and integration

Register the kind `stock-take` with maker and posting permissions `makeAdjustments`. The approval engine enforces its existing separate-reviewer rule and reviewer permission. Register writable collections `stockTakes`, `inventory`, `stockLevels`, `batches`, and `adjustments`.

`captureStockTakeScope(snapshot, itemId, warehouseId, confirmedUnbatched)` captures the approved source positions and freshness evidence. `stockTakeApprovalValue` returns the versioned JSON command payload. A request can cover multiple item and warehouse combinations. The latest attempt is the counted amount, with earlier readings retained for review. Uncounted means the count array is empty. Entering zero is an explicit observation. Save the draft, submit the reviewed revision, approve with a reason, then confirm posting.

`planStockTakePosting(context, existingStockTakes, now?)` returns an array replacement for `stockTakes` and replacements only for affected legacy collections. Nonzero differences generate individual correction adjustments. The posted line links its optional `adjustmentId` to that adjustment and preserves the lot ID where applicable. Review the current persisted context and call this function inside `ApprovalPolicy.planPosting`. Its effect IDs include the stock take and every created adjustment. A fully counted zero-variance request creates a completion record with no stock or adjustment writes.

The host passes `StockTakePanel` a current snapshot, posted records, selected staff ID, available action flags, a busy flag, and an asynchronous `onExecute(command)` bridge. The bridge is responsible for providing the trusted actor and workspace revision, passing commands to the shared approval engine, and refreshing the committed snapshot. No feature code calls the old adjustment handler or persists data directly.

## Evidence and posting rules

- The item total must match the sum of the warehouse balances. A selected location needs its own recorded balance. If any batches exist at a location for that item, their total must equal the warehouse balance. Unknown coverage is not silently treated as unbatched stock. A location with no batch records needs explicit confirmation before the scope can be captured.
- The baseline binds exact represented inventory, warehouse and batch facts. It also binds item-linked adjustments, transfers, sales, purchasing, production, relevant item and lot audit records, and all completed approval postings. A subsequent relevant stock change or an intervening approval post requires a new capture, even if current totals now happen to agree. Approval drafts and decisions do not invalidate their own count.
- Each scope must include every captured position. Missing counts, changed scope, inconsistent quantities, in-transit transfers touching the location, duplicate or missing identities, invalid batch dates, and stale baselines are rejected. Recalled or expired lot corrections require separate reconciliation. The planner preserves all lot metadata and uses the app's expiry convention, including the expiry day.
- Piece-like and unknown units permit whole quantities only. Known measured units and unit codes permit three decimal places. A measured and indivisible unit conflict blocks counting. Quantities use the exact scaled-integer conversions from the stock model and no binary rounding during aggregation.
- Up to 100 positions per request and 10 count observations per position. The shared approval payload size still applies, so very large evidence histories may need separately scoped counts. One request may not include the same item and warehouse twice.
- This feature does not perform automatic stock reconciliation, create missing warehouse rows or lot identities, or track new authority over quarantine stock. Recounts preserve their numeric history under the same request owner. Individual local entry times are not separately stored. The approval audit establishes the actor and time of the persisted request revision.

## Verification

`npm test -- tests/stockTake.test.ts` covers the rule engine, exact arithmetic, unsafe records, and the approved posting path through the Phase 1 engine. The test fixture supplies the future `stockTakes` collection locally without changing persistence files. Panel verification on this isolated branch includes server-rendered read-only output. Full screen integration and shared IndexedDB posting verification belong to the coordinator's integration gate.
