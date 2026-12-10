# Manual Print & PDF Export Verification Checklist

Because automated tests run in Node without a physical print spooler or PDF rasterizer, perform this quick visual check in Chrome/Edge whenever printing or PDF export changes.

## Before & After — Decluttered Document Actions (`DocumentActions`)

| Area | Before | After |
| :--- | :--- | :--- |
| **Footer controls** | Invoice dialog footer rendered 5 separate buttons (`Download NIC v1.1 JSON (Draft)`, `Simulation Sidecar`, `Download PDF`, `Open printable page`, `Print`) plus a multi-line yellow blocked-print banner. All 4 dialogs maintained separate footer markup. | One shared sticky `DocumentActions` footer across Invoice, Delivery Challan, Sandbox E-Way Bill, and Customer Statement: one-line shortened disclaimer on the left and at most **3 visible controls** on the right (`Download PDF`, `Print`, and a keyboard-accessible `More` icon menu holding `Open printable page`). Printed and PDF outputs keep the full `not certified` / `SIMULATED` wording. |
| **E-Invoice drafts** | `Download NIC v1.1 JSON` and `Simulation Sidecar` appeared both in the invoice footer and as separate buttons inside the e-invoice panel (plus a pre-IRN `NIC JSON` button). | Moved out of the footer into a single **`Export draft`** dropdown inside the top e-invoice panel, shown **only after an IRN exists**, containing `Download NIC v1.1 JSON (Draft)` and `Simulation Sidecar`. |
| **Blocked printing & embedded preview** | A full-width yellow inline banner appeared inside the dialog on blocked print; `Print` stayed the primary button even when embedded. | Replaced the yellow banner with a compact one-line dark toast (`role="status"`, **Download PDF** button, dismiss button, auto-hides after **6 seconds**, shown **at most once per session** using memory/`sessionStorage` with no `localStorage` key). When embedded (`window.self !== window.top`) or after a blocked print, **Download PDF** becomes the filled primary button and **Print** moves into the **More** menu with tooltip *"Printing is unavailable in this embedded preview"*. |
| **Spacing, mobile & i18n** | Buttons varied between `h-8` and `h-9` and wrapped across multiple rows on narrow screens; action labels were English-only. | All footer controls are **40 px tall** (`h-10`) with consistent **8 px gaps** (`gap-2`), sticky at the dialog bottom, stacked disclaimer-above-buttons under 640 px with zero horizontal scrolling at 360 px width, keyboard-operable menus (`Enter`, `Space`, `Escape`, `ArrowUp`, `ArrowDown`), and full English + Tamil labels. |

## Shared Print & PDF Export Guarantees
- **Top-level iframe printing (`src/utils/printElement.ts`)**:
  - Prints ONLY the document inside a zero-sized fixed `<iframe>` (`position: fixed; width: 0; height: 0; border: 0` — never `display: none`).
  - Waits for iframe `load`, stylesheets, and images before calling `contentWindow.focus()` and `contentWindow.print()`.
  - Cleans up the iframe on `afterprint`, with a bounded timeout fallback.
  - Strips all `[data-no-print]` action buttons, search bars, tab ribbons, and dialog chrome, and never prints the left sidebar or top header.
- **Blocked-print detection & embedded mode (`src/utils/printElement.ts` + `DocumentActions`)**:
  - Waits **800 ms** for a `beforeprint` event after invoking `print()`.
  - If none arrives (e.g., Chrome sandboxed embedded preview without `allow-modals`), logs a `console.info` diagnostic with the reason, remembers blocked state in memory/`sessionStorage`, swaps **Download PDF** to primary, moves **Print** into the **More** menu, and displays a compact one-line toast (auto-hides after 6 s, at most once per session) with a **Download PDF** button.
- **Lazy-loaded A4 PDF export (`src/utils/documentPdf.ts`)**:
  - Dynamically imports `jspdf` and `jspdf-autotable` on demand so the initial app bundle does not grow.
  - Builds native A4 text-and-table PDFs (not screenshots), formats currency with ASCII `Rs` for standard PDF fonts, and stamps `"SIMULATED | SANDBOX - not NIC signed - not certified for filing"` plus `Page X of Y` in every page footer.

---

## Environment Verification Checklist

### A. Embedded Preview (Sandboxed Iframe)
- [ ] Open any of the 4 documents (**Sales Invoice**, **Delivery Challan**, **Sandbox E-Way Bill**, **Customer Statement**) inside the embedded preview.
- [ ] Click **Print** → wait ~1 second. Confirm no silent failure occurs:
  - [ ] Console shows `[InvPredict Print] Printing blocked: No beforeprint event fired within 800ms...`.
  - [ ] Inline amber notice appears: *"Printing is blocked in this embedded preview. Download the PDF, or open the app in its own browser tab."* with a **Download PDF** button.
- [ ] Click **Download PDF** (either in the dialog action bar or inside the blocked-print notice) → confirm an A4 `.pdf` file downloads immediately.
- [ ] Open the downloaded PDF in Chrome/Adobe Reader → verify selectable text and tables (not rasterized screenshots), `Rs` amounts with no broken glyph boxes, and the footer (`SIMULATED | SANDBOX - not NIC signed - not certified for filing` + page number) on every page.

### B. Deployed Page (Top-Level Origin)
- [ ] Open the deployed app URL directly in Chrome/Edge (top-level window, not inside a sandboxed iframe).
- [ ] Click **Print** on each of the 4 documents → confirm the native browser print preview opens directly without triggering the blocked-print notice.
- [ ] Confirm only the document prints (no left sidebar, no top role bar, no `[data-no-print]` controls), tables repeat headers across page breaks, and closing the dialog removes the hidden `[data-invpredict-print-frame]` iframe from `document.body`.
- [ ] Click **Download PDF** on each document → confirm the generated A4 `.pdf` downloads cleanly and matches the on-screen totals and notices.

### C. New Browser Tab (`Open printable page` / Standalone Tab)
- [ ] Open the app in its own browser tab (or click **Open printable page** from any document dialog in a top-level window).
- [ ] Confirm the standalone A4 HTML page renders with full styling, no app chrome, and no `[data-no-print]` buttons.
- [ ] Press `Ctrl+P` / `Cmd+P` → confirm clean A4 pagination and preserved compliance banners (`SIMULATED`, `NOT SIGNED BY NIC`, `SANDBOX - NOT A REAL E-WAY BILL`, `not certified`).

---

## Document-by-Document Checklist

### 1. Sales Invoice (`ViewInvoiceDialog`)
- [ ] Opens from **Billing → Invoices → View** or **Sales Orders → View Invoice**.
- [ ] **Download PDF** produces `Invoice_<ID>.pdf` containing: seller legal name & GSTIN, Bill To, items table (HSN, GST rate, quantity, unit price, taxable amount), CGST/SGST/IGST breakup, Grand Total, Amount Paid, Balance Due, derived status (`OVERDUE (Nd)` + `Partial: Rs ... paid` when applicable), and **SIMULATED IRN** panel text (`SIMULATED`, `NOT NIC SIGNED`, IRN hash, Sim Ack No, timestamp).
- [ ] Every page footer displays `SIMULATED | SANDBOX - not NIC signed - not certified for filing` and `Page X of Y`.
- [ ] **Print** in a top-level tab shows only the invoice (no embedded E-Way Bill form or buttons) and fits cleanly on A4.

### 2. Delivery Challan (`DeliveryChallanModal`)
- [ ] Opens from **Branch Sync & Transfers → Challan**.
- [ ] **Download PDF** produces `Delivery_Challan_<NO>.pdf` with Rule 55 header, Distinct Persons compliance warning (when GSTINs differ), Consignor/Consignee blocks, goods table (HSN, qty, declared value in `Rs`), attached E-Way Bill ref (if any), Authorized Signatory block, and compliance footer on every page.
- [ ] **Print Challan** in a top-level tab prints only the challan layout; in embedded preview shows the blocked-print notice with **Download PDF**.

### 3. Sandbox E-Way Bill (`EwayBillPanel` → Form GST EWB-01 Preview)
- [ ] Opens from **Invoice → E-Way Bill → Print E-Way Bill** or **Transfer → E-Way Bill → Print E-Way Bill**.
- [ ] **Download PDF** produces `Sandbox_EWayBill_<NO>.pdf` with prominent `"SANDBOX - NOT A REAL E-WAY BILL"` header banner, Part-A (Supplier/Recipient GSTINs, doc number, consignment value in `Rs`, HSN item table), Part-B (Mode, Vehicle No, Distance, Transporter, Valid Until with business timezone), and compliance footer on every page.
- [ ] **Print / Save PDF** in a top-level tab prints only the Form GST EWB-01 layout; in embedded preview shows the blocked-print notice with **Download PDF**.

### 4. Customer Statement (`CustomerHistoryDialog`)
- [ ] Opens from **Billing → Customers → History / Profile**.
- [ ] **Download PDF** produces `Customer_Statement_<Customer>_<Date>.pdf` with customer contact & GSTIN header, Account Summary metrics in `Rs`, Receivables Aging table (`Current`, `1-30`, `31-60`, `61-90`, `90+`), Invoices table with derived statuses, Chronological Activity Ledger, and compliance footer on every page.
- [ ] **Print Statement** in a top-level tab prints the statement without tab buttons or search inputs; in embedded preview shows the blocked-print notice with **Download PDF**.
