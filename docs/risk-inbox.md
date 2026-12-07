# Risk Inbox

Open **Risk Inbox** in the sidebar's System group. Users with both report and financial viewing permissions can view evidence. Users who also have the existing audit-management permission can mark each alert reviewed, dismiss it, or reopen it. These actions affect review metadata only. They do not post, block, correct, or delete the underlying transactions.

Filter by severity, category, review status, or alert date. Each card displays the triggering record IDs, observed values and comparison rule. A matching transaction creation audit entry supplies the operator when its recorded business date matches the transaction date and there is no conflicting attribution.

## Detection rules

| Category | Evidence and threshold |
| --- | --- |
| Stock damage or write-off | Recorded severe damage or total loss, or a damage/scrap deduction of at least 25% of the item's recorded minimum stock with a 10-unit floor. High for explicitly severe damage or total loss, or at least twice the threshold. |
| Stock reduction | Deductions other than returns compared with the median of prior reductions of the same type for the same item and warehouse. Flags at three times the median with a 10-unit floor; high at twice that trigger. |
| Repeated reductions | Three or more deductions other than returns for an item and warehouse inside 14 calendar days. At most one alert per item/warehouse in a 14-day span following an emitted alert. Review each episode alongside the individual records. |
| Low selling rate | Sale rate at least 25% below that item's historical median; high at 50%. Rates are quantity-weighted per item and order. The baseline is based on earlier shipped or delivered orders. Older completed records without dispatch dates fall back to their order date. |
| Below recorded receipt rate | Sale rate below the latest unambiguous prior dated receipt rate by at least ₹0.01 after rounding the difference for the same item. High at 20% below. Rates exclude tax. A purchase receipt date or matching Goods Receipt audit event establishes timing; order date alone does not. Each recorded partial receipt preserves its own date for comparisons with later sales. If receipt day rates disagree, the comparison is omitted. This rate is a proxy and does not establish accounting cost or profit. |
| Potential duplicate invoices | Multiple distinct non-void, non-draft invoices for the same type and order ID. A potential duplicate merits a high-priority review and does not establish wrongdoing. |
| Very late purchase | A pending or partly received PO is still open at least 14 calendar days after its recorded expected date. Severity increases from low to medium after 30 calendar days. |

Median comparisons use the most recent 50 eligible prior records within 90 days and require at least six records across three business days. Same-day activity is omitted from historical comparisons because its ordering is usually unknown. Missing or invalid dates, ambiguous duplicate source IDs, cancellations, and missing comparison evidence are omitted where applicable. An overlapping below-cost and historical low-price finding for the same sale/item is shown as a single alert.

The sales model stores negotiated rates and has no list-price or discount field. The report therefore shows observed selling rates and implied deviations without inferring a contractual discount. Legitimate promotions, negotiated rates, or changes in purchase costs can trigger alerts. Review the source records before drawing conclusions.

## Review storage

Review state, reviewer ID/name, and the review timestamp are stored separately in the browser's IndexedDB. A deterministic evidence key ties a status to the corresponding version of the alert. Changed decision evidence creates a new open alert. Restoring exactly the same evidence in the same browser may show its previous review. Review metadata stays with the browser and is excluded from existing backup exports and restores. A full application reset or clearing this site's browser data removes review state. Ordinary reloads preserve it. If local storage is unavailable, the inbox still displays detections while review operations remain disabled.
