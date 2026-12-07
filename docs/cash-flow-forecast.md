# Cash-flow forecast

Open **Analytics & Reports → Cash Flow Forecast**. Access uses the existing financial and report viewing permissions. Forecast controls are read-only and their selections are local to the report.

## Read the forecast

- Select 30, 60, or 90 days. The first day is the current business calendar day. Weekly periods start on that day and run for up to seven days. Monthly periods follow calendar months. Both views clip the last period at the selected end date.
- **Due-date collections** show recorded open sales invoice balances due within that window at face value.
- **Estimated receipts** apply the selected hypothetical scenario to open balances, with separately identified estimates for dated and overdue collections. These assumptions are planning inputs without a collection-history calibration.
- **Recorded invoice outflows** include open supplier invoices with usable payment dates. The report places recorded overdue supplier obligations on the current day as amounts due now. Other balances follow their recorded due date. Purchase order totals and delivery dates are excluded.
- **Partial net movement** subtracts covered supplier outflows from estimated customer receipts. It is unavailable when either side lacks a usable basis. Opening and closing cash are unavailable from the workspace.
- Overdue and undated balances appear in the coverage summary. Undated or invalid due dates remain visible in the invoice evidence and outside timed totals. Supplier and customer evidence links to the originating invoice and order IDs and shows how the open balance was calculated.

## Scenario assumptions

The comparison shows all three estimated receipt totals. The scenario selector controls the chart and period detail.

| Scenario | Dated receivables | Overdue receivables |
| --- | --- | --- |
| Baseline | 80% on the recorded due date | 25% after 14 days |
| Conservative | 60% seven days after the recorded due date | Excluded from timed estimates |
| Optimistic | 100% on the recorded due date | 50% after seven days |

Overdue delays are measured from the forecast calculation date. Scenario amounts landing beyond the selected horizon remain outside the totals. Amounts are rounded to paise per invoice. Scenarios leave covered supplier outflows at their recorded obligations.

## Coverage and freshness

The report uses sales invoices, recorded purchase invoices, and linked payments as of the calculation date. Payments reduce outstanding balances. Existing invoice paid amounts serve as a fallback when an invoice has no linked payment records. A future-dated payment is excluded from amounts received as of the calculation date. If a recorded paid amount differs from linked payments, the report flags the discrepancy and uses linked payments when the balance is otherwise usable.

Draft, void, paid, and future-issued invoices are excluded from open balances. Conflicting identities, invalid monetary records, contradictory paid status, and uncertain linked payments are flagged in coverage. Identical invoice or payment records count once. Valid open purchase invoices can be present in imported data; workflows that log only purchase orders produce no reliable supplier cash dates. Unrecorded operating expenses, bank balances, and other cash movements remain outside coverage.

Calculation time uses the application's business clock. The workspace snapshot timestamp indicates the last local save and reflects no external data feed. No transaction, inventory balance, source file, or stored report settings are changed by viewing or switching scenarios.
