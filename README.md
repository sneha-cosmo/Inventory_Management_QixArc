# Inventory Reorder & Variance System (React SPA)

A client-side React single-page application built with TypeScript, Vite, Tailwind CSS, Base UI, and Recharts. The application models warehouse inventory management, manufacturing order cost variance tracking, predictive stock reordering, batch and expiration tracking, multi-branch transfer simulation, FIFO valuation, GSTR-1 structure preparation, and client-side role-based access control.

## Technology Stack
- **Framework**: React 18 SPA (TypeScript) with lazy-loaded page modules (`src/pages/*`)
- **Bundler & Dev Server**: Vite (listening on `0.0.0.0:3000`)
- **Styling**: Tailwind CSS v4 with Shadcn Nova design tokens
- **Component Primitives**: Base UI (`@base-ui/react`), Lucide React icons
- **Data Visualization**: Recharts (Responsive bar charts, variance trackers, slab distributions)
- **Data Processing**: PapaParse (CSV streaming), XLSX (Excel parser), math-based EAN-13 barcode validation/generation

## Core Features
1. **Item Master & Logistics Parameters**: Inventory tracking across multiple warehouses, minimum thresholds, safety stocks, daily consumption rates, lead times, HSN/SAC codes, official NIC GST UQC mapping (`CON` excluded; `cones` -> `NOS`, unmapped -> `OTH`), and effective-dated GST slab validation (`src/rules/gstRates.ts`).
2. **Predictive Reorder Engine**: Automated reorder recommendations based on `(dailyConsumption * leadTime) + safetyStock`.
3. **Batch & Expiry Management**: Multi-batch tracking with live expiration countdowns via a timezone-aware injectable central `Clock` (`Asia/Kolkata` default, configurable business timezone) and `useNow()` 60s/focus refresh, harmonized 4-band status classification (`Expired`, `Critical`, `Near Expiry`, `Healthy`), and simulated quarantine/recall workflows.
4. **Production Planning & Variance Analysis**: Planned vs. actual material rate and consumption tracking with manufacturing efficiency KPIs.
5. **Multi-Warehouse & Branch Sync (Simulation)**: Inter-warehouse stock transfers, live transit duration/stuck-transfer alerts, tracking IDs, and simulated sync status panels.
6. **GST Portal, Simulated E-Invoice & Easy Tax Filing (Self-Calculation Tool)**: Draft GSTR-1 structure (`Table 4A` B2B, `Table 5 & 7` B2C, `Table 12` HSN/SAC summary), live GSTIN mod-36 check-character & HSN format checks, deterministic SHA-256 simulated IRN, pure NIC Schema v1.1 draft JSON export (`SellerDtls.Loc`/`BuyerDtls.Loc` require city, official UQCs only) with a separate `*_simulation.json` sidecar (`AckDt` in business timezone `YYYY-MM-DD HH:mm:ss`), dynamic slab breakdowns, ITC offset preview, and JSON/CSV export. **Self-calculation tool — not certified for official filing.**
7. **Tally ERP XML Export (Simulated)**: Draft voucher preview and XML export for Tally accounting software (no live ODBC gateway or Tally server connection).
8. **Bulk & Batch Spreadsheets Importer**: Drag-and-drop CSV/XLSX import wizard with column auto-matching, inline cell validation, formula-injection defense, GST rate warnings against the current statutory schedule, official UQC validation (`CON` remapped to `NOS` with warning), and chunked processing.
9. **Live Derived Statuses & In-App Notification Center**: Pure derived views (`src/rules/derived.ts`, audited in `docs/time-dependent-audit.md`) drive invoice statuses (`overdue` over `partial`, customer aging buckets `Current`/`1-30`/`31-60`/`61-90`/`90+`), sales-order delivery follow-ups (optional auto-delivery rule, OFF by default), stuck transfers, E-Way Bill countdowns, dead-stock aging, and late POs — with deduplicated in-app alerts.
10. **Dedicated Document Printing**: Invoices, Delivery Challans, E-Way Bill previews, and Customer Ledgers print via a hidden iframe (`src/utils/printElement.ts`) with `@page` A4 layout, repeated table headers, stripped interactive chrome (`data-no-print`), preserved simulation/sandbox disclaimers, and an **Open printable page** fallback (`docs/print-checklist.md`).
11. **Role-Based Access Control (Client-Side Demonstration)**: Role switching across Admin, Inventory Manager, Production Supervisor, Billing Clerk, and Staff Viewer backed by a unified permission evaluator and action gate (`src/rules/permissions.ts`, 45 gated actions).
12. **Bilingual Support**: Instant toggle between English and Tamil (தமிழ்) with automated EN/TA key parity checks.

---

## Known Limitations

- **In-Memory Data Only (Browser Storage Scope)**: Nearly all application state (inventory, batches, production orders, purchase orders, sales orders, invoices, payments, customers, suppliers, warehouses, stock levels, transfers, adjustments, staff, audit logs, E-Way bills, notifications, scan history, and language) is stored in React memory and resets to seed data on page refresh. The browser persists **only four `localStorage` keys**:
  - `inventory_production_history` (`src/components/ProductionReorderHistoryPanel.tsx`)
  - `inventory_reorder_history` (`src/components/ProductionReorderHistoryPanel.tsx`)
  - `inventory_billing_tables` (`src/components/SplitMergePanel.tsx`)
  - `inventory_scan_sound` (`src/components/shared/ScannerDialog.tsx` — mute/unmute scan beep)
- **No Sign-In or Server Authentication**: There is no login flow, user account backend, or server-side authorization. The role switcher and RBAC checks are a **client-side demonstration** only.
- **Mock E-Way Bill Provider**: E-Way Bill generation, Part-B vehicle updates, and cancellations run against an in-browser mock (`MockEwayBillProvider`) marked `SANDBOX - NOT A REAL E-WAY BILL`. The `/api/ewb/*` server endpoints described in `docs/ewaybill.md` are **not implemented (design only)**.
- **Uncertified GST & Tally Screens**: GST screens (`GSTR-1 STRUCTURE`), simulated IRNs, and Tally XML exports are **self-calculation tools and are not certified for official statutory filing** or connected to NIC/GSTN/Tally servers.
- **Statutory GST Rates (Confirm With Your Accountant)**: Effective 22 September 2025, `src/rules/gstRates.ts` enforces the current statutory slabs (`0%, 0.25%, 1.5%, 3%, 5%, 18%, 40%`), while pre-22 September 2025 documents retain historical slabs (`12%, 28%`). Existing items with `12%` or `28%` are flagged with an **"Outdated rate - review"** badge rather than changed automatically because the correct rate depends on the goods. **Confirm rates with your accountant.**
- **Simulated Branch Sync & External Channels**: Multi-branch cloud sync and batch recall workflows run in simulation mode. Automated server-side notification delivery (Email, SMS, WhatsApp API, Web Push) is not implemented (WhatsApp payment reminders open user-triggered `wa.me` links).

---

## Verification & Quality Checks

| Check | Command | What It Proves |
|---|---|---|
| **Lockfile Sync** | `npm run check:lock` | Verifies `package.json` and `package-lock.json` agree before `npm ci`. |
| **Unit & Audit Tests** | `npm test` | Runs Vitest across 26 test files (227 tests) covering business rules, live derived views (`derived.ts`), dedicated iframe printing (`printElement.ts`), GSTIN mod-36 check digits & pure NIC v1.1 JSON + simulation sidecar, deterministic simulated E-Invoice SHA-256 IRN & readiness checks, unified 45-action RBAC gates, lockfile sync, GST slab effective dates, wording audits, bundle secret hygiene, date audit samples, relative seed determinism, bulk/batch imports, and E-Way Bill rules. |
| **Type Check** | `npm run typecheck` | Runs `tsc -b` with 0 TypeScript compiler errors. |
| **Lint & Date Guard** | `npm run lint` | Runs `eslint src tests --max-warnings 0` (0 errors, 0 warnings; `@typescript-eslint/no-explicit-any` set to `warn`, `react-hooks/exhaustive-deps` set to `error`, and AST `no-restricted-syntax` date bans) followed by `node scripts/check-no-literal-dates.mjs` scanning `src/` for 7 date/year patterns with an exact 2-file allowlist (`src/rules/clock.ts`, `src/rules/gstRates.ts`) plus `*.test.ts`/`*.test.tsx`. |
| **Build & Bundle Secret Check** | `npm run build && npm run check:bundle` | Produces lazy-split Vite chunks and verifies `dist/` contains no `GEMINI`, `AIza`, or `api_key`-style strings. |

---

## Bulk Item Import

### How to Use It
1. Navigate to **Item Master** (Inventory page).
2. Click the **Import** button located next to **Add New Item**. (Disabled for Billing Clerks and Staff Viewers with a clearance tooltip).
3. Follow the 4-step wizard:
   - **Step 1 - Upload**: Upload your file (`.csv`, `.xlsx`, or `.xls`) via drag-and-drop or file picker, or download a blank template / randomized sample file.
   - **Step 2 - Map Columns**: Headers are automatically matched using aliases (e.g. `Item Code` to `SKU`, `Qty` to `Current Stock`). Required fields (*SKU, Item Name, Category, Unit*) must be mapped.
   - **Step 3 - Review & Validate**: Review Valid / Warning / Error counts, including warnings for GST rates not valid on the current `Clock` date. Select duplicate policy (`Skip duplicates`, `Update existing items`, or `Reject whole file`), edit cells inline, or download an **Errors Only CSV**.
   - **Step 4 - Import & Done**: Items are processed in non-blocking chunks and logged in a single consolidated audit entry.

### Template Columns
| Column Name | Required | Type | Description |
| ----------- | -------- | ---- | ----------- |
| `SKU` | Yes | String | Unique stock keeping unit code |
| `Item Name` | Yes | String | Descriptive product/item name |
| `Barcode` | No | String | 13-digit EAN code (auto-generated if empty) |
| `Description` | No | String | Extended item notes or description |
| `Category` | Yes | String | Item category (e.g., Fabrics, Threads, Accessories) |
| `Unit` | Yes | String | Unit of measure (e.g., kg, pcs, rolls, mtr, cones) |
| `HSN/SAC` | No | String | 4- or 6-digit HSN/SAC code based on turnover setting |
| `GST Rate (%)` | No | Number | Valid statutory GST slab for today's date (`0, 0.25, 1.5, 3, 5, 18, 40`) |
| `UQC` | No | String | Official NIC GST Unit Quantity Code (`MTR`, `PCS`, `NOS`, `KGS`, etc.; `CON` is mapped to `NOS` with warning) |
| `Unit Cost` | No | Number | Purchase cost per unit (>= 0) |
| `Selling Price` | No | Number | Selling price per unit (>= 0) |
| `Current Stock` | No | Number | Initial quantity on hand (>= 0) |
| `Minimum Threshold` | No | Number | Reorder threshold level (>= 0) |
| `Safety Stock` | No | Number | Safety buffer stock (>= 0) |
| `Daily Usage` | No | Number | Daily consumption rate (>= 0) |
| `Lead Time (days)` | No | Number | Supplier delivery lead time in days (>= 0) |
| `Warehouse` | No | String | Destination warehouse name or ID |

### System Limits & Security Rules
- **File Types**: `.csv`, `.xlsx`, `.xls`
- **Max File Size**: 5 MB
- **Max Rows**: 5,000 rows per file
- **Formula Injection Defense**: Cells starting with `=`, `+`, `-`, `@` in text fields are rejected. Whitespace is trimmed and strings capped at 1,000 characters.
- **Audit Logging**: One consolidated in-memory audit entry per import batch.

---

## Batch & Expiry Import Feature
Allows Admins and Inventory Managers to register manufacturing and expiry dates for batches linked to existing inventory items.
- **Stock Relationship & Rule**: An item's stock is the sum of its batches. Importing batches raises the parent item's `currentStock` and warehouse allocation in `stockLevels`.

---

## In-App Notification Center
Continuously evaluates stock shortages, batch expirations, overdue invoices, and transit delays in-memory:
- **Deduplication, Auto-Removal, Open PO Suppression, Escalation, and Per-User State** (stored in React memory for the current session).
- **Configurable thresholds** (Near-Expiry Days default 30, Critical-Expiry Days default 7, Stuck Transfer Days default 3) audited on save.

---

## Real Barcode Scanning (Camera + Hardware Keyboard Wedge)
Fully client-side barcode scanning in `ScannerDialog` (header **Finder** and **Sales → Scan to Sell**) plus global hardware scanner support on the Sales page (`src/hooks/useWedgeScanner.ts`):
- **Supported Browsers & Decoding Engines**:
  - **Native `BarcodeDetector` (zero extra bundle):** Chrome / Edge on Android, macOS, and ChromeOS (formats: `ean_13`, `ean_8`, `upc_a`, `upc_e`, `code_128`, `code_39`, `qr_code`).
  - **Lazy ZXing Fallback (`@zxing/browser`):** Automatically loaded via dynamic `import()` as a separate `vendor-zxing` chunk on Safari (iOS/macOS), Firefox, and desktop Chrome/Edge builds without native `BarcodeDetector`.
  - **Privacy & Hardware Lifecycle:** Video frames are decoded strictly in-browser and never stored or transmitted. All `MediaStream` tracks and timers stop automatically when the dialog closes, unmounts, or the browser tab is hidden.
- **HTTPS Requirement for Camera Access**:
  - Browsers only expose `navigator.mediaDevices.getUserMedia` in secure contexts (`https://` or `http://localhost`).
  - For testing on a phone over a local LAN, run `npm run dev:https` (enables `@vitejs/plugin-basic-ssl` with a self-signed dev certificate without altering the standard `npm run dev` script).
  - Manual entry and USB/Bluetooth scanners remain usable in every non-camera state (HTTP, denied permission, missing camera, busy camera, unsupported browser).
- **USB / Bluetooth Keyboard-Wedge Scanners**:
  - Hardware HID scanners emit characters in rapid bursts (`< 50 ms` between keys) terminated by `Enter`.
  - `useWedgeScanner` buffers fast bursts while ignoring normal human typing, and runs globally on the **Sales** page (adding/incrementing scanned items directly into a draft Sales Order) as well as inside `ScannerDialog`.
  - Leading AIM symbology prefixes (e.g. `]E0`), control characters (`CR`/`LF`/`Tab`), case differences in SKUs, and UPC-A ↔ leading-zero EAN-13 equivalences are normalized automatically (`src/rules/scanParsing.ts`).


## Supabase sign-in and MCP

For an authenticated read-only workspace, copy .env.example to .env.local and set the project URL and browser publishable key. The existing VITE_SUPABASE_ANON_KEY variable also accepts a legacy anon JWT. Keep environment files private. With both values empty, the local demo and backup workflows work as before.

Signed-in staff use their database role. Business data stays in memory for that session. Full raw audit history is requested for Admin only, and non-admin reports rely on available business records. Where authoritative receipt evidence is unavailable, live return verification remains unavailable. The browser does not perform live posting or restore hosted data from a backup.

The Local JSON MCP and Supabase MCP run independently. See [Local JSON MCP](mcp/README.md) and [Supabase MCP and monitoring](mcp-supabase/README.md). The Supabase server exposes 13 read-only tools. The hosted audit-access remediation requires a separately approved database rollout.
