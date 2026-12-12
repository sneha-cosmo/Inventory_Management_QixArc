# Purchase Returns contract

This feature supplies local, approval-controlled request forms and pure posting planners. The existing Purchase and Billing screens remain unchanged until coordinator integration. The panel creates drafts through the injected approval bridge. The shared approval UI owns submit, review and post.

## Physical return

Create a `purchase-return` request with `purchaseOrderId`, `supplierId`, `receiptAuditId`, `warehouseId`, `batchId`, `itemId`, `quantity` and `reason`. A request applies to one receipt and lot. Returning stock from multiple lots requires separate requests. Each quantity may use up to three decimal places and must fit in safe integer thousandths.

The posting-time planner matches the existing Goods Receipt audit format to the PO's first received line, current supplier, item and warehouse, unique lot, and recorded receipt day. Ambiguous, missing, or renamed evidence requires review and blocks posting. The planner caps cumulative returns against the receipt and PO received quantities. It requires coherent item, warehouse and batch balances and stock remaining in the exact non-recalled lot. It subtracts from the item, warehouse and batch once, and leaves the original PO and receipt audit intact.

## Supplier settlement

Create a separate `supplier-return-settlement` request with `purchaseReturnId`, `supplierId`, `invoiceId`, `kind` (`credit` or `refund`), `amountPaise` and `evidenceReference`. It requires a posted physical return, a unique active purchase invoice linked to the PO, and one priced invoice line fully matched to the receipts. Credit records require outstanding invoice value. Refund records require actual linked supplier payment records. Evidence references are unique per supplier without regard to case. Combined settlement cannot exceed the value attributable to the return. The cap prorates the invoice line gross in integer paise and rounds the upper limit down.

Supplier credits and received refunds are evidence of distinct settlement types. This phase does not issue payments, convert credits to refunds, modify original payments or invoices, infer supplier credits from receipt prices, or change Billing balance projections. Physical returns can post without a matched invoice. Financial settlement is unavailable until the requisite invoice and payment evidence exists. Multi-line or multi-invoice purchase documents require more precise allocation evidence before they can be settled using this feature.

## Coordinator interface

- Mount `PurchaseReturnsPanel` with the current snapshot, `PurchaseReturnRecords`, capabilities for drafting each type, and the asynchronous `onRequest(kind, payload)` callback.
- Register `purchaseReturnPolicy` and `supplierSettlementPolicy` with the shared engine. Bind their synchronous `planPosting` to `planPurchaseReturn(context, history)` and `planSupplierSettlement(context, history)` respectively. Read both history arrays exclusively from the transaction snapshot, never from a React closure.
- Physical posting requires `receivePO` and `makeAdjustments`. Settlement requires `receivePO` and `recordPayment`. Shared engine rules require an authorized reviewer distinct from the request owner.
- `purchaseReturns` stores the common posting record fields `id`, `operationId`, `requestId`, `postedAt` and `postedBy`, plus the physical request fields. `supplierCredits` stores the same common fields plus the settlement request fields. Use `operationId` as the single effect ID. Store all changed collections together through the shared transaction. Planned updates must never be applied with React setters or standalone saves.
