# Manual Print Verification Checklist

Because automated tests run in Node without a physical print spooler or PDF rasterizer, perform this quick visual check in Chrome/Edge (`Ctrl+P` / Save as PDF) whenever print templates change.

## Shared Print Guarantees (`src/utils/printElement.ts`)
- Prints ONLY the document inside a hidden `<iframe>` with `@page { size: A4; margin: 12mm; }`.
- Removes all `[data-no-print]` action buttons, search bars, tab ribbons, and dialog chrome.
- Never prints the left sidebar navigation or top role-switcher header.
- Repeating `<thead>` headers (`display: table-header-group`) on multi-page tables; table rows avoid mid-row page splits (`break-inside: avoid`).
- Preserves background badges/shading (`print-color-adjust: exact`).
- Provides an **"Open printable page"** fallback button opening the exact same standalone A4 HTML in a new browser tab if a browser/iframe blocks inline `iframe.contentWindow.print()`.

## Document-by-Document Checklist

### 1. Sales Invoice (`ViewInvoiceDialog`)
- [ ] Opens from **Billing → Invoices → View** or **Sales Orders → View Invoice**.
- [ ] Click **Print** → Print preview shows **only the invoice** (no sidebar, no modal overlay, no embedded E-Way Bill form, no Download/Print buttons).
- [ ] Standard invoice fits cleanly on **1 A4 page**.
- [ ] Shows seller legal name, GSTIN, buyer details, derived status (`OVERDUE (Nd)` + `Partial: ₹... paid` when applicable), line items, CGST/SGST/IGST breakdown, Grand Total, Amount Paid, and Balance Due.
- [ ] If Simulated IRN was generated, **"SIMULATED"**, **"NOT SIGNED BY NIC"**, simulated IRN hash, Ack No, and timestamp appear clearly on paper.
- [ ] Footer displays `"Computer-generated draft invoice (Not certified for statutory filing...)"` on paper.
- [ ] Click **Open printable page** → opens clean standalone A4 page in a new tab.

### 2. Delivery Challan (`DeliveryChallanModal`)
- [ ] Opens from **Branch Sync & Transfers → Challan**.
- [ ] Click **Print Challan** → prints only the Rule 55 Delivery Challan frame (plus the Distinct Persons compliance warning banner when source & destination GSTINs differ).
- [ ] Consignor/Consignee details, goods table, attached E-Way Bill ref (if any), and Authorized Signatory block are intact.
- [ ] Draft / not-certified notice appears in the footer on paper.
- [ ] **Open printable page** fallback opens the identical challan in a new tab.

### 3. E-Way Bill (`EwayBillPanel` → Form GST EWB-01 Preview)
- [ ] Opens from **Invoice → E-Way Bill → Print E-Way Bill** or **Transfer → E-Way Bill → Print E-Way Bill**.
- [ ] Click **Print / Save PDF** → prints only the Form GST EWB-01 layout.
- [ ] **"SANDBOX - NOT A REAL E-WAY BILL"** diagonal watermark, header banner, and **"SIMULATED PREVIEW — Not certified or issued by NIC"** footer all appear clearly on paper.
- [ ] Part-A (Supplier/Recipient GSTINs, doc number, HSN items) and Part-B (Mode, Vehicle No, Distance, Valid Until in business timezone) render cleanly on 1 A4 page.
- [ ] **Open printable page** fallback opens the identical preview in a new tab.

### 4. Customer Statement (`CustomerHistoryDialog`)
- [ ] Opens from **Billing → Customers → History / Profile**.
- [ ] Click **Print Statement** → prints the customer contact header, Balance Summary, Receivables Aging (`Current`, `1-30`, `31-60`, `61-90`, `90+`), and the active tab content without action buttons, tab bar, or search input.
- [ ] Footer prints timestamp in business timezone and `"not a certified statutory accounting ledger"` notice.
- [ ] **Open printable page** fallback opens the identical statement in a new tab.
