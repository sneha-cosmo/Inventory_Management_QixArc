# Phase 2 approval integration

The three feature branches and the coordinator branch each start at approval commit `8759df7b50027894bc22fc9e4903964b7397f2aa`. The coordinator branch supplies the shared schema, validators, backup transaction fix, and posting adapter. This stage leaves the feature panels and policies unmounted.

## Persisted collections

Each posted record has its own ID plus the approval command ID, request ID, posting timestamp, and posting operator. Its ID must be listed in the matching post event. Core records are required for each recognized posted workflow. The user-facing posting receipt and the business rows commit together.

| Workflow kind | Persisted collections | Evidence owned by the feature |
| --- | --- | --- |
| `stock-take` | `stockTakes` | Item, warehouse, optional lot, expected count, ordered count attempts and final variance. Nonzero lines link to their legacy correction adjustments. |
| `sales-return` | `salesReturns`, `creditNotes`, `returnDispositions` | Invoice line and customer, quantity split, exact tax amounts in paise, and quarantine evidence. |
| `customer-refund` | `customerRefunds` | Linked return credit note, actual payment evidence, positive refund amount, method and reference. |
| `purchase-return` | `purchaseReturns` | Supplier, PO, receipt audit record, warehouse, batch and returned quantity. |
| `supplier-return-settlement` | `supplierCredits` | Linked physical return, invoice, credit or refund kind, amount and supplier evidence reference. |

Legacy snapshots default missing collections to empty arrays. Provided fields must validate. Backups with approvals and business posting records must agree on both histories before additive import. Ordinary autosave cannot replace or drop posting records. Trusted workflow policies can append to their allowlisted collections in the existing approval transaction. The policy owns domain-specific rules, including cumulative quantities, outstanding balances and eligibility.

## Store integration

After review, the coordinator registers the five workflow policies with `createWorkspaceApprovalAdapter`. Each feature submits typed drafts through that adapter. Agent 2 gets the command callback required by its approval panel, and the same session boundary can support a shared queue for the returns panels. The host is responsible for blocking edits, saving pending state and supplying the selected operator and saved revision when beginning an approval command. The adapter verifies the receipt against the database and applies the committed snapshot through a single host callback. A refresh failure returns `reload_required` with the existing receipt when known. It must not lead the UI to submit a second command.

Future UI mounting includes credit-aware customer balance views and display of quarantined returns in the existing Dead Stock workspace. The quarantine view gets no deduction or repair callbacks. Supplier settlements and customer refunds record evidence. Actual bank transfers and external payment APIs are outside this design.

## Backup writes

Backup merge computes and commits the current snapshot and the pre-merge undo snapshot in the same IndexedDB transaction used by approval posting. Undo atomically restores current and removes the previous slot. The UI updates only after that transaction succeeds. An approval history continues to block full-snapshot undo. LocalStorage is mirrored after IndexedDB commits because these two stores cannot participate in a common transaction. A mirror failure is reported separately, and the committed snapshot retains the history payload.

The backup-versus-post tests cover both winner orders, a failed write, and a rejected undo. Run `node scripts/check-approval-indexeddb.mjs` with Chrome installed to repeat the native IndexedDB check.
