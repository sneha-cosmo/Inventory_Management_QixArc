# Manual v3.1 vs. InvPredict Application Specification Matrix

This document provides a comprehensive reconciliation of all discrepancies identified between the user manual (v3.1) and the actual application codebase, detailing the initial state, the hardened post-fix state, and concrete architectural recommendations for future development phases.

---

## 1. Executive Summary of Discrepancies & Resolutions

| # | Domain / Feature | Manual v3.1 Specification | Prior Codebase State | Hardened State (Phase 1-5) | Resolution & Recommendation |
|---|---|---|---|---|---|
| **1** | **Temporal Anchor & Dates** | Real-time calendar operations across all inventory forecasting and aging calculations. | Literal hardcoded date `2026-05-26` in `App.tsx`, `2026-05-28` in `DeadStockDamagedPage.tsx`, and `APP_REFERENCE_DATE` in `batchImport.ts`. | Central injectable `Clock` (`src/rules/clock.ts`) governs all date arithmetic, batch days-left, aging, and overdue computations. | **Adopt Clock:** Real system clock by default; injectable clock for deterministic scenario testing and simulations. |
| **2** | **Batch Expiry Classification** | 4 standard bands: Expired ($\le 0$d), Critical ($< 7$d), Near Expiry ($< 30$d), Healthy ($> 30$d). | 5 non-standard bands: Expired, Urgent ($\le 7$d), Low ($\le 15$d), Caution ($\le 30$d), Optimal ($> 30$d), plus Quarantined. | Harmonized into 4 strict bands: **Expired** ($\le 0$d), **Critical** ($1 \le d \le 7$d; exactly 7 days is Critical), **Near Expiry** ($8 \le d \le 30$d), and **Healthy** ($> 30$d), with an explicit **Quarantined** status filter. | **Adopt Harmonized 4 Bands:** Conforms with standard warehouse SOPs while retaining the Quarantined filter for emergency recall workflows. |
| **3** | **Production & Work Orders** | BOM-driven 3-stage Work Orders (Awaiting $\rightarrow$ Active $\rightarrow$ Completed) with multi-level raw material deduction. | Single-item flat planning without BOM explosion or raw-material auto-deduction. | Maintained single-item flat planning with strict unit-rate variance analysis to respect Phase 0 scope boundary (no multi-level BOMs). | **Phase-Gate Multi-level BOM:** Keep flat model until backend database persistence is provisioned; multi-level BOMs in client memory create race conditions. |
| **4** | **Dashboard Metrics & Cost Variance** | Cost Variance item breakdown chart and signed Net Profit/Loss ($-\text{₹}X$ for loss). | Chart was blank due to empty `INITIAL_ORDERS` array; Net Loss stripped minus sign via `Math.abs()`, displaying `8,280` instead of `-₹8,280`. | Seeded representative completed production orders into `INITIAL_ORDERS`; implemented `formatCurrency` to strictly output negative currency with minus sign (`-₹8,280`). Added empty state for charts. | **Adopt Signed Formatting:** Negative numbers must always show an explicit minus sign to avoid financial misinterpretation. |
| **5** | **HSN/SAC & Tax Fields** | Item Master field list lacked HSN and GST rate, though invoices displayed HSN breakdown. | HSN was optionally present in items and invoices; missing Unit Quantity Code (UQC). | Added `uqc`, `hsnCode`, and `gstRate` to `InventoryItem`; added structured address fields (`addressLines`, `stateCode`, `pin`, `legalName`) to Warehouses, Customers, and Suppliers. | **Update Manual:** Add HSN, GST rate, and UQC to Part C Item Master specification as mandatory GST foundations. |
| **6** | **Goods Receipt on Purchase Orders** | Receiving a PO adds stock to the designated warehouse and creates active batch lots; partial receipt leaves PO `Partially Received`. | PO screen had no receipt action or warehouse destination selection; stock and batches never updated upon order arrival. | Added interactive `ReceiveGoodsDialog` to `PurchasePage`, supporting partial receipt, warehouse credit, automated batch creation, and strict 6-field audit event generation. | **Adopt Code Implementation:** PO receiving workflow is essential for closed-loop inventory tracking. |
| **7** | **Stock Oversell Prevention** | Stock is physical and can never be negative; sales exceeding available stock must be blocked. | Negative stock was prevented only visually in some components; form submissions could submit quantities exceeding stock. | Enforced `validateSaleQuantity` domain rule across Sales Order submission, Dialog controls, and adjustment forms. | **Adopt Strict Enforcement:** Zero tolerance for negative physical inventory. |
| **8** | **Mandatory Adjustment Reasons** | All manual stock corrections require an explicit documented justification. | Reason input was optional in some code paths or accepted blank whitespace. | Enforced non-empty trimmed `reason` parameter on all manual adjustments, writing full details to audit log. | **Adopt Strict Enforcement:** Auditing requirement for statutory and ISO stock reconciliations. |
| **9** | **Inter-Branch Stock Transfers** | Stock leaves source at dispatch, sits in transit, and arrives at destination on receipt. Total physical units conserved across network. | Transfers changed status from `pending` to `transit` and `received` without properly reflecting in-transit quantities in central reports. | Implemented pure domain math `processTransferDispatch` and `processTransferReceipt`; verified total physical unit conservation. | **Adopt Pure Rule:** Preserves total inventory asset value across multiple branches. |
| **10** | **Simulation Disclaimers** | Uncertified features must not mislead operators into assuming external regulatory integration. | Barcode scanner, Branch sync, Batch recall, and Tally/GST filing screens implied live external hardware/API links. | Added explicit badges: `Barcode Scanning: Simulation Mode`, `Multi-Branch Cloud Sync: Simulation Mode (In-Memory)`, `Simulated Emergency Recall Workflow`, and `Not certified for official statutory filing`. | **Retain Honest Disclaimers:** Clarifies prototype/simulation boundaries prior to production API certifications. |

---

## 2. Detailed Sectional Analysis (Manual Parts B to J)

### Part B: System Architecture & Setup
- **Manual Spec:** Enterprise client-server inventory platform with persistent centralized relational storage.
- **Code Reality:** Client-side React 18 SPA with in-memory state initialized from `src/constants.ts`.
- **Architectural Shift:** Provisioned repository abstraction layer (`src/repositories/types.ts`) with `MemoryAppRepository` adapter, isolating pure domain rules from storage so that Cloud SQL / Firebase can be plugged in without changing UI code.

### Part C: Item Master & Categorization
- **Manual Spec:** SKU, Name, Category, Unit, Reorder Point, Min Stock, Safety Stock, Lead Time, Daily Consumption.
- **Foundations Added:** Added optional backward-compatible fields: `uqc` (Unit Quantity Code: KGS, MTR, PCS, NOS), `hsnCode` (4 or 6 digits), and `gstRate` governed by `src/rules/gstRates.ts` (from 22 Sep 2025: `0%, 0.25%, 1.5%, 3%, 5%, 18%, 40%`; pre-22 Sep 2025 legacy slabs: `0%, 0.25%, 1.5%, 3%, 5%, 12%, 18%, 28%`). Existing items carrying `12%` or `28%` are preserved and flagged with `"Outdated rate - review"` rather than silently rewritten. **Confirm rates with your accountant.**
- **Recommendation:** Formalize UQC, HSN, and effective-dated GST slabs in the manual v3.2 Item Master definition.

### Part D: Stock Forecasting & Reorder Prediction
- **Manual Spec:** $\text{Reorder Level} = (\text{Daily Consumption} \times \text{Lead Time}) + \text{Safety Stock}$. Stock-days: $<5\text{d}$ Critical, $<15\text{d}$ Warning, $\ge 15\text{d}$ Healthy.
- **Implementation:** Implemented as pure function in `src/rules/stock.ts`. Dashboard and Item Master tables use the exact formula.

### Part E: Batch Tracking, Expiry & Recalls
- **Manual Spec:** 4 bands (Expired $\le 0$, Critical $<7$, Near Expiry $<30$, Healthy $>30$).
- **Reconciliation:** Code now uses `classifyExpiry` from `src/rules/expiry.ts` which treats exactly 7 days left as Critical and $>30$ days as Healthy. Quarantined batches are excluded from active saleable stock.

### Part F: Inter-Branch Stock Transfers
- **Manual Spec:** Multi-branch transfer lifecycle: Draft $\rightarrow$ Dispatched (In Transit) $\rightarrow$ Received (Reconciled).
- **Implementation:** Both `App.tsx` and `BranchSyncTransferPage.tsx` enforce that source stock decreases at dispatch, in-transit is accounted for, and destination stock increases on receipt.

### Part G: Purchase & Procurement
- **Manual Spec:** PO creation, supplier performance tracking, Goods Receipt Note (GRN) with batch allocation.
- **Implementation:** Added full Goods Receipt flow in `PurchasePage` supporting partial receipts and batch lot generation with destination warehouse attribution.

### Part H: Sales & Order Fulfillment
- **Manual Spec:** Customer sales, inventory allocation, FIFO dispatch, and GST billing.
- **Implementation:** Sales orders allocate FIFO lots oldest first (`calculateFifoConsumption`). Tax parameters calculate intra-state (CGST+SGST) vs. inter-state (IGST).

### Part I: Production Cost Variance & Financials
- **Manual Spec:** $\text{Cost Variance} = \text{Actual Cost} - \text{Planned Cost}$. Unfavourable when Actual > Planned.
- **Implementation:** `calculateCostVariance` in `src/rules/valuation.ts`. Seeded representative completed work orders into `INITIAL_ORDERS` so the chart displays real variance data. Negative profit correctly formatted with minus sign.

### Part J: Role-Based Access Control & Audit Trails
- **Manual Spec:** Admin, Inventory Manager, Billing Clerk roles with immutable 6-field audit logging (`timestamp`, `user`, `role`, `action`, `description`, `itemReference`).
- **Implementation:** `src/rules/permissions.ts` and `src/rules/audit.ts` construct and enforce strict 6-field audit records on every critical state modification.

### Part G.4 / Part H: Sales Order Fulfillment Lifecycle & E-Way Bill Dispatch
- **Manual Spec (Section G.4):** Multi-stage order fulfillment with explicit intermediate stages: Confirmed $\rightarrow$ Packed $\rightarrow$ Delivered, with E-Way Bill generation strictly triggered on Packed sales invoices.
- **Code Reality & Decision:** Preserves established lightweight 4-state lifecycle (`pending` $\rightarrow$ `shipped` $\rightarrow$ `delivered` $\rightarrow$ `cancelled`) without adding intermediate `confirmed` or `packed` statuses. Marking an order as `shipped` serves as the physical dispatch event.
- **E-Way Bill Generation Integration:** E-Way Bill generation panel is available on the sales order's non-draft, non-void invoice while the order remains `pending`. When marking the order as `shipped`, the system checks E-Way Bill applicability and presents a non-blocking statutory warning if a required E-Way Bill has not yet been generated.

---

## 3. Inventory Bulk Import & Master Data Hardening

### Background & Gap Analysis
Prior to hardening, the CSV bulk import template contained sample barcodes (`8901234567897`, `8909876543217`) with invalid EAN-13 check digits, failing its own validator on fresh download. Furthermore, statutory GST fields (HSN/SAC, GST Rate, UQC) were absent from the template and column mapper, leading to default assumptions, and auto-created warehouses lacked mandatory statutory tax identifiers (GSTIN, address, state code, PIN).

### Reconciled & Hardened Implementation
1. **Downloadable Template Parity:**
   - Sample barcodes replaced with mathematically valid EAN-13 barcodes (`8901234567890` and `8909876543210`), both calculating check digit 0.
   - Verified by test suite: importing the generated template unchanged against standard categories and warehouses yields 0 errors and 0 warnings.
2. **Statutory Tax & Unit Mapping:**
   - Added `HSN/SAC`, `GST Rate (%)`, and `UQC` columns to `generateCsvTemplate()`, `TARGET_FIELDS` (with aliases), and row validation.
   - HSN validation dynamically enforces turnover thresholds based on company tax settings: minimum 4 digits for $\le \text{₹}5\text{ Cr}$, minimum 6 digits for $> \text{₹}5\text{ Cr}$.
   - GST Rate must be numeric and non-negative; non-standard rates trigger informative warnings without blocking valid entries.
   - Units are mapped to statutory GST Unit Quantity Codes (`meters` $\rightarrow$ `MTR`, `pcs` $\rightarrow$ `PCS`, `kg` $\rightarrow$ `KGS`, etc.), warning if an unrecognized unit cannot be mapped.
3. **Barcode Check Digit Repair & Non-EAN Formats:**
   - For 13-digit codes declared as EAN-13, a check digit mismatch produces an Error, computes the mathematically correct check digit via `suggestEan13CheckDigit()`, and renders a "Use suggested" one-click button in the review table.
   - Non-13 digit barcodes (e.g. Code-128, UPC-12, or internal alphanumeric formats) emit a non-blocking Warning rather than an Error.
   - In the review table, the Issues/Notes column wraps without truncation, displaying full error and warning diagnostics.
4. **Incomplete Warehouse Governance:**
   - When "Create missing categories & warehouses automatically" adds a new warehouse, it is marked `isIncomplete: true`.
   - The review table shows an explicit warning: `New Warehouse '<name>' will be created as incomplete (no GSTIN, address, state code or PIN)`.
   - On `WarehousePage`, incomplete warehouses display an amber alert banner and an interactive "Complete Details" modal, clearing `isIncomplete` once GSTIN, address, state code, and PIN are saved.

---

## 4. Downloadable Blank Template & Dynamic Sample File Generator

### Background & Architecture Isolation
To maintain strict architectural purity, sample file generation logic is isolated entirely within the import feature module (`src/features/import/sampleFile.ts`). No random services or sample data logic are introduced into the domain rules layer (`src/rules`), stock calculations, orders, invoices, reports, or audit logs.

### Reconciled & Hardened Implementation
1. **Dual Modal Action Buttons:**
   - **Download blank template:** Produces a header-row-only CSV (`inventory_blank_template.csv`) with zero data rows that is always identical. Verified by tests to parse 0 rows with 0 errors and 0 warnings.
   - **Generate sample file:** Generates a randomized sample file (`inventory_sample_<date-time from Clock>.csv`) picking 3 to 8 distinct products.
2. **Fixed 30-Item Realistic Product Pool:**
   - Maintained within `src/features/import/sampleFile.ts`, containing 30 industry-accurate textile products across 5 domains (6 Fabrics, 6 Trims, 6 Packaging, 6 Thread, 6 Finished Goods).
   - Every product has a fixed SKU, name, unit, statutory 6-digit HSN, valid post-22 Sep 2025 GST rate (`5%` or `18%`), mapped UQC, and a valid 13-digit EAN-13 barcode with a mathematically computed check digit.
3. **Sensible Variations & Mathematical Constraints:**
   - An injectable pick function (`rng: PickRng`, defaulting to `Math.random`) selects 3 to 8 distinct products without repetition in a single file.
   - Prices and stock quantities receive small variations ($\pm 10\%$) while strictly adhering to core inventory invariants:
     - `unitCost < sellingPrice`
     - `minStock < currentStock`
     - `safetyStock < currentStock`
     - All values are positive and non-negative.
   - Products can overlap across different generated files, but no file ever contains a duplicate SKU.
4. **Validation Parity & Zero Errors/Warnings:**
   - Tested across 200 consecutive randomized generated files: all import into an empty store with 0 errors and 0 warnings.
   - Barcodes adhere to EAN-13 check digit rules.
   - HSN codes dynamically format to the active aggregate-turnover threshold (4 digits for $\le \text{₹}5\text{ Cr}$, 6 digits for $> \text{₹}5\text{ Cr}$).
   - Units map directly to official NIC GST UQC codes (`MTR`, `PCS`, `NOS`, `ROL`, `BOX`, `PAC`; `'CON'` is excluded).
   - Warehouses match existing warehouses from the store.
5. **Duplicate SKU Notice Display:**
   - Under the default `skip` duplicate policy, importing an item whose SKU already exists in inventory is treated as a notice rather than an error (`isValid: true`), displaying `Skipped - SKU already exists` in the review table's Issues column and rendering an explicit `Skipped` badge.

---

## 5. Post-Review Hardening Decisions & Reconciliations (Fixes 1–5)

| Fix | Defect Addressed | Decision Made & Recorded |
|---|---|---|
| **Fix 1: Role Enforcement** | Staff Viewer and Billing Clerk could invoke create PO, create item, and create warehouse handlers; several buttons lacked guards. | Audited 35 actions in `docs/permissions-audit.md`. Enforced both UI control disable/tooltip guards and handler-level permission checks via `can(user, permission)`. Unauthorized handler invocations are rejected cleanly and emit a 6-field `"Permission denied"` audit event (`timestamp`, `operatorName`, `operatorRole`, `action`, `details`, `entityId`). Billing Clerk retains sales/billing/GST/Tally access; Production Supervisor role is scoped to planning/consumption (`manageProduction`, `recordConsumption`). |
| **Fix 2: One Permission System** | App and components mixed `.role === ...` checks, direct `user.permissions[...]` lookups, and `hasPermission(...)` helpers with 9 UI matrix toggles. | Unified authorization behind `can(user, permission)` in `src/rules/permissions.ts` over 5 canonical role IDs (`admin`, `inventory_manager`, `billing_clerk`, `production_supervisor`, `viewer`) and mapped all 9 configurable staff permission switches (`getUserPermissionSwitch` / `setUserPermissionSwitch`). Eliminated all direct `.permissions[` property accesses outside `src/rules/permissions.ts` and `src/types.ts`, verified by `tests/permissionsMatrix.test.ts`. |
| **Fix 3: No Fixed Dates** | Hardcoded dates (`2026-05`, `2026-10`, `2026-05-26`, `2026-05-01`, `APP_REFERENCE_DATE`) appeared across GST filing, charts, dead stock, and batch import. | Replaced literal date strings and direct `new Date` / `Date.now` / `Date.UTC` calls in `src/` (outside allowlisted files) with calls to `Clock` (`src/rules/clock.ts`). Enforced by two layers: (1) ESLint `no-restricted-syntax` banning `new Date()`/`new Date(...)`, `Date.now()`, and `Date.UTC(...)` in `src/**/*.{ts,tsx}` excluding `src/rules/clock.ts` and `__tests__/`; (2) `scripts/check-no-literal-dates.mjs` scanning `src/` for `YYYY-MM`/`YYYY-MM-DD`, `DD/MM/YYYY` or `DD-MM-YYYY`, month-year strings, quarter/FY labels with years, bare year strings in string methods/comparisons, numeric years `2000–2099` in date logic, and `new Date`/`Date.now`/`Date.UTC` calls, with an exact-file allowlist (`src/rules/clock.ts` for clock construction, `src/rules/gstRates.ts` for the statutory 22 Sep 2025 GST effective date, plus `*.test.ts`/`*.test.tsx` test files; no folder-wide exemptions). Proven for the 14 representative samples in `tests/dateAudit.test.ts`, and `tests/relativeSeedData.test.ts` proves `createSeedData()` yields identical relative day counts (days to expiry, days overdue, days since last movement) and derived statuses under injected clocks `2026-11-07` and `2028-03-01`. |
| **Fix 4: The Hidden Tests** | Five test scripts in `src/utils/` ran only via `runAllTests.ts` (`npx tsx`), invisible to `npm test`, and two assertions failed against updated app rules. | Migrated all 5 scripts to Vitest suites under `tests/` (`acceptance.test.ts`, `batchAcceptance.test.ts`, `batchImportValidation.test.ts`, `bulkImportValidation.test.ts`, `notification.test.ts`) and removed `src/utils/runAllTests.ts`. Resolved two test-vs-app disagreements without weakening assertions:<br>1. **Acceptance Test 2 (Duplicate SKU under `skip`):** Decided the app's hardened notice behavior (`isValid: true`, 0 errors, `"Skipped - SKU already exists"` warning) is right rather than treating skipped rows as blocking; aligned Acceptance Test 2 to assert the notice, `isValid: true`, and `rowNumber: 2`.<br>2. **Bulk Import Test 9 (`generateSampleErrorsCsv`):** Decided `generateSampleErrorsCsv()` must include the 3 statutory columns added to `generateCsvTemplate()` (`HSN/SAC`, `GST Rate (%)`, `UQC`) rather than keeping the older 15-column list; updated `generateSampleErrorsCsv()` so `sampleHeaders.length === templateHeaders.length + 1` holds dynamically. |
| **Fix 5: Real Linter & CI** | `npm run lint` only ran `tsc -b` + date guard without AST/React hooks linting, and `.github/workflows/ci.yml` ran `test` before `typecheck`/`lint`. | Added ESLint 10 flat config (`eslint.config.js`) with `@typescript-eslint` recommended rules, `no-restricted-syntax` date bans on `src/**/*.{ts,tsx}` (except `src/rules/clock.ts` and `__tests__/**`), and `eslint-plugin-react-hooks` (`rules-of-hooks: error`, `exhaustive-deps: error`). Kept `@typescript-eslint/no-unused-vars` and `@typescript-eslint/no-explicit-any` as `'warn'`, eliminated all 303 warnings, and ratcheted `npm run lint` to `eslint src tests --max-warnings 0 && node scripts/check-no-literal-dates.mjs` (0 `eslint-disable` comments). Updated `.github/workflows/ci.yml` to run `npm ci` $\rightarrow$ `typecheck` $\rightarrow$ `lint` $\rightarrow$ `test` $\rightarrow$ `build` $\rightarrow$ `check:bundle`. |

---

## 6. Hardening & Cleanup Decisions (Jobs 1–6)

1. **Effective-Dated GST Slabs (`src/rules/gstRates.ts`, 22 Sep 2025):**
   - Statutory slabs effective on and after 22 Sep 2025 are `0, 0.25, 1.5, 3, 5, 18, 40%`; prior to 22 Sep 2025 they are `0, 0.25, 1.5, 3, 5, 12, 18, 28%`.
   - Existing items with `12%` or `28%` are **not** automatically remapped because the correct new rate depends on the specific goods/HSN classification; they display an `"Outdated rate - review"` badge and filter in Item Master.
   - Invoice lines store `gstRate` at creation time and validate against the schedule for `invoice.date`; historical invoices are never recalculated.
   - GSTR-1 slab breakdowns, HSN summaries, and Tally ledger names derive dynamically from rates present on documents plus `gstRates.ts`.
   - **Tax Disclaimer (K.3-style limitation):** Tax slabs and HSN mappings shown here are for operational reference only — **confirm rates with your accountant** before statutory filing.
2. **Honest GST & Tally Screen Wording:**
   - Replaced `"GSTR-1 COMPLIANT"` with `"GSTR-1 STRUCTURE"` (EN and Tamil) alongside `"Self-calculation tool - not certified for official filing"`.
   - Updated Tally export labels to remove live-gateway/compliance overclaims (e.g., `"TALLY XML EXPORT"`, `"LOCAL XML DOWNLOAD"`). Verified by `tests/wordingAudit.test.ts`.
3. **Secret Hygiene:**
   - Removed `GEMINI_API_KEY` from `vite.config.ts` and added `scripts/check-bundle-secrets.mjs` (`npm run check:bundle`) failing if `dist/` contains `GEMINI`, `AIza`, or `api_key`-style tokens. Verified by `tests/bundleSecrets.test.ts` and enforced in CI after `npm run build`.
4. **Lint Debt Elimination:**
   - Reduced ESLint warnings from 303 to **0** (`--max-warnings 0`), keeping `@typescript-eslint/no-explicit-any` as `'warn'` with **0** `eslint-disable` comments.
5. **Monolith Split & Lazy Loading:**
   - Split `src/App.tsx` (5,758 → 618 lines) into 16 `React.lazy` page modules (`src/pages/`), `src/hooks/useInventoryStore.ts`, and `src/components/shared/`, plus vendor chunking in `vite.config.ts`, reducing the main entry chunk from 2,740.10 kB to 259.96 kB (gzip 67.03 kB) with unchanged behavior.
6. **Known Limitations (Aligned with Code Reality):**
   - **In-memory data:** Operational data resets on page refresh; the browser stores only three `localStorage` keys (`inventory_production_history`, `inventory_reorder_history`, `inventory_billing_tables`).
   - **No sign-in:** Role switching is a client-side demonstration without authentication or backend enforcement.
   - **Mock E-Way Bill:** `MockEwayBillProvider` only; `/api/ewb/*` server endpoints described in `docs/ewaybill.md` are marked design-only (not implemented).
   - **Uncertified GST, E-Invoice & Tally screens:** Self-calculation, local SHA-256 IRN simulation, and XML/JSON draft export helpers only — not certified for official statutory filing or submitted to NIC/GSTN/Tally servers. **Confirm rates with your accountant.**

---

## 7. Independent Review Defect Corrections (Jobs 1–4)

1. **Lockfile Sync & CI Gate (`scripts/check-lockfile.mjs`, `tests/lockfileCheck.test.ts`):**
   - Regenerated `package-lock.json` to match `package.json`, verified clean `npm ci`, and added `npm run check:lock` as the first CI gate.
2. **Unified RBAC Action Gate (`src/rules/permissions.ts`, `docs/permissions-audit.md`, `tests/actionGate.test.ts`):**
   - Unified all 45 mutating store handlers, pages, and self-contained panels behind `useActionGate` / `guardAction`, adding granular permissions (`resetData`, `syncTally`, `fileGst`, `configureSettings`) and enforcing UI-to-handler parity with 6-field `"Permission denied"` audit events.
3. **Deterministic Simulated E-Invoice / IRN Engine (`src/rules/einvoice.ts`, `ViewInvoiceDialog.tsx`, `tests/einvoice.test.ts`):**
   - Replaced random IRN generation and hardcoded 4×4 `"IRP SIGNED"` visuals with a pure FIPS 180-4 SHA-256 simulated IRN derived from Seller GSTIN + Financial Year + Document Type + Invoice Number, statutory pre-flight readiness checks (B2B vs B2C, GSTIN format, supplier profile, 16-char invoice limit, turnover-band HSN digits, effective-date GST slabs), and NIC Schema v1.1 draft JSON export clearly labeled `SIMULATED — NOT NIC SIGNED`.
4. **Compliance Wording & Live Check Honesty (`tests/wordingAudit.test.ts`):**
   - Replaced static hardcoded GSTR-1 audit checkmarks and `"SHA256_VERIFIED"` draft tag in `EasyTaxFilingPanel.tsx` with live format checks (`validateGstin`, `validateHsnCode`), removed misleading live-gateway / regional-API / government-header copy across `TallySyncPanel.tsx`, `BranchSyncTransferPage.tsx`, and `EwayBillPanel.tsx`, and aligned `calculateEwbValidity` comments with code behavior.

---

## 8. Live-Date, Printing, NIC v1.1 & GSTIN Checksum Hardening (Jobs 1–4)

1. **Live Date Everywhere — Derive, Do Not Store (`src/rules/derived.ts`, `src/hooks/useNow.ts`, `docs/time-dependent-audit.md`, `tests/derived.test.ts`):**
   - Replaced all direct `invoice.status` reads outside `src/rules/derived.ts` and tests with `invoiceView(invoice, payments, now)` using `computeInvoiceStatus` (`overdue` takes precedence over `partial`, showing `OVERDUE (Nd)` plus a secondary `Partial: ₹X paid` chip when partially paid; `draft` and `void` remain as stored).
   - Added customer aging buckets (`Current`, `1-30d`, `31-60d`, `61-90d`, `90+d`) in `CustomerHistoryDialog`, delivery follow-up chips & notifications (`deliveryFollowUp`, default 7 days) plus an opt-in `"Auto-mark delivered after N days"` rule (OFF by default, writes `"System"` audit log when ON), live transit/EWB countdowns, dead-stock aging, and PO lateness (`expectedDate` optional field).
   - Added configurable business timezone in `src/rules/clock.ts` (default `Asia/Kolkata`) and `useNow(60_000)` refreshing every 60s and on window focus / tab visibility.
2. **Dedicated Document Printing (`src/utils/printElement.ts`, `docs/print-checklist.md`, `tests/printElement.test.ts`):**
   - Eliminated all raw `window.print()` calls across `src/`. Invoices, Delivery Challans, E-Way Bills, and Customer Ledgers now print inside a hidden `<iframe>` with `@page { size: A4; margin: 12mm; }`, repeated `thead`, stripped `[data-no-print]` interactive controls, preserved simulation/sandbox notices, and an **Open printable page** standalone HTML fallback.
3. **NIC v1.1 JSON, Official UQC, City (`Loc`), & GSTIN Mod-36 Checksum (`src/rules/tax.ts`, `src/rules/einvoice.ts`, `tests/gstinAndNic.test.ts`):**
   - **Prior discrepancy corrected:** `validateGstin` previously verified only the 15-character regex pattern and did **not** verify the 15th check character; demo GSTINs such as `27AAAAA0000A1Z5` and `27BBBBB2222B2Z2` had invalid check digits. `validateGstin` now enforces the official Indian GSTIN weighted base-36 (mod-36) checksum via `computeGstinCheckChar()`, rejecting invalid check digits with an explicit reason (`expected '2'`, `expected 'G'`, etc.). All seed data in `src/constants.ts` and valid-case test fixtures (`scenarios.test.ts`, `einvoice.test.ts`, `ewayBill.test.ts`, `ewayBillRules.test.ts`, `sampleFile.test.ts`, `gstRates.test.ts`) were updated to valid mod-36 demo GSTINs (never weakening any test).
   - **Pure NIC v1.1 Draft JSON vs Simulation Sidecar Split:** `buildNicEinvoiceJsonPayload()` now emits **only** official NIC Schema v1.1 top-level keys (`Version`, `TranDtls`, `DocDtls`, `SellerDtls`, `BuyerDtls`, `ItemList`, `ValDtls`). `_simulationNotice` and `SimulatedReference` (with `AckDt` in business timezone `YYYY-MM-DD HH:mm:ss`) are exported in the companion `*_simulation.json` sidecar via `buildNicSimulationSidecarPayload()`.
   - **City (`Loc`) Enforcement:** Added `city` to `Warehouse`, `Customer`, and `Supplier` profiles and creation/edit forms; `evaluateEinvoiceReadiness` blocks simulation if seller or buyer city is missing, and `SellerDtls.Loc` / `BuyerDtls.Loc` output the city rather than the state name.
   - **Official GST UQC Map (`CON` Removed):** Removed non-standard `'CON'` everywhere (`tax.ts`, `constants.ts`, `sampleFile.ts`, `bulkImport.ts`, `einvoice.ts`, `EasyTaxFilingPanel.tsx`). `cones`/`cone`/`CON` map to official `'NOS'` with an accountant-confirmation warning; unmapped units default to `'OTH'` with warning.



