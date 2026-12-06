# Inventory Management — Phase 1 Project Audit

**Date:** 5 December 2026 (Asia/Kolkata)  
**Scope:** Uploaded `Inventory_Management_QixArc-inventory-development.zip`; audit only.  
**Implementation status:** Not started. Approval is required before implementation. Any future work must target `inventory-development`; `main` must remain unchanged.

## Assessment

The project is a substantial browser-based inventory application, with reusable business rules, 17 page modules, import/export tools, document generation, permission gates, and a passing existing test suite. It is a useful foundation to preserve. It is not yet reliable as a production inventory/accounting system: several normal transaction paths make item, warehouse, and batch balances disagree, and persistence has reproducible failure cases.

There is **no implemented application backend, authenticated identity service, or shared server database** in the uploaded project. There **is** IndexedDB persistence, contrary to the README's claim that most data resets on refresh. The distinction matters: local browser persistence is implemented, while shared business storage and trusted authorization are missing.

## Audit method, verification, and limits

- Inventoried all **168 files across 190 ZIP entries**, including configuration, both lockfiles, documentation, tests, application pages, components, rules, services, and persistence code.
- Extracted a separate audit copy. Compared every original project file against the ZIP after testing: **168/168 unchanged**. The uploaded ZIP remained unchanged.
- ZIP SHA-256: `597cc6975ea2d5106a553882ce9574e75a2156c2f3eb3624039a74fae5209bed`.
- The ZIP contains no `.git` history. Its name identifies the intended branch snapshot, but an actual branch/commit cannot be verified from this archive. No Git checkout, commit, push, or branch modification was performed.
- Reviewed architecture, module entry points, data models, mutation handlers, persistence, imports, reports, permissions, and UI wiring. The file inventory at the end records every included path; it does not imply every UI permutation was executed.
- Ran existing checks and additional temporary React hook tests against the **actual, unchanged** `useInventoryStore` implementation. Additional test fixtures and generated build outputs were confined to the audit environment; no tests or implementation changes were added to the project sources.
- Additional store probes used React Test Renderer and isolated in-memory storage, including delayed/failing storage adapters. They establish handler behavior, not full browser end-to-end behavior.
- Browser interaction, native IndexedDB reload under a real browser, camera/USB hardware, physical printing, visual layouts on actual phones, live provider calls, deployment behavior, and statutory filing compliance were **not verified**. UI findings below are source-confirmed unless marked otherwise. Existing storage tests use an IndexedDB mock.
- No live business system or real business data was changed. No real messages, payments, filings, or transfers were sent.

### Check results

| Check | Result | Interpretation |
|---|---|---|
| ZIP integrity | Passed | No corrupted archive entry detected. |
| `npm run check:lock` | Passed | This custom check compares direct dependencies/root metadata; it misses the failure below. |
| `npm ci --ignore-scripts --no-audit --no-fund` | **Failed** | Missing transitive/platform package entries, including optional Tailwind Oxide, esbuild, Lightning CSS, Rollup, and fsevents packages. Reproduced with Node 24.22.3 / npm 11.19.1. |
| Fallback dependency installation | Succeeded | `npm install --ignore-scripts --no-package-lock --no-audit --no-fund`; did not change package manifests or lockfiles. Resolved versions differ from the supplied lockfile. |
| `npm test` | **335 tests passed / 38 test files** | Existing suite passes under the fallback installation; this is not proof that integrated workflows are correct. |
| `npm run lint` | Passed | ESLint, literal-date guard, and alert guard passed. |
| `npm run build` | Passed | Includes `tsc -b`, followed by a successful Vite production build. |
| `npm run check:bundle` | Passed | Scanned 60 output files for the script's specific secret-string patterns. This is a narrow hygiene check, not a security certification. |
| Development server | Started on loopback | Default all-interface launch hit an environment network-interface error; overriding the host to `127.0.0.1` worked. The environment error is not classified as a project defect. |
| Original file preservation | Passed | Every included original file matches the uploaded bytes. |

The passing build/test results used Vite 6.4.6 and Vitest 5.1.2 from the fallback install. **An exact clean install and build using the uploaded lockfile remains blocked.**

## Architecture overview

| Layer / folder | Current responsibility | Architectural observation |
|---|---|---|
| `src/main.tsx`, `src/App.tsx` | React entry, StrictMode, IndexedDB boot hydration, sidebar, language/user switchers, lazy pages, global dialogs and error boundary | Navigation is mostly `activeTab` state; only the self-test path has special URL handling. |
| `src/pages/` | 17 feature pages | Several are thin wrappers around large feature components. |
| `src/components/` | Financial reports, imports, transfers, tax, Tally, staff, notifications, split/merge billing | UI and business calculations are mixed in large components. |
| `src/components/shared/` | Scanner, item/stock dialogs, invoice/ledger documents, labels, toast host, retry/error UI | Good reuse; real browser/device behavior still needs acceptance tests. |
| `components/ui/`, `lib/utils.ts` | Base UI primitives, Tailwind styling helpers | Shared design foundation is present. |
| `src/hooks/useInventoryStore.ts` | Central React state, permissions, transactions, notifications, autosave and backups | More than 2,100 lines; mutations span multiple independent state setters. There is no central transactional stock ledger. |
| `src/rules/` | Stock/reorder, FIFO helper, tax/invoice/e-invoice, time, expiry/aging, RBAC, audit, barcode and scan parsing | Pure rules are a useful foundation and have extensive unit coverage. Some production handlers duplicate or bypass them. |
| `src/persistence/` | Snapshot serialization/validation, additive merge, IDs, IndexedDB and memory adapters | Browser persistence is real; save scheduling, failure propagation and schema validation need hardening. |
| `src/repositories/` | Async repository interfaces and memory implementation | Present as a future integration boundary, but the running application does not use `MemoryAppRepository`. |
| `src/services/` | Camera barcode decoding; mock E-Way Bill provider and GSP HTTP skeleton | Scanner code is local. E-Way Bill live endpoints are only clients/designs. |
| `src/utils/`, `src/features/import/` | CSV/XLSX validation, sample files, PDFs, printing, barcode assets, notifications and toasts | Import and document infrastructure is substantially implemented. |
| `tests/`, `src/rules/__tests__/` | 38 Vitest files | Primarily rules, mock-based checks, and source audits; no browser E2E setup is included. |
| `.github/workflows/ci.yml`, `vercel.json` | CI checks; static SPA rewrite | No API routes, server runtime, database migration, or background worker deployment is included. |

**Technology:** React 18, TypeScript, Vite, Tailwind v4, Base UI, Lucide, Motion, Recharts, PapaParse/XLSX, jsPDF/AutoTable, JSZip, JsBarcode/QRCode and ZXing.

**Current data flow:** App hydrates a browser snapshot → the store exposes state and handlers → pages/components call handlers → React state changes → a 500 ms debounced full snapshot is written to IndexedDB. Three auxiliary histories/tables use localStorage, and scanner sound uses a separate preference key. A few components bypass central transaction handlers and receive raw setters.

**Backend:** Not implemented. The `/api/ewb/*` fetch calls in `GspProviderSkeleton` have no corresponding server endpoints. There is no ORM/schema/migration directory, backend authentication, server-enforced permissions, transaction service, shared database, or multi-device synchronization engine.

## Existing modules and completion status

“Implemented” here means there is working code and supporting verification for that capability. It does not mean every containing module is complete or production-ready.

| Module | Implemented capabilities | Incomplete / missing / limitation |
|---|---|---|
| Dashboard / reorder | Stock overview, reorder formula, notifications, draft PO shortcut, production variance | Financial KPIs use simplified totals; source stock inconsistencies affect downstream views. |
| Item master | Add/delete, stock update, filtering, CSV/XLSX bulk import, category/warehouse creation through imports | No complete item-edit/pricing workflow; duplicate/manual validation is weaker than imports; deletion leaves linked records. |
| Warehouses | Create facilities; edit incomplete warehouse details | Stock initialization differs between entry points; quick stats use global item counts and static capacity. |
| Branch transfers | Request, dispatch, receive/cancel statuses, tracking, challan/EWB UI | Transfer balance defects; no actual branch synchronization. |
| Adjustments | Manual corrections, returns/damage/theft classifications, audit entries | Warehouse/batch reconciliation and validation incomplete. |
| Batches / expiry | Lot entry/import, expiry bands, recall marker, FIFO timeline | Manual add/recall does not reconcile all balances; batch costs are not stored; sale allocation does not exclude expired lots. |
| Dead/damaged stock | Aging views, damage log, repair/scrap/return/discount dispositions | Values and salvage use assumptions; disposition updates are not a complete sales/returns/accounting workflow. |
| Purchasing / suppliers | Supplier creation, single-item PO creation, reorder drafts, partial/full receipt, batch creation | Receipt handler handles only the first PO line; validation and approval/cancellation/edit workflows need work. |
| Sales | Customer-linked orders, scan-to-sell/cart, stock availability check, FIFO batch decrement, dispatch/delivery flags | Warehouse stock not decremented; invoice IDs violate internal validation; no complete reservation, return/refund or credit-note flow. |
| Billing / customers / payments | Invoice list, derived due/overdue/partial status, customer ledger, payment entry, reminders | Invalid amounts accepted; table checkout bypasses stock/payment rules; full credit/refund/void lifecycle missing. |
| Documents / barcode utilities | Invoice/challan/EWB/ledger print pipeline and PDFs; barcode/QR rendering, labels and ZIP assets | Device/printer/font/browser acceptance remains unverified. |
| Split / merge billing | Local table orders, merges, item splits, equal splits, invoice creation | Separate POS path bypasses central sale processing; equal split uses fixed 18% IGST; checkout marks paid without payment entry. |
| Production planning | Planned material quantities and rates | Free-text IDs/items, duplicate IDs, nonexistent-item plans; no BOM, WIP or finished-goods receipt model. |
| Actual consumption | Capture actual quantities/rates, mark complete, compare variance | Overconsumption accepted; warehouse/batch balances unchanged; completion is not a full manufacturing transaction. |
| Analytics | P&L/margins/customer/category views; FIFO simulator; forecast methods | Synthetic costs/history and expense estimates mixed into reports; filters and loss calculations need correction. |
| Production/reorder history | Separate local histories, feedback and adaptive multipliers | Manually seeded/local records are not a unified transaction history with production orders. |
| Notifications | Stock/expiry/overdue/transit alerts, per-user read/dismiss/snooze, settings, draft PO | Several target screens do not receive the intended entity filter; no server-delivered email/SMS/push/WhatsApp service. |
| Staff / roles | Five role categories, per-user switches, action gates, simulated switching | No authentication or trustworthy identity; report read-access gates are not wired. |
| Audit logs | Local action/actor events, listing/filtering/export | Client-controlled and mutable; no durable server audit trail. |
| Backup / persistence | IndexedDB autosave, JSON export, validation, additive merge preview/conflicts, previous snapshot undo, reset | Save races/failure handling and validation defects. Import is merge, not a general exact restore. |
| GST / simulated e-invoice | GSTIN/HSN/UQC rules, stored invoice tax lines, draft JSON/CSV, simulated IRN | Period filtering and seller/place assumptions wrong; no live filing/IRP integration or compliance certification. |
| E-Way Bill | Mock generation, update/cancel methods, readiness checks and documents | Provider memory not rehydrated; configured live/sandbox API paths are not implemented server-side. |
| Tally | Mapping UI, voucher preview, XML download | Simulated synchronization; mapping/configuration is local component state; XML escaping and accounting mapping need validation. |
| Localization / diagnostics | English/Tamil keys, parity tests, clock abstraction, self-test screen, toast/error recovery | Many screens remain English; selected language resets on reload; self-tests are not full application acceptance. |

## Confirmed defects and evidence

**Evidence labels:** R = reproduced by executing original code/store handlers; C = confirmed by tracing the implementation. P0 = fix before using the app for authoritative stock/business records; P1 = core completion; P2 = usability/maintainability.

### A01 — Item, warehouse and batch stock diverge (P0, R)

Using the initial item `1`, all three totals started at 500.

| Operation | Item total afterward | Warehouse sum afterward | Active batch sum afterward |
|---|---:|---:|---:|
| Add a manual batch of 10 | 510 | 500 | 510 |
| Sell 10 in a fresh fixture | 490 | 500 | 490 |
| Set item stock to zero in a fresh fixture | 0 | 200 | 500 |
| Consume 600 when only 500 exist | 0 | 500 | 500 |

Evidence: `src/hooks/useInventoryStore.ts:928` (consumption), `:959` (stock edit), `:1268` (adjustment), `:1302` (batch add), `:1309` (recall), `:1469` (sale). Sale never updates `stockLevels`; manual batch add never updates it either. Stock edit applies the delta only to hardcoded `wh-1` and clamps its quantity. Several handlers omit batch reconciliation. Bulk import's update path replaces `currentStock` without a corresponding warehouse update (`src/components/BulkImportModal.tsx:463`).

**Required outcome:** All receipts, sales, consumption, transfers, recalls, adjustments, imports and reversals must use one stock movement operation with explicit item/warehouse/batch allocation and validated balances. Define on-hand, available, quarantined and in-transit quantities separately.

### A02 — Transfer receipt can lose destination stock (P0, R)

Created a warehouse through `handleAddWarehouse`, dispatched 10 units to it, then marked the transfer received. Warehouse sum fell from 500 to 490; the new destination had no stock row; transfer status was `received`.

Evidence: `useInventoryStore.ts:1256` creates a warehouse without stock rows; `:1755` credits only existing rows via `.map()`. The separate branch-create handler initializes rows, so behavior depends on how the warehouse was created. Dispatch also clamps source stock rather than rejecting an insufficient balance (`:1745`).

**Required outcome:** Upsert destination balances; check available source quantity again at dispatch; reserve pending transfers or define their competition with other operations; keep batch location/allocation consistent; enforce idempotent transitions.

### A03 — Invalid numeric transactions and overconsumption accepted (P0, R/C)

A PO for quantity `-5` at rate `100` was stored with total `-500`. A payment of `-50` was accepted and reduced the invoice's stored paid amount. Production requesting 600 units from 500 stock was marked completed, with stock silently clamped to zero.

Evidence: `src/pages/Purchase.tsx:106` and `:414`; `src/pages/Billing.tsx:75` and `:119`; `useInventoryStore.ts:1320`, `:1582`, `:928`. These forms/handlers lack the required positive/range checks. `UpdateStockDialog.tsx` also accepts negative values with no handler-level rejection. The UI does guard some sales quantities; that protection is not consistently applied to other workflows.

**Required outcome:** Validate finite numbers, precision, positive receipt/sale/payment quantities, available stock, valid references, and permissible overpayment/credit policy at the transaction boundary. Return success/failure so forms remain open on rejection.

### A04 — Autosave can skip edits during a slow write (P0, R)

With a storage adapter delaying writes by 900 ms, customer A was saved. Customer B added while A's write was in flight remained in React state but was absent from persisted data after waiting for writes to finish.

Evidence: `useInventoryStore.ts:394` returns immediately when `isSavingRef.current` is true; there is no drain/retry of changes queued during that write. Completion updates persistence metadata, not the business-data dependency that would schedule another save.

**Required outcome:** Serialize writes, retain a dirty revision until durable completion, and drain the newest pending state after each save. Test slow, failed, interrupted and overlapping writes.

### A05 — Backup merge reports success after persistence failure (P0, R)

A storage adapter allowed the undo snapshot but rejected the current snapshot. Merge returned `{ok: true}`, and the customer appeared in memory, but no current snapshot was persisted.

Evidence: `useInventoryStore.ts:394` catches save errors without returning a failure; `:1931` awaits it and `:1933` returns success regardless. Undo has the same success-propagation pattern; reset similarly ignores storage clearing failures.

**Required outcome:** Explicit durable-save result, accurate error messaging, reliable undo availability, and no success claim for a failed persistent change.

### A06 — Duplicate production IDs cause snapshot rejection at startup (P0, R/C)

Adding a plan using existing ID `ORD-101` creates two matching orders. `validateSnapshot` rejects the resulting snapshot as duplicate-ID data. The planning form accepts a manually supplied ID and the store does not enforce uniqueness.

Evidence: `src/pages/Planning.tsx:41`, `useInventoryStore.ts:917`, `src/persistence/snapshot.ts:498`, `src/App.tsx:107`. App boot discards an invalid snapshot as initial state and presents seed data without explaining the validation error. Existing IndexedDB bytes may still be present; this should be described as an apparent reset/inaccessible saved state, not proven physical deletion.

**Required outcome:** Unique document IDs, validation before committing/saving, explicit recovery UI for an invalid snapshot, and preservation of recoverable data.

### A07 — New invoice IDs fail the app's own format validation (P1, R)

The normal sales form uses `SO-<13-digit timestamp>`. The store turns that into `INV-<13-digit timestamp>`, **17 characters**. A generated example was rejected by `validateInvoiceNumber` with “Invoice number must not exceed 16 characters.” E-invoice readiness calls that validator.

Evidence: `src/pages/Sales.tsx:179`, `useInventoryStore.ts:1494`, `src/rules/invoice.ts:17`, `src/rules/einvoice.ts:321`. Split/table invoice IDs are longer still.

**Required outcome:** Separate internal IDs from user-facing document numbers; generate unique valid numbers and validate them before creation. This finding tests internal consistency, not independent statutory certification.

### A08 — Persisted/seed E-Way Bills cannot be updated by the mock provider (P1, R)

Updating the vehicle on an E-Way Bill present in store state returned “not found in database.” The provider has a separate empty Map; it is recreated without the existing bills.

Evidence: `useInventoryStore.ts:240`; `src/services/ewayBillProvider.ts:26`, `:184`, `:309`. Its constructor supports `initialBills`, but the factory does not supply them. The same issue applies when restoring a previously generated bill after reload, and permits provider-level duplicate-generation inconsistencies.

**Required outcome:** One authoritative EWB repository or explicit provider hydration, plus reload/update/cancel/idempotency tests.

### A09 — GST reporting period does not filter transactions (P1, C)

`selectedPeriod` changes the export filename/period label. Sales totals, input-tax estimates, HSN summaries and slab summaries use all supplied transactions without that date filter.

Evidence: `src/components/EasyTaxFilingPanel.tsx:57`, `:81`, `:117`, `:188`, `:233`. The export also hardcodes seller GSTIN and maps place-of-supply to only `27` or `29`; invoice creation defaults home state to Maharashtra rather than the configured selling warehouse (`src/rules/invoice.ts:100`, `useInventoryStore.ts:1500`).

**Required outcome:** A common period-scoped dataset and seller/customer state source for screen and export. Verify tax rules separately with authoritative requirements before connecting filing services.

### A10 — Split/table billing bypasses inventory and payment recording (P0, C)

Equal splitting and checkout write `salesOrders` and `invoices` directly. They do not call the stock-deducting sales handler, update batches/warehouse stock, or create a payment record. Checkout nevertheless sets `paidAmount` to the total and logs cash as received. Equal splitting applies fixed 18% IGST, ignoring item rates and destination; rounded split quantities/totals may not sum exactly to the original. Merging identical item IDs with different prices retains the target price.

Evidence: `src/components/SplitMergePanel.tsx:309`, `:391`, `:440`, `:559`, `:628`; raw setters passed from `src/App.tsx:730`.

**Required outcome:** Preserve the feature, but route it through common sale/invoice/payment services, reconcile all split remainders, and retain rate distinctions. Confirm whether the restaurant/table terminology belongs in the intended inventory product.

### A11 — Imported cost and selling-price fields are discarded (P1, C)

The import validator accepts `Unit Cost` and `Selling Price`, but both the create and update mappings omit them. `InventoryItem` has no corresponding properties. Scan-to-sell uses a fixed default rate of 100 rather than an item price.

Evidence: `src/utils/bulkImport.ts:36`, `:331`; `src/components/BulkImportModal.tsx:469`, `:508`; `src/types.ts:46`; `src/pages/Sales.tsx:204`, `:230`.

**Required outcome:** Add an explicit pricing/cost model, retain imported values, define price defaults and use them consistently. Users must not be told an import preserved data that was discarded.

### A12 — FIFO screen does not use actual acquisition costs (P1, C)

`Batch` lacks acquisition cost and receipt linkage. The FIFO screen takes an item-level fallback/PO rate and varies it by a deterministic percentage derived from the batch ID. It labels resulting values as exact costs/asset value. Its weighted-average comparison is a standard-cost baseline, not a receipt-weighted calculation.

Evidence: `src/types.ts:35`; `src/components/FifoValuationPanel.tsx:25`, `:47`, `:99`, `:127`. The pure FIFO rule exists and passes tests, but is not the implemented financial ledger behind the screen.

**Required outcome:** Receipt-level cost layers, recorded allocations/COGS and reconciliation to quantities. Keep simulations explicitly identified until this exists.

### A13 — Financial metrics conceal losses and include assumptions (P1, C)

Gross profit is clamped using `Math.max(0, grossRevenue - cogs)`, hiding negative gross profit. Revenue uses sales totals that include generated invoice tax, while product margins use pre-tax line values. Costs/expenses include hardcoded rates, rent and overhead estimates. A zero GST rate is replaced by 18 in expressions using `gstRate || 18`. Q1 sales/purchase filters omit the year, while production has no Q1 branch.

Evidence: `src/components/FinancialReportsPage.tsx:90`, `:145`, `:184`, `:196`, `:220`; dashboard totals in `useInventoryStore.ts:701` use another simplified calculation.

**Required outcome:** Common definitions of revenue, recognized transactions, cost and expenses; preserve negative results and explicit zero rates; consistent reporting periods. Do not present synthetic financial results as an accounting ledger.

### A14 — Forecast “actuals” include fabricated sales (P1, C)

Every month with zero revenue/volume is filled with a nonzero example value and marked `isForecast: false`. This happens even when other months have real data. Fixed floors and heuristic confidence ranges further affect the results.

Evidence: `src/components/SalesForecastingPanel.tsx:94` and `:201`.

**Required outcome:** Keep zero/absent actuals accurate, show insufficient-data states, and keep optional demo series separate. Validate any confidence labeling against an actual model evaluation.

### A15 — Mobile navigation is missing (P1, C)

The only primary navigation is inside a sidebar with `hidden lg:flex`. No mobile drawer/bottom navigation is rendered elsewhere in App. The handbook's mobile-bottom-bar claim does not match the code. Below the configured `lg` breakpoint, normal access to most modules is unavailable.

Evidence: `src/App.tsx:255` and complete App return tree. Header controls also lack a compact mobile layout. Exact overflow/visual severity awaits a real browser test.

**Required outcome:** Accessible mobile navigation and desktop/mobile acceptance coverage, including Tamil labels and dialogs.

### A16 — Multi-line PO receipt completes after only the first line (P1, R)

For a two-line PO with one unit on each line, receiving the first line set the whole order to `received` while the second line still had `receivedQuantity: 0`.

Evidence: `useInventoryStore.ts:1385`, `:1393`, `:1403`; purchase receipt UI also selects `items[0]`. The current ordinary creation form is single-line, so this especially affects the supported array model and imported/merged future data.

**Required outcome:** Per-line receipts and aggregate completion status, or explicit single-line validation until multi-line purchasing is supported.

### A17 — Deleting a referenced item leaves orphans (P1, R)

Deleting item `1` left three batch records and two warehouse stock rows referencing it, plus historical order references. The resulting snapshot still passed validation.

Evidence: `useInventoryStore.ts:1188`; `src/persistence/snapshot.ts:426`.

**Required outcome:** Archive referenced items; restrict destructive deletion to unreferenced data; retain immutable document descriptions. Enforce foreign-reference integrity.

### A18 — Snapshot validation accepts malformed domain records (P1, R/C)

Removing the first staff member's required `name` still produced a valid snapshot. App later calls `currentUser.name.split(...)`. Validation checks collection shapes, IDs, selected finite numeric fields and dangerous property keys, but not complete required record fields, statuses, date validity, nonnegative quantities or all references.

Evidence: `src/persistence/snapshot.ts:426`; `src/App.tsx:472`.

**Required outcome:** Complete versioned schemas for every entity/settings object, safe migrations, and rejection/recovery tests for malformed input.

### A19 — Clean installation is blocked despite a passing lock check (P0, R)

`npm ci` rejects the provided package lock due to missing transitive/platform entries. `check-lockfile.mjs` only checks root dependency declarations and direct resolved entries, so it reports success.

Evidence: observed command output; `scripts/check-lockfile.mjs:15`; `.github/workflows/ci.yml` uses `npm ci` after that check. `bun.lock` is also present, but CI uses npm.

**Required outcome:** After approval, select one authoritative package-manager workflow, repair/regenerate its lockfile, pin supported runtime versions and verify a truly fresh CI install. No lockfile was changed in this audit.

### A20 — Report read-access permission switches are not enforced (P1, C)

The permission model exposes financial/report visibility switches, but App unconditionally renders Analytics/Billing and report components do not gate access to their financial data. Permission tests primarily check the evaluator/actions, not page visibility.

Evidence: `src/rules/permissions.ts:164`; `src/App.tsx:730`, `:778`; `src/components/FinancialReportsPage.tsx`; `src/pages/Billing.tsx`. This concerns per-user switches, not an assumption that the viewer role must be denied all reports by default.

**Required outcome:** Define intended read access and apply it at navigation, page/component and future API boundaries. Real authorization additionally requires authentication/server enforcement.

### A21 — Several notification entity links lose their target filter (P2, C)

The navigation handler sets a shared search query for batch, invoice, sales and transfer links. Item Master and Purchase receive that query, but Sales, Billing, Batches and Branch Sync do not; some maintain separate local search state.

Evidence: `useInventoryStore.ts:623`; page props in `src/App.tsx:670`, `:703`, `:730`, `:812`.

**Required outcome:** A typed navigation target with entity ID/filter, consumed consistently by each target screen.

### A22 — Local history storage can crash its module (P2, C)

Production/reorder history and billing tables call `JSON.parse(localStorage.getItem(...))` without validating/catching malformed data; writes also lack quota/access handling. A page error boundary helps isolate the failure, but retry cannot repair malformed stored JSON.

Evidence: `src/components/ProductionReorderHistoryPanel.tsx:175`; `src/components/SplitMergePanel.tsx:142`.

**Required outcome:** Guard parsing and writes, validate records and provide a recoverable reset/export path. Ideally include these datasets in the same durable persistence service.

### A23 — Tally XML does not escape user text (P1, C)

Company name, ledger name and reference values are interpolated directly into XML. A normal value such as `A & B Textiles` produces an unescaped ampersand, making the XML invalid. Other voucher-accounting details and live import compatibility remain unverified.

Evidence: `src/components/TallySyncPanel.tsx:302`, `:318`, `:327`, `:351`.

**Required outcome:** XML serialization/escaping tests plus validated voucher fixtures and an actual import acceptance test when integration work is authorized.

### A24 — Documentation and displayed capability claims have drifted (P2, C)

README says state is predominantly memory-only and cites 227 tests / 26 files; current code has IndexedDB and the executed suite has 335 tests / 38 files. The handbook describes a mobile bottom bar that is absent and says invoices are generated at delivery, whereas the store generates them at order creation. Warehouse capacity and some synchronization/financial language imply measured behavior where the implementation uses constants or simulation.

**Required outcome:** Update documentation from verified behavior, clearly identify demo calculations, and define workflow semantics before extending them.

## Database and persistence assessment

- **Database present:** browser IndexedDB named `invpredict`, version 1, object store `snapshots`, slots `current` and `previous`.
- **Stored format:** versioned JSON-like `BackupSnapshot` containing core business collections, settings, revision and selected localStorage history values. Store state includes items, batches, warehouse allocations, transfers, production, purchasing, sales, invoices, payments, staff and audit events.
- **Autosave:** 500 ms debounce; best-effort flushing on visibility/pagehide; snapshot validation on startup. Ordinary autosave was reproduced successfully using the supplied memory adapter; native IndexedDB browser behavior was not separately executed.
- **LocalStorage:** production history, reorder history and table billing; scanner sound preference is separate. Language and active identity are not restored; active staff intentionally defaults to an administrator on boot.
- **Backups:** download, additive merge with conflict preview and remapping, previous-snapshot undo, reset. The merge intentionally preserves existing matching records and excludes protected state. This does not provide a complete replace/restore or off-device backup service.
- **Multi-tab:** a revision comparison exists, but load/check/save are separate operations. Simultaneous writers can race. This is a code-level concurrency risk; a real multi-browser race was not executed. There is no server CAS/transaction or cross-device synchronization.
- **Integrity:** quantities are duplicated across master items, warehouse rows and batches. No database foreign keys or transactional domain constraints bind them. Snapshot structure validation does not repair business invariants.
- **Durability scope:** browser/profile/origin only, subject to storage availability, quota, clearing and device loss. No scheduled external backups, shared access, recovery drill, or server migration path is implemented.
- **Additional risks to test:** asynchronous writes during tab shutdown, writes concurrent with reset/undo, StrictMode side effects nested inside updater functions, import/merge overlap, and performance of serializing the whole dataset after every mutation. These are not presented as independently reproduced defects.

## UI/UX findings

1. Primary mobile navigation is missing; the header needs responsive grouping.
2. Production forms require typing exact order IDs/item names; unknown names can create non-inventory production references. Use searchable, validated selectors.
3. Some dialogs close/reset after invoking a void-returning handler even when the handler rejects the operation, losing useful user input.
4. Several labels lack explicit `htmlFor`/input IDs; full keyboard/screen-reader review remains outstanding. Document action menus and toast/error roles already contain useful accessibility work to preserve.
5. Translation-key parity passes, but many financial, purchasing, POS and administration strings are hardcoded English. HTML language remains `en` and the chosen UI language is not persisted.
6. Batch quantities sometimes render with currency styling (recalled quantity at `src/pages/Batches.tsx:601`); warehouse capacity is static; some report labels describe synthetic metrics as authoritative.
7. Most navigation does not change the URL. Reload/back/bookmark behavior is inconsistent, especially after the `/self-test` path.
8. Large tables/import review screens need measured large-dataset behavior and pagination/virtualization where warranted. Performance was not benchmarked on 5,000-row interactive imports.
9. Normal empty states should remain empty rather than insert sample financial history. A separate, explicit demo workspace would make examples useful without contaminating business reports.

## Prioritized development checklist — proposal only

### P0 — Stabilize the existing foundation before feature expansion

| Order | Proposed work | Acceptance criteria |
|---|---|---|
| 1 | Establish baseline on `inventory-development`; repair reproducible installation | Confirm repository/branch and preserve snapshot; fresh `npm ci`, typecheck, lint, tests, build and bundle checks pass with the committed lockfile. No work on `main`. |
| 2 | Add integration regression cases for demonstrated failures | Tests call actual transaction/store services, including stock conservation, save failures, reload validation and alternate billing paths. Existing 335 tests remain green. |
| 3 | Centralize stock movements and validation | Receipt/sale/consumption/recall/adjustment/import/transfer agree on item, warehouse, batch, quarantine and transit quantities. No silent clamping, phantom receipt or duplicate posting. |
| 4 | Make persistence completion reliable | Changes during slow writes are eventually saved; merge/undo/reset report failure accurately; invalid snapshots are recoverable; no silent seed fallback. |
| 5 | Route all billing paths through common operations | Split/POS and ordinary sales create consistent stock, invoice and payment records; split totals reconcile; paid status has recorded settlement provenance. |
| 6 | Enforce entity/number uniqueness and reference integrity | No duplicate production IDs/SKUs/barcodes where uniqueness is required; valid invoice numbers; referenced items are archived; malformed snapshots cannot crash boot. |

### P1 — Complete core workflows and production architecture

| Order | Proposed work | Acceptance criteria |
|---|---|---|
| 7 | Complete item/pricing, party and warehouse management | Item editing, persisted costs/prices, warehouse initialization and supplier/customer maintenance work consistently; imported fields round-trip without loss. |
| 8 | Complete purchasing, sales and production lifecycles | Per-line receipts, explicit valid state transitions, returns/credits/cancellations and production input/output behavior have agreed rules and passing end-to-end cases. |
| 9 | Replace report assumptions with transaction-backed data | Actual acquisition cost layers and COGS; correct negative profit, zero rates and period filters; no fabricated actuals; preserve optional simulations as simulations. |
| 10 | Harden invoice, GST draft, EWB and Tally workflows | Shared seller/state data, period-scoped exports, restored EWB updates, escaped XML, validated fixtures and document reconciliation. External filing requires separate compliance verification. |
| 11 | Implement backend/database and authentication for shared use | API layer with authenticated sessions, server RBAC, relational constraints, atomic transactions, idempotency, durable audit events and an explicit migration from browser snapshots. |
| 12 | Connect existing frontend through its service/repository boundaries | Preserve pages/rules; expand currently unused repository interfaces where needed; server becomes authoritative for business writes. Specify offline operation and conflict rules before implementing sync. |
| 13 | Add recoverable backups and operational controls | Backup/restore drill, migration rollback, error monitoring and service health verification; configure deployments only after authorization. |

A relational database such as PostgreSQL is a suitable candidate for transactional inventory; the specific server framework and hosting should be selected after confirming deployment, multi-branch, offline and organization-isolation requirements. This audit does not assume a framework migration is necessary.

### P2 — Usability, maintainability and integrations

| Order | Proposed work | Acceptance criteria |
|---|---|---|
| 14 | Mobile navigation, accessibility and reliable deep links | Core workflows reachable at phone/tablet/desktop widths; keyboard operation and entity links work; forms preserve failed input. |
| 15 | Complete Tamil localization and settings persistence | Visible strings/date/money formats reviewed; language survives reload; business configuration has supported UI. |
| 16 | Split large components/store by domain without changing behavior | Shared transaction APIs replace raw setters; TypeScript strictness introduced incrementally; existing functionality and tests preserved. |
| 17 | Add browser/device/performance acceptance coverage | Desktop/mobile E2E; native persistence reload; camera/wedge scanning; PDFs/printing; realistic large imports; network/storage failures. |
| 18 | Add approved external services and forecasting improvements | Actual branch sync/notifications/GSP/Tally only after core correctness; retries, authentication and provider failure tests; forecasts use genuine history. |
| 19 | Refresh documentation and release checklist | Architecture, persisted data, simulations, supported environments and verification counts match the current implementation. |

**Recommended first implementation approval scope:** P0 baseline/reproducibility plus focused stock and persistence fixes with regression coverage. Preserve the current UI/modules; do not begin with a broad rewrite or external integrations.

**Product decisions to settle before their dependent implementation:** whether this is single-device or shared multi-user software; whether stock may be unbatched; expiry/quarantine policy; reservation versus immediate deduction at sales-order creation; purchase/production multi-line scope; manufacturing outputs/BOM needs; whether table/POS billing is in scope; reporting recognition rules; and deployment/offline requirements. These decisions did not block this audit.

## Evidence appendix — runtime probe observations

The following are temporary audit results, not new project test files. Each scenario used a fresh fixture unless specified. Source-confirmed findings elsewhere do not rely on these probes.

```json
[
  {
    "test": "seed-balances",
    "balances": [
      {
        "id": "1",
        "item": 500,
        "warehouses": 500,
        "activeBatches": 500
      },
      {
        "id": "2",
        "item": 80,
        "warehouses": 80,
        "activeBatches": 80
      },
      {
        "id": "3",
        "item": 2000,
        "warehouses": 2000,
        "activeBatches": 2000
      },
      {
        "id": "4",
        "item": 450,
        "warehouses": 450,
        "activeBatches": 0
      },
      {
        "id": "5",
        "item": 120,
        "warehouses": 120,
        "activeBatches": 0
      },
      {
        "id": "6",
        "item": 8000,
        "warehouses": 8000,
        "activeBatches": 0
      }
    ]
  },
  {
    "test": "manual-batch",
    "before": {
      "item": 500,
      "warehouses": 500,
      "activeBatches": 500
    },
    "after": {
      "item": 510,
      "warehouses": 500,
      "activeBatches": 510
    }
  },
  {
    "test": "sale-stock",
    "before": {
      "item": 500,
      "warehouses": 500,
      "activeBatches": 500
    },
    "after": {
      "item": 490,
      "warehouses": 500,
      "activeBatches": 490
    },
    "invoicesCreated": 1
  },
  {
    "test": "stock-to-zero",
    "before": {
      "item": 500,
      "warehouses": 500,
      "activeBatches": 500
    },
    "after": {
      "item": 0,
      "warehouses": 200,
      "activeBatches": 500
    }
  },
  {
    "test": "negative-purchase",
    "accepted": true,
    "total": -500
  },
  {
    "test": "negative-payment",
    "accepted": true,
    "beforePaid": 26250,
    "afterPaid": 26200
  },
  {
    "test": "transfer-new-warehouse",
    "before": {
      "item": 500,
      "warehouses": 500,
      "activeBatches": 500
    },
    "after": {
      "item": 500,
      "warehouses": 490,
      "activeBatches": 500
    },
    "destination": [],
    "status": "received"
  },
  {
    "test": "production-overconsumption",
    "requested": 600,
    "before": {
      "item": 500,
      "warehouses": 500,
      "activeBatches": 500
    },
    "after": {
      "item": 0,
      "warehouses": 500,
      "activeBatches": 500
    },
    "status": "completed"
  },
  {
    "test": "persisted-ewaybill-update",
    "ewbNo": "101928374650",
    "error": "E-Way Bill 101928374650 not found in database."
  },
  {
    "test": "delete-linked-item",
    "deleted": true,
    "orphanBatches": 3,
    "orphanStockLevels": 2,
    "snapshotAccepted": true
  },
  {
    "test": "duplicate-production-id",
    "count": 2,
    "validation": {
      "valid": false,
      "errors": [
        "Backup data.orders contains duplicate id \"ORD-101\"."
      ]
    }
  },
  {
    "test": "malformed-staff-validation",
    "valid": true
  },
  {
    "test": "autosave-roundtrip",
    "saved": true,
    "containsCustomer": true,
    "revision": 1
  },
  {
    "test": "slow-autosave-followup",
    "memoryCustomerB": true,
    "storedCustomerA": true,
    "storedCustomerB": false
  },
  {
    "test": "merge-current-save-failure",
    "returnedOk": true,
    "inMemory": true,
    "persisted": false,
    "storageAvailable": false
  },
  {
    "test": "multi-line-po-receive",
    "status": "received",
    "lines": [
      {
        "itemId": "1",
        "quantity": 1,
        "rate": 100,
        "receivedQuantity": 1
      },
      {
        "itemId": "2",
        "quantity": 1,
        "rate": 100,
        "receivedQuantity": 0
      }
    ]
  }
]
```

The separate normal-sales-number probe produced a 17-character invoice ID and `validateInvoiceNumber` returned `valid: false`.

## Complete uploaded file inventory

All paths below are relative to `Inventory_Management_QixArc-inventory-development/`. Only uploaded files are listed, excluding audit dependencies and build outputs.

### Project root — 14 files

| File | Bytes |
|---|---:|
| `.gitignore` | 87 |
| `DOCS.md` | 8,466 |
| `README.md` | 13,828 |
| `bun.lock` | 94,404 |
| `components.json` | 515 |
| `eslint.config.js` | 2,074 |
| `index.html` | 472 |
| `metadata.json` | 211 |
| `package-lock.json` | 121,627 |
| `package.json` | 1,691 |
| `tsconfig.json` | 508 |
| `vercel.json` | 96 |
| `vite.config.ts` | 2,217 |
| `vitest.config.ts` | 316 |

### .github/workflows — 1 files

| File | Bytes |
|---|---:|
| `ci.yml` | 861 |

### components/ui — 10 files

| File | Bytes |
|---|---:|
| `alert.tsx` | 2,061 |
| `badge.tsx` | 1,925 |
| `button.tsx` | 3,317 |
| `card.tsx` | 2,641 |
| `dialog.tsx` | 4,267 |
| `input.tsx` | 1,067 |
| `label.tsx` | 504 |
| `separator.tsx` | 545 |
| `table.tsx` | 2,388 |
| `tabs.tsx` | 3,497 |

### docs — 7 files

| File | Bytes |
|---|---:|
| `ewaybill.md` | 7,596 |
| `existing-features-audit.md` | 18,068 |
| `manual-vs-app.md` | 29,432 |
| `permissions-audit.md` | 11,715 |
| `print-checklist.md` | 9,022 |
| `r1-checklist.md` | 10,197 |
| `time-dependent-audit.md` | 4,953 |

### lib — 1 files

| File | Bytes |
|---|---:|
| `utils.ts` | 166 |

### scripts — 4 files

| File | Bytes |
|---|---:|
| `check-bundle-secrets.mjs` | 3,074 |
| `check-lockfile.mjs` | 3,282 |
| `check-no-alerts.mjs` | 3,078 |
| `check-no-literal-dates.mjs` | 4,610 |

### src — 6 files

| File | Bytes |
|---|---:|
| `App.tsx` | 35,595 |
| `constants.ts` | 21,159 |
| `index.css` | 4,636 |
| `locales.ts` | 110,585 |
| `main.tsx` | 231 |
| `types.ts` | 10,831 |

### src/components — 20 files

| File | Bytes |
|---|---:|
| `BatchImportModal.tsx` | 57,159 |
| `BranchSyncTransferPage.tsx` | 73,623 |
| `BulkImportModal.tsx` | 63,748 |
| `CategorySalesPanel.tsx` | 23,975 |
| `CustomerHistoryDialog.tsx` | 37,340 |
| `DeadStockDamagedPage.tsx` | 53,541 |
| `DeliveryChallanModal.tsx` | 8,449 |
| `DraftPoDialog.tsx` | 10,756 |
| `EasyTaxFilingPanel.tsx` | 49,945 |
| `EwayBillPanel.tsx` | 36,550 |
| `FifoValuationPanel.tsx` | 25,393 |
| `FinancialReportsPage.tsx` | 60,983 |
| `NotificationCenterPanel.tsx` | 21,904 |
| `NotificationSettingsModal.tsx` | 22,957 |
| `ProductionReorderHistoryPanel.tsx` | 76,979 |
| `RoleStaffManagementPanel.tsx` | 58,423 |
| `SalesForecastingPanel.tsx` | 42,959 |
| `SelfTestPage.tsx` | 18,453 |
| `SplitMergePanel.tsx` | 53,093 |
| `TallySyncPanel.tsx` | 46,006 |

### src/components/shared — 14 files

| File | Bytes |
|---|---:|
| `AddItemDialog.tsx` | 9,746 |
| `BarcodeDisplay.tsx` | 11,556 |
| `BarcodeModal.tsx` | 20,490 |
| `DocumentActions.tsx` | 17,703 |
| `NavButton.tsx` | 594 |
| `PageErrorBoundary.tsx` | 3,116 |
| `PrintLabelsDialog.tsx` | 24,926 |
| `ScannerDialog.tsx` | 32,950 |
| `StatCard.tsx` | 1,091 |
| `SubTab.tsx` | 440 |
| `ToastHost.tsx` | 6,535 |
| `UpdateStockDialog.tsx` | 1,730 |
| `ViewInvoiceDialog.tsx` | 31,825 |
| `WhatsAppReminderButton.tsx` | 4,562 |

### src/features/import — 1 files

| File | Bytes |
|---|---:|
| `sampleFile.ts` | 19,113 |

### src/hooks — 3 files

| File | Bytes |
|---|---:|
| `useInventoryStore.ts` | 79,288 |
| `useNow.ts` | 1,871 |
| `useWedgeScanner.ts` | 3,689 |

### src/pages — 17 files

| File | Bytes |
|---|---:|
| `Adjustments.tsx` | 7,610 |
| `Analytics.tsx` | 245 |
| `AuditLogs.tsx` | 19,421 |
| `Batches.tsx` | 34,419 |
| `Billing.tsx` | 32,444 |
| `BranchSync.tsx` | 254 |
| `Consumption.tsx` | 4,337 |
| `Dashboard.tsx` | 12,435 |
| `DataBackup.tsx` | 37,964 |
| `DeadStock.tsx` | 245 |
| `ItemMaster.tsx` | 19,933 |
| `Planning.tsx` | 4,248 |
| `Purchase.tsx` | 22,256 |
| `Sales.tsx` | 29,160 |
| `SelfTest.tsx` | 217 |
| `Staff.tsx` | 1,868 |
| `Warehouses.tsx` | 16,390 |

### src/persistence — 2 files

| File | Bytes |
|---|---:|
| `snapshot.ts` | 76,957 |
| `snapshotStorage.ts` | 9,568 |

### src/repositories — 2 files

| File | Bytes |
|---|---:|
| `memoryAdapter.ts` | 6,331 |
| `types.ts` | 2,328 |

### src/rules — 18 files

| File | Bytes |
|---|---:|
| `aging.ts` | 1,205 |
| `audit.ts` | 2,294 |
| `barcodeGeneration.ts` | 18,155 |
| `clock.ts` | 11,239 |
| `derived.ts` | 10,413 |
| `einvoice.ts` | 25,029 |
| `ewayBill.ts` | 13,256 |
| `expiry.ts` | 1,764 |
| `gstRates.ts` | 11,335 |
| `invoice.ts` | 5,143 |
| `paymentReminder.ts` | 10,132 |
| `permissions.ts` | 22,639 |
| `reorderPo.ts` | 2,659 |
| `scanParsing.ts` | 5,398 |
| `stock.ts` | 4,498 |
| `tax.ts` | 8,737 |
| `valuation.ts` | 3,998 |
| `wedgeBuffer.ts` | 3,075 |

### src/rules/__tests__ — 5 files

| File | Bytes |
|---|---:|
| `clockInjection.test.ts` | 2,722 |
| `ewayBillRules.test.ts` | 16,924 |
| `i18nParity.test.ts` | 1,145 |
| `manualExamples.test.ts` | 3,549 |
| `scenarios.test.ts` | 9,505 |

### src/services — 2 files

| File | Bytes |
|---|---:|
| `barcodeScanner.ts` | 18,908 |
| `ewayBillProvider.ts` | 11,392 |

### src/utils — 8 files

| File | Bytes |
|---|---:|
| `barcodeRendering.ts` | 39,494 |
| `batchImport.ts` | 20,655 |
| `bulkImport.ts` | 31,044 |
| `documentPdf.ts` | 43,690 |
| `lazyWithRetry.ts` | 1,314 |
| `notificationCenter.ts` | 21,723 |
| `printElement.ts` | 16,688 |
| `toastBus.ts` | 6,474 |

### tests — 33 files

| File | Bytes |
|---|---:|
| `acceptance.test.ts` | 9,718 |
| `actionGate.test.ts` | 10,298 |
| `alertAudit.test.ts` | 1,297 |
| `barcodeGeneration.test.ts` | 22,753 |
| `barcodeScanner.test.ts` | 6,697 |
| `batchAcceptance.test.ts` | 10,281 |
| `batchImportValidation.test.ts` | 8,451 |
| `bulkImport.test.ts` | 13,958 |
| `bulkImportValidation.test.ts` | 12,531 |
| `bundleSecrets.test.ts` | 914 |
| `dateAudit.test.ts` | 1,871 |
| `derived.test.ts` | 15,723 |
| `einvoice.test.ts` | 13,030 |
| `ewayBill.test.ts` | 27,770 |
| `gstRates.test.ts` | 11,823 |
| `gstinAndNic.test.ts` | 11,432 |
| `lazyWithRetry.test.ts` | 1,199 |
| `lockfileCheck.test.ts` | 1,332 |
| `mergePlan.test.ts` | 17,065 |
| `notification.test.ts` | 15,717 |
| `paymentReminder.test.ts` | 18,456 |
| `permissionsMatrix.test.ts` | 8,600 |
| `printElement.test.ts` | 34,024 |
| `relativeSeedData.test.ts` | 4,770 |
| `reorderPo.test.ts` | 10,325 |
| `roleEnforcement.test.ts` | 8,036 |
| `sampleFile.test.ts` | 13,144 |
| `scanParsing.test.ts` | 5,599 |
| `snapshot.test.ts` | 7,907 |
| `snapshotStorage.test.ts` | 8,233 |
| `toastSystem.test.ts` | 17,819 |
| `wedgeBuffer.test.ts` | 3,619 |
| `wordingAudit.test.ts` | 2,989 |

## Approval boundary

This audit makes no implementation changes. Work remains paused for your approval. Future implementation must use `inventory-development`, preserve existing functionality, and never modify `main`.
