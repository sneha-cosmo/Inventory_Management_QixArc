# InvPredict Release 1.0 (R1) Verification & Hardening Checklist

This document records the automated checks, rule verifications, and known limitations of the current client-side InvPredict application. **This build is a client-side prototype/demonstration — it is not production-ready until backend persistence, real authentication, and certified statutory integrations are added.**

---

## 1. Automated Verification Summary

| Check / Test Suite | What It Verifies | Count / Scope | Result |
|---|---|---|---|
| **Manual Worked Examples** (`src/rules/__tests__/manualExamples.test.ts`) | Core business math from user manual v3.1 | 5 tests | **PASS** |
| **Comprehensive 12-Area Scenarios** (`src/rules/__tests__/scenarios.test.ts`) | 12 operational domains and domain constraints | 12 tests | **PASS** |
| **i18n Key Parity** (`src/rules/__tests__/i18nParity.test.ts`) | Key and value parity between English & Tamil | 2 tests | **PASS** |
| **Injectable Clock Determinism** (`src/rules/__tests__/clockInjection.test.ts`) | Batch expiry & invoice status shifts under injected clock | 4 tests | **PASS** |
| **E-Way Bill Rules & Mock Provider** (`ewayBillRules.test.ts`, `tests/ewayBill.test.ts`) | Applicability, validity, vehicle plate, challans & mock provider | 48 tests | **PASS** |
| **Bulk Import & Sample Generator** (`bulkImport.test.ts`, `sampleFile.test.ts`, `bulkImportValidation.test.ts`, `acceptance.test.ts`) | EAN-13, HSN/GST/UQC, incomplete warehouse & skip notices | 37 tests | **PASS** |
| **Batch Import & Notifications** (`batchImportValidation.test.ts`, `batchAcceptance.test.ts`, `notification.test.ts`) | Flexible dates, expiry bands, deduplication & role filters | 28 tests | **PASS** |
| **RBAC & Permission Matrix** (`roleEnforcement.test.ts`, `permissionsMatrix.test.ts`) | 5 canonical roles, `can()`, handler refusal & 6-field audit logs | 25 tests | **PASS** |
| **Date Audit & Relative Seed Proof** (`dateAudit.test.ts`, `relativeSeedData.test.ts`) | 14 sample date/API flags, exact-file allowlist, and identical relative seed metrics under `2026-11-07` vs `2028-03-01` | 16 tests | **PASS** |
| **GST Effective-Date Slabs** (`tests/gstRates.test.ts`) | Pre/post-22 Sep 2025 slabs, item dropdowns, outdated-rate badge, bulk-import warning, historical vs new invoices, GSTR-1 breakdown (`5%`, `18%`, `40%`) | 7 tests | **PASS** |
| **GST & Tally Wording Audit** (`tests/wordingAudit.test.ts`) | `GSTR-1 STRUCTURE` label, uncertified filing disclaimer (EN/TA), and absence of compliance overclaims | 2 tests | **PASS** |
| **Bundle Secret Checker** (`tests/bundleSecrets.test.ts`) | Verifies secret scanner flags `GEMINI`, `AIza`, and `api_key` patterns and passes clean output | 2 tests | **PASS** |
| **Total Vitest Suite** (`npm test`) | All 20 test files executed by Vitest | **188 tests** | **PASS** |
| **Typecheck** (`npm run typecheck`) | `tsc -b` strict TypeScript compilation | 0 errors | **PASS** |
| **Lint & Date Check** (`npm run lint`) | ESLint (`@typescript-eslint`, `react-hooks`, `no-restricted-syntax`, `no-explicit-any: warn`, `--max-warnings 0`, 0 `eslint-disable`) + `check-no-literal-dates.mjs` (allowlist: `src/rules/clock.ts`, `src/rules/gstRates.ts`, tests) | 0 errors, 0 warnings | **PASS** |
| **Client Build** (`npm run build`) | `tsc -b && vite build` with 16 lazy-loaded pages (`src/App.tsx`: 618 lines; main entry chunk `index-*.js`: 259.96 kB / 67.03 kB gzip) | Exit 0 | **PASS** |
| **Bundle Secret Audit** (`npm run check:bundle`) | Scans all files in `dist/` for `GEMINI`, `AIza`, and `api_key` strings | 0 matches | **PASS** |

---

## 2. Verified Functional Safeguards

- [x] **No Overselling / Non-Negative Stock:** Prohibits sales, transfers, or manual adjustments from reducing stock below zero.
- [x] **Mandatory Reason for Stock Corrections:** Form rejects any manual adjustment without a non-empty reason string.
- [x] **Standard Reorder Formula:** $(\text{Daily Consumption} \times \text{Lead Time}) + \text{Safety Stock}$ verified.
- [x] **Stock-Days Health Bands:** $<5\text{d}$ Critical, $<15\text{d}$ Warning, $\ge 15\text{d}$ Healthy.
- [x] **Stock Aging Buckets:** `0-30`, `31-90`, `91-180`, `180+` (Dead stock) integrated.
- [x] **Injectable Clock & Audited Date Patterns:** Central `Clock` (`src/rules/clock.ts`) enforced by ESLint `no-restricted-syntax` and `scripts/check-no-literal-dates.mjs` (exact allowlist: `src/rules/clock.ts`, `src/rules/gstRates.ts`, and test files).
- [x] **Statutory GST Slabs (22 Sep 2025):** `src/rules/gstRates.ts` enforces current slabs (`0, 0.25, 1.5, 3, 5, 18, 40%`), preserves existing `12%`/`28%` items with `"Outdated rate - review"`, and keeps historical invoices immutable. **Confirm rates with your accountant.**
- [x] **Goods Receipt on Purchase Orders:** Partial and full receipts credit receiving warehouse stock, create batch lots, and update PO status.
- [x] **Stock Transfer Conservation:** Source stock decremented at dispatch, in-transit tracked, destination stock credited on receipt; total inventory conserved.
- [x] **GST Calculation:** Inter-state (IGST) vs Intra-state (CGST + SGST) calculated from supplier and customer state codes.
- [x] **Invoice Lifecycle:** Automated status computation (`paid`, `unpaid`, `partial`, `overdue`) driven by payment sums and due dates.
- [x] **FIFO Valuation:** Oldest batches consumed first; closing stock value dynamically calculated.
- [x] **Cost Variance & Financials:** Actual minus Planned; negative profit displayed with explicit minus sign (`-₹X`).
- [x] **6-Field Audit Log:** Guaranteed fields: `timestamp`, `user`, `role`, `action`, `description`, `itemReference`.
- [x] **Client-Side Role Guards:** Unified `can(user, permission)` evaluator over 5 canonical roles with UI tooltips and handler-level denials.
- [x] **Honest Labeling:** Barcode Scanner, Multi-Branch Sync, Emergency Recall, Mock E-Way Bill, `GSTR-1 STRUCTURE`, and Tally XML Export disclaimers rendered in UI.

---

## 3. Known Limitations

1. **In-Memory Data Only:** All operational entities (`inventory`, `batches`, `orders`, `invoices`, `payments`, `transfers`, `adjustments`, `ewayBills`, `staff`, `auditLogs`) live in React memory and reset on page refresh. The browser persists only three `localStorage` keys:
   - `inventory_production_history`
   - `inventory_reorder_history`
   - `inventory_billing_tables`
2. **No Sign-In / Client-Side RBAC Demo:** There is no user authentication or server-side authorization; permissions are demonstrated client-side through the top-bar profile switcher.
3. **Mock E-Way Bill Provider:** All E-Way Bill operations use `MockEwayBillProvider` in memory; `/api/ewb/*` server routes in `docs/ewaybill.md` are design-only and not implemented.
4. **Uncertified GST & Tally Screens:** GSTR-1 tables, JSON/CSV exports, and Tally XML downloads are self-calculation tools not certified for official statutory filing. **Confirm rates with your accountant.**

---

## 4. Architectural Decisions & Next Steps Before Live Deployment

1. **Backend Storage & Sign-In:** Replace in-memory state (`src/hooks/useInventoryStore.ts`) with a persistent database (e.g., PostgreSQL/Cloud SQL or Firestore) behind authenticated server APIs before real multi-user use.
2. **Expiry Health Boundaries:** Exactly 7 days left is classified as **Critical** ($1 \le d \le 7$d) so warehouse staff can quarantine high-risk perishables on or before day 7.
3. **Production Planning Model:** Keeps the single-item planned vs. actual cost rate model with strict unit variance tracking; multi-level BOM explosion is deferred until transactional backend storage exists.
4. **Legacy GST Rate Review:** Any existing inventory item carrying pre-22 Sep 2025 rates (`12%` or `28%`) requires manual review with an accountant to assign the correct current slab per HSN/goods classification.
