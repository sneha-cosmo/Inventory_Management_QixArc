# Customer Intelligence

Open **Customer Intelligence** in the sidebar with both **View Reports** and **View Financials** permissions. The destination reads existing data. It has no account, balance, invoice, payment, sale, audit, or backup writes. Existing customer and invoice views are available with view-only access and payment reminders disabled. Credit advice never changes sales or credit settings.

## Source records and dates

- Customers are linked by customer ID to sales orders. An issued sales invoice joins by its sales order ID, and a payment joins by invoice ID. Purchase invoices, void and draft invoices, and invoices on cancelled or ambiguously linked orders are excluded. Duplicate row IDs are excluded from their respective calculations.
- Purchasing metrics use delivered orders and the recorded delivery day, falling back to the order day when the delivery day is absent. Invalid and future dates are excluded. The range is inclusive, defaults to 90 days, and uses the app's business timezone. Recency ends on the selected end date. Payment risk, known balances and overdue counts describe today, regardless of the purchase range.
- A new customer is one whose first **recorded completed purchase** is in range. The customer model has no creation timestamp. Active means one or more completed purchases in range and repeat means two or more in range.
- Recorded sales use stored order totals. Tax, returns or discounts are reflected only where captured by a source total; returns and discounts without a reliable order link are not reconstructed. Order frequency counts all reliably dated completions, and average order value divides by purchases with a usable total only.
- The existing invoice balance rule uses linked payment amounts, with a stored paid amount as a fallback when no payment rows exist. Customer Intelligence requires valid dated, unique, positive linked receipts. It marks the balance unverified when linked rows are incomplete or a larger recorded paid aggregate suggests missing receipts. A snapshot-only paid amount can describe current balance but cannot establish when an invoice settled. Balances marked unverified are excluded from known totals.

## Segments and risk

| Component | Thresholds |
| --- | --- |
| Recency | 3 within 30 days, 2 within 31–90, 1 after 90, 0 without a completed purchase by period end |
| Frequency | 3 for four or more completed purchases, 2 for two or three, 1 for one, 0 for none in range |
| Monetary | 3 from ₹50,000, 2 from ₹10,000, 1 above ₹0, 0 for ₹0, unavailable without a reliable total |

Segment priority is Inactive (no purchase or over 180 days), At risk (91–180 days), New (one purchase and its first recorded date in range), Champions (all three scores are 3), Loyal (remaining recent customers with at least two period purchases), then Potential loyal. This avoids using business-wide percentiles that can make small datasets unstable.

Payment risk uses credible due-dated outcomes, either a fully settled invoice or an outstanding invoice whose due day passed. Lateness is the day the last required payment settled the invoice or the current overdue day count for an open invoice. Any unapplied excess payment is excluded from collected value. With fewer than three outcomes risk is insufficient history. Otherwise the score is rounded to a whole point:

- Up to 50 points for the proportion of late outcomes.
- Up to 30 points for the mean delay of late outcomes, capped at 30 days.
- Up to 20 points for outstanding overdue value as a share of eligible billed value.

High requires at least 60 points and two distinct late sales orders. Medium requires at least 25 points, and the balance is Low. Split invoices cannot on their own count as independent late orders for the High gate.

## Advisory estimates

- Suggested credit requires three credible outcomes, two dated full settlements, three valued purchases spanning at least 45 days, and a reliable current outstanding balance. The calculation is recorded sales per 30 period days multiplied by the observed fraction of dated settlements paid in full by the due date, less current outstanding. It floors the result at zero and rounds down to whole rupees.
- Estimated lifetime value is explicitly limited to a **12-month collection run-rate**. It multiplies dated receipts associated with completed sales, capped at each invoice total, per 30 period days by 12. It needs at least 90 observed days, three distinct receipt days in range, and two valued completed purchases in range. It is an estimate at the observed pace and does not model future orders, churn, profit, customer tenure, or probability of payment. Snapshot-only paid amounts cannot support this estimate.
- Known current receivables and recorded sales are shown separately from collections and estimates. The dashboard makes no claim about records missing from the customer or invoice history.
