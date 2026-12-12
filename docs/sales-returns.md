# Sales returns, GST credits and customer refund settlements

## Workflow

The feature creates two distinct approval kinds. `sales-return` records goods that were physically received and inspected, and issues one credit note against their original sales invoice. `customer-refund` records evidence of an already completed settlement. A credit note never sends money or creates a payment row. A refund never changes the invoice's original billed amount or payments.

The return form selects an issued invoice for a shipped or delivered order and records returned quantities by original invoice line, warehouse and condition. The operator identifies a verified, unexpired, unrecalled batch before restocking a batch-tracked item. The preview shows the proposed credit. A request still needs submission, review by a different authorized operator, and posting through the shared approval engine.

| Condition | Posted effect |
| --- | --- |
| Resalable | Restore item and warehouse stock, and the chosen batch when applicable |
| Faulty, damaged, expired, unsellable | Append a quarantined return disposition without writing available-stock collections |

Dispositions belong in the existing Dead Stock view using `SalesReturnQuarantinePanel`. Its props contain records and display lookups only. Never pass these records to the existing damage-deduction, disposition-update, or Repaired restock handlers. There is no automatic release from quarantine.

## Credit and refund calculations

An original invoice needs its recorded line quantities, taxable values, tax rates and component amounts. The planner consumes cumulative returned quantity by original line index, including all previously posted returns. It rejects changed or missing evidence, an over-return, a mismatch with the original sales order, and incompatible historical credits.

Amounts are stored as safe integer paise, and quantities fit six exact decimal places. Recorded invoice component amounts are reconciled with the original totals. Where the original components have fractional paise, floor allocation and largest remainders preserve the rounded invoice gross. Ties follow invoice line order, then taxable, CGST, SGST and IGST order within the line. Each partial credit gets the difference between the rounded proportional cumulative component totals before and after the return. This reproduces the full credit after all eligible quantities have been returned. The planner uses the original invoice evidence and does not recalculate tax from the current product master.

A credit reduces that invoice's outstanding receivable. Actual payment rows take precedence when computing how much was paid. An invoice's historical paid amount is available only as a fallback for display. An approved settlement needs actual payment records, a distinct recorded settlement reference, and sufficient remaining credit on both the note and the invoice. Display customer outstanding balances and refundable surpluses separately. The implementation does not automatically offset surplus from one invoice against another.

## Coordinator integration

- `salesReturnTypes.ts` defines feature-owned structural producer DTOs for `salesReturns`, `creditNotes`, `customerRefunds`, and `returnDispositions`. All new records include `id`, `requestId`, `operationId`, `postedAt`, and `postedBy`. Each persisted record ID also appears in the posting receipt's effect IDs. The return planner bounds quarantine effect counts to stay within the engine limit.
- Register `salesReturnPolicy` under `sales-return` and `customerRefundPolicy` under `customer-refund` from `salesReturns.ts`. Use the coordinator's normalized persisted arrays and existing engine. The sales-return maker requires `createSO`. Posting requires `createSO`, `makeAdjustments`, and `recordPayment`. Refund creation and posting require `recordPayment`. The engine applies maker/checker and review authorization.
- `previewSalesReturn(data, draft)` and `previewCustomerRefund(data, draft)` bind the evidence for the corresponding create or revise command. The synchronous planners revalidate the approved payload against the newest persisted invoice, returns, credits, and relevant stock or settlement evidence. They return collection replacements without I/O or UI mutations. The engine owns the atomic commit, transition, and audit event.
- Mount `SalesReturnsPanel` in the applicable sales or billing area. It submits draft data through its injected `requestDraft` callback and has no posting controls. The shared workflow UI should manage submission, decisions and posting. Mount `SalesReturnQuarantinePanel` in Dead Stock, and pass `projectSalesReturnBalance` or `projectCustomerReturnBalances` into the coordinator's balance display and payment-cap checks where appropriate.
- After a posting completes, refresh the managed store from the committed snapshot before enabling further billing or stock edits. A reference is persisted only once for a refund, using case-insensitive matching with normalized whitespace. Retain the approval command ID on retries.

## Boundaries

This feature branch does not mount production routes, change persistence or permissions, or activate live posting. The coordinator must normalize and validate the new collections on legacy load. The approvals compatibility test seeds those arrays and runs the feature through the actual engine using test-only in-memory storage.

Resalable stock is blocked when current item, warehouse or batch quantities do not reconcile, or when a verified batch is unavailable. Each request handles at most 32 independently indexed invoice lines, and each line uses one return destination. Separate receipts can be recorded as partial returns. Entirely zero-credit requests, invoices with missing or unsupported line evidence, and returns that would require new lots or distinct credit allocation are outside this phase. No statutory filing integration, external settlement execution, or quarantine release is provided.
