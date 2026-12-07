# Supplier Performance Scorecard

Open **Purchase → Supplier Performance**. It requires the existing **View Reports** and **View Financials** permissions. The scorecard reads existing browser-local data. Links open the existing purchase register, supplier register (when the user can manage suppliers), or the linked invoice panel in Three-Way Matching. The scorecard creates no records and does not change supplier selection in Replenishment Planner.

## Data availability

| Source | What it supports |
| --- | --- |
| Supplier master and PO supplier ID | Supplier identity and grouping. Duplicate IDs are ambiguous, so those records are excluded. |
| PO date, status, expected date, and line quantities | Date selection, recorded completion, and quantities where `receivedQuantity` is explicitly present. |
| PO received date or dated Goods Receipt events | Completion date and individual receipt history. The existing receiving workflow updates cumulative first-line quantity. |
| Active purchase invoices linked by PO ID | Comparable recorded unit prices where quantities, item references and units agree. |

The date range includes both endpoints and groups orders by the date the PO was placed, using the application business timezone. Drafts and cancelled orders are excluded. Outcomes reflect the records available **today**, including later outcomes on orders from older cohorts. This is not an as-of reconstruction.

## Ratings

| Component | Weight | Per-order evidence |
| --- | ---: | --- |
| Delivery reliability | 35% | Closed PO with a valid expected day and an unambiguous completion day. Completion on or before the expected day earns one. |
| Quantity accuracy | 30% | Closed PO with an explicit received quantity on every line. Share of lines with an exact quantity match. Quantities of different items are never added together. |
| Price consistency | 25% | Closed PO with comparable active linked purchase invoices covering cumulative received quantities. Share of item lines whose recorded billed unit prices agree with the PO after the matcher rounds each price difference half-up to paise. |
| Order completion | 10% | Closed POs and open POs whose valid expected date has passed. Recorded received status counts as complete. Open POs without a passed expected date do not enter the denominator. |

Each component is the mean of its per-order values, expressed as a percentage. A component needs evidence from at least **three orders**. The overall score is the weighted sum on a 0–100 scale. It requires all four component scores and evidence for **at least half of each component's eligible orders**. Weights stay fixed, so a supplier is not rewarded for missing a component. The summary average includes only suppliers with an overall score.

The scorecard also flags suppliers for attention if a score falls below 80 or recorded evidence shows late delivery, overdue open orders, excess receipts, inaccurate closed quantities, or differing comparable prices. Missing data alone is not a successful outcome or a discrepancy. The monthly trend spans every month between the supplier’s first and last eligible PO in the selected range. Months with no orders or insufficient evidence appear as gaps, with no zero or interpolated score. The chart requires at least two scored months.

## Partial receipts and limitations

- Open partial receipts are shown as pending. They do not earn a quantity score or count as a completed quantity failure. Recorded over-receipts are highlighted even for open orders. Closed short or excessive quantities count against quantity accuracy.
- The scorecard counts distinct dated receipt audit IDs. Identical copies count once, conflicting copies are omitted, and separate same-day events are counted separately. The PO's cumulative quantity is the source of quantity, so historical receipt events are never added to it.
- The expected day must be explicitly recorded on the PO and cannot precede its order day. Actual completion uses a valid PO received date or a single completion audit day for a single-line PO. Contradictory completion days are unavailable. A partial or undated receipt cannot establish on-time delivery.
- Price evidence reuses Three-Way Matching's decimal comparisons and purchase invoice links. An explicitly contradictory supplier reference excludes the order from price scoring. Where the invoice has no separate supplier identifier, the linked PO supplies the association and the detail explains this. Unknown or inconsistent quantities or ambiguous unit prices are excluded. PO lines do not store a separate unit code, so the scorecard uses the explicit GST unit code on the linked item master. Every billed line must have its own matching, supported GST unit code. Codes are trimmed and matched without regard to case. Free-text units, aliases, missing or unknown codes, and the generic `OTH` code do not establish comparability. Closed POs with these gaps stay in the eligible count but do not count as measured price evidence. Missing evidence reduces coverage without counting as poor performance. The item master stores its current unit code, so historic item-unit changes cannot be reconstructed.
- There is no stable invoice-to-receipt allocation or independent PO tax, freight, or fee breakdown. Those amounts are not used as unit-price changes. Legacy closed POs without recorded line quantities can count as workflow completions but have no quantity evidence.
- The scorecard does not create or alter Risk Inbox alerts, post stock, modify suppliers, create POs, or make payments. No fields, dependencies, persistence or backup changes are required.
