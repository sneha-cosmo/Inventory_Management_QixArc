# Time-Dependent Values Audit

Every time-dependent status, aging bucket, countdown, and formatted date/time across InvPredict is **derived from the active `Clock` and the live `useNow()` tick**, never frozen on stored entities or formatted in raw UTC.

## Live Clock & Business Timezone

- **Clock Source**: `src/rules/clock.ts` (`Clock`)
- **Business Timezone Setting**: Configurable in **Notification & Alert Settings** (`businessTimezone`, default `Asia/Kolkata`).
  - `Clock.getCurrentDateString()` and `Clock.formatDate()` resolve calendar dates (`YYYY-MM-DD`) in the configured business timezone via `Intl.DateTimeFormat`, never `toISOString().split('T')[0]` (UTC).
  - `Clock.formatDateTime()`, `Clock.formatDisplayDate()`, `Clock.formatDisplayTime()`, and `Clock.formatDisplayDateTime()` format timestamps in the configured business timezone across UI screens, audit logs, E-Way Bill print previews, Customer History exports, and console logs.
- **Live Ticker**: `src/hooks/useNow.ts` (`useNow()` / `subscribeLiveClock()`)
  - Updates React state every **60 seconds** (`60_000 ms`) and immediately when the browser tab regains focus (`window` `focus` or `document` `visibilitychange` -> `visible`).
  - Passed down from `useInventoryStore` (`now`) through `src/App.tsx` to all time-dependent pages and notification evaluators.

## Audit Matrix of Every Time-Dependent Value

| Value / Indicator | Pure Rule / Source | Screens / Consumers | Update Trigger |
|---|---|---|---|
| **Invoice Status (`paid`, `partial`, `unpaid`, `overdue`, `draft`, `void`) & `daysOverdue`** | `invoiceView(invoice, payments, now)` in `src/rules/derived.ts` (delegating to `computeInvoiceStatus` in `src/rules/invoice.ts`) | `src/pages/Billing.tsx` (badges, status filter, Overdue Accounts tile count & amount, Add Payment dropdown), `src/components/shared/ViewInvoiceDialog.tsx`, `src/components/CustomerHistoryDialog.tsx`, `src/utils/notificationCenter.ts`, `src/rules/einvoice.ts`, `src/rules/gstRates.ts` | Live `now` (60s / tab focus) + payment changes |
| **Customer Receivables Aging (`Current`, `1-30`, `31-60`, `61-90`, `90+`)** | `summarizeCustomerAging(invoices, payments, now)` in `src/rules/derived.ts` | `src/components/CustomerHistoryDialog.tsx` (sidebar breakdown & `.txt` ledger export) | Live `now` + payment changes |
| **Sales Order Delivery Follow-Up (`daysSinceShipped`, `needsFollowUp`)** | `deliveryFollowUp(order, now, thresholdDays)` in `src/rules/derived.ts` | `src/pages/Sales.tsx` (row chip & order view), `src/components/shared/ViewInvoiceDialog.tsx`, `src/utils/notificationCenter.ts` (`unconfirmed_delivery` alert for Admin, Inventory Manager, Billing Clerk) | Live `now` + `deliveryFollowUpDays` setting (default 7) |
| **Optional Sales Order Auto-Delivery** | `applyAutoDeliveryRule(orders, now, enabled, afterDays)` in `src/rules/derived.ts` | `src/hooks/useInventoryStore.ts` (`useEffect` on `now`; **OFF by default**). When enabled, marks eligible `shipped` orders `delivered` and logs an audit event by `System` (`"Auto-delivered by rule"`). | Live `now` when `autoDeliverEnabled === true` |
| **Batch Expiry Classification & Days Remaining** | `classifyExpiry(expiryDate, now)` in `src/rules/expiry.ts`, `calculateExpiryStatus` in `src/utils/batchImport.ts` | `src/pages/Batches.tsx`, `src/utils/notificationCenter.ts`, `src/components/BatchImportModal.tsx` | Live `now` |
| **E-Way Bill Validity Countdown & 24h Cancellation Window** | `ewayBillCountdown(ewb, now)` in `src/rules/derived.ts`, `canCancelEwb(ewb, now, settings)` in `src/rules/ewayBill.ts` | `src/components/EwayBillPanel.tsx`, `src/components/BranchSyncTransferPage.tsx`, `src/components/DeliveryChallanModal.tsx` | Live `now` |
| **In-Transit Stock Transfer Delay** | `transferTransitStatus(transfer, now, thresholdDays)` in `src/rules/derived.ts` | `src/components/BranchSyncTransferPage.tsx` (delayed chip), `src/utils/notificationCenter.ts` (`stuck_transfer` alert) | Live `now` + `stuckTransferDays` setting (default 3) |
| **Dead / Slow Stock Aging** | `deadStockAging(lastMovementDate, now, deadThresholdDays)` in `src/rules/derived.ts` | `src/components/DeadStockDamagedPage.tsx` | Live `now` + selected threshold |
| **Purchase Order Lateness** | `purchaseOrderLateness(po, now)` in `src/rules/derived.ts` | `src/pages/Purchase.tsx` (`Late by Nd` chip when `expectedDate` is set on open POs) | Live `now` |
| **GST Rate Effective Schedule** | `getValidGstRates(date)` in `src/rules/gstRates.ts` | `src/pages/ItemMaster.tsx`, `src/utils/bulkImport.ts`, `src/components/EasyTaxFilingPanel.tsx` | `Clock.getCurrentDate()` / document date |
| **Audit Log & Activity Timestamps** | `Clock.formatDisplayDate()`, `Clock.formatDisplayTime()`, `Clock.formatDisplayDateTime()` | `src/pages/AuditLogs.tsx`, `src/components/BranchSyncTransferPage.tsx`, `src/components/TallySyncPanel.tsx`, `src/components/CustomerHistoryDialog.tsx` | Business timezone setting |
