# Inventory Management — Issue 2 Stage 3 Implementation Plan

**Read-Only Stock Reconciliation Analysis and Preview**

- Document status: Reconstructed working plan, expanded against the inspected project.
- Original complete Stage 3 excerpt: Unavailable.
- Governing working reference: The user's supplied reconstructed Stage 3 plan in this conversation.
- Implementation status: Not started.
- Approval status: Requires explicit review and approval before implementation.
- Date: 5 December 2026, Asia/Calcutta.
- Workspace: Uploaded ZIP copy at /workspace/scratch/f931a24e2f52/audit-copy/Inventory_Management_QixArc-inventory-development.
- Repository status: No GitHub access or branch work. This document does not claim the workspace is the actual inventory-development branch.

## 1. Provenance and scope decision

This document is **not a verbatim recovery of the original roadmap**. Earlier retrieved summaries conflicted about stage numbering. They are not used as authoritative quotations. The user's latest reconstructed working plan now provides the explicit Stage 3 reference for this proposal.

The completed Stage 1 remediation and Stage 2 reports in this conversation establish the approved contracts and hashes. The saved Inventory_Management_Issue2_Stage1_Review.md is the earlier, pre-remediation report: its 415-test total and original interfaces are historical, not the current approved baseline. The current baseline is 511 tests.

No new interpretation is presented as an original requirement. The comparison below separates supplied requirements, already implemented functionality, and proposed additions. The read-only presentation work remains within this proposed Stage 3; it is not silently moved to a later stage. Migration, correction approval/application and ledger activation remain excluded.

The only file created during this planning task is this document, outside the project directory. No project source, tests, configuration, dependencies or inventory data are changed.

## 2. Objective and expected outcomes

Provide an administrator with an inspectable, read-only report of recorded inventory facts, disagreements, incomplete evidence and hypothetical quantity corrections.

Expected outcomes after a separately approved implementation:

1. Item, warehouse and batch comparisons use the existing approved reconciliation engine.
2. Missing, duplicate, invalid and ambiguous records remain visible and attributable.
3. Transfer and adjustment documents appear as evidence requiring review, without becoming new stock movements or verified stock positions.
4. Each candidate correction shows its exact target, recorded quantity, proposed quantity, delta, reason and evidence limitations.
5. The preview distinguishes original source findings from the hypothetical result. Arithmetic agreement does not mean approval or migration readiness.
6. Source changes invalidate an old preview, including relevant content changes that happen without a revision increment.
7. The preview has no route to modify quantities, commit movements, save state, approve a correction or activate migration.

“Read-only” permits temporary React view state and detached hypothetical objects. It does not permit changing business records or persisted state.

## 3. Working-reference versus proposed-scope comparison

Because the original full roadmap is unavailable, this is a comparison to the user's **reconstructed working reference**, not a certified comparison to original wording.

| Supplied requirement | Current implementation | Proposed Stage 3 treatment |
| --- | --- | --- |
| Identify item/warehouse/batch discrepancies | createReconciliationPreview already compares these totals and individual warehouse coverage | Reuse it unchanged; add scenario-level coverage and presentation |
| Detect missing references and ambiguous stock records | Core detects missing/duplicate/invalid item, warehouse, balance and batch identities | Preserve all findings; supplement evidence from transfer/adjustment records without reimplementing core comparisons |
| Generate a reconciliation preview | Core already returns original comparisons, proposed corrections and separate hypothetical comparisons/issues | Render these existing contracts; no replacement preview engine |
| Never automatically modify inventory | Core is pure and returns detached immutable output | Preserve this property through new orchestration and UI; give the new component no stock-write callbacks |
| Likely src/stock/reconciliation.ts changes | File is now an approved frozen Stage 1 module | No modification. New functionality belongs in a separate narrowly scoped review module |
| Suggested analyzeLegacyStock/buildReconciliationPreview names | These are not the existing public API names | Do not create aliases or rename approved functions. Use createReconciliationPreview and isReconciliationPreviewStale |
| Reconciliation component and DataBackup entry point, if required | DataBackup already has a current snapshot accessor and an admin-only gate, but no stock-reconciliation panel | Propose one read-only component and a minimal page insertion, explicitly subject to implementation approval |
| Unclear transit and quarantine positions | Core's input does not contain transfer/adjustment history; coverage explicitly says these are unassessed | Add evidence warnings and unknown quantities outside the frozen core preview; do not invent verified allocations |
| Complete before/after quantities and reasons | Core supports exact existing targets and coordinated hypothetical proposals | Present all returned changes, blockers and unknown values; no guessed correction candidates |
| Read-only proof and project verification | Baseline tests pass | Add meaningful new tests, run the full suite and integrity checks, and retain limitations of browser/persistence evidence |

This is not a proposal to reopen Stage 1 or Stage 2. If an addition requires changing a frozen contract, implementation must stop for separate approval.

## 4. Current baseline and Stage 1 dependency checkpoint

### 4.1 Checks actually executed during this planning run

The installed environment was used without installing anything:

| Check | Actual result |
| --- | --- |
| Protected SHA-256 comparison against approved report values | 15 of 15 match: nine Stage 1 files, three Stage 2 files, three Issue 1 files |
| Complete existing test suite | 511 passed across 45 files; zero failures and zero skipped tests |
| Test-result state inspection | pass: 511; no other case states |
| Existing stock tests within the suite | 35 ledger, 10 selectors, 34 movements, 28 reconciliation |
| Stage 2 invariant tests within the suite | 20 replay, 18 projection, 26 checkpoint |
| Current project inventory captured | 241 files excluding installed node_modules |
| Environment | Linux, Node v24.22.3, npm 11.19.1 |

The baseline suite used the existing Vitest include patterns, aliases, globals and Node environment through the programmatic API, with config-file bundling and caching disabled. No build or TypeScript cache was generated.

The passing barcode test emitted its existing ZXing diagnostic. This was not a failed test. TypeScript, lint and production build were not rerun merely to write this plan; their future verification is specified in section 12.

Historical approved hashes are available for the 15 explicitly protected files. Appendix B records a fresh full 241-file inventory for future before/after comparison; it is **not** represented as an independently recovered historical hash manifest for the other 226 files.

### 4.2 The four previously identified defects

Stage 1 acceptance is explicit in earlier user approvals; it is not inferred from this plan. Its current implementation was checked against approved hashes, and the regressions ran again.

| Concern | Approved correction currently present | Passing evidence and Stage 3 impact |
| --- | --- | --- |
| H1 reversal eligibility | Reversal dependency checks include later reclassifications, recalls and reversals of eligibility changes | stockMovements and Stage 2 replay tests pass. Stage 3 does not call reversal planners to change stock |
| H2 recalled-batch receipts | Batch-wide recall persists through depletion; unrestricted receipts into recalled batches are rejected; no recall release | Movement and replay regressions pass. Stage 3 displays recall evidence without applying or releasing recalls |
| H3 depleted batch-ID reuse | Historical batch ownership/dates survive zero balances | Ledger, movement and checkpoint regressions pass. Legacy identity conflicts remain unresolved rather than reassigned |
| H4 unresolved-item mapping | Duplicate/invalid identities identify affected items; unowned problems remain workspace issues | Reconciliation regressions pass. Presentation must show both item-level and workspace-level blockers |

No known unresolved instance of these four reviewed defects blocks this proposal. Passing tests are not proof of all possible behavior; any new reproducer stops implementation rather than authorizing a foundation edit.

## 5. Existing APIs and contracts to reuse

The following signatures were inspected in the actual workspace.

    createReconciliationPreview(
      source: ReconciliationSource,
      items: readonly StockItem[],
      proposals: readonly ProposedStockCorrection[] = []
    ): StockReconciliationPreview

    isReconciliationPreviewStale(
      preview: StockReconciliationPreview,
      source: ReconciliationSource,
      items: readonly StockItem[]
    ): boolean

The private inspectSource function is an implementation detail. It must not be exported, copied or called through a workaround.

| Existing file/API | Stage 3 use |
| --- | --- |
| src/stock/reconciliation.ts — the two functions above | Sole existing core quantity-comparison and hypothetical-correction implementation |
| src/stock/model.ts — ReconciliationSource, StockItem, StockPolicyManifest, ProposedStockCorrection, StockReconciliationPreview | Reuse existing typed contracts without adding fields to them |
| src/stock/model.ts — manifestFingerprint, stockItemMap, quantityUnits, validId, canonicalSource, immutableCopy, StockValidationError | Reuse validation, exact quantity policy checks, fingerprinting and detached outputs where needed |
| src/types.ts — StockTransfer, InventoryAdjustment, Batch, StockLevel | Type-only reuse for supplementary evidence; no schema changes |
| src/pages/DataBackup.tsx — currentSnapshot and getCurrentSnapshot | Existing read-only source for a proposed panel; retain current page props and backup behavior |
| src/persistence/snapshot.ts — BackupSnapshot type | Type-only use if needed; no new parse/normalize/save operation |
| src/stock/ledger.ts, movements.ts, selectors.ts | Frozen regression dependencies. Do not build a pretend ledger from legacy records to make selectors accept them |

ReconciliationSource contains item records, warehouse masters, stock levels and batches, plus workspaceId/revision. It does not contain reliable explicit unbatched positions, transit positions or complete restriction history.

StockReconciliationPreview already distinguishes comparisons/issues from proposedComparisons/proposalIssues. It includes unresolvedItemIds, unresolvedWorkspaceIssues, coverage, sourceRevision and sourceFingerprint. Its approvalImplemented and migrationReady are always false; migrationAssessment is not_assessed. These fields must not be overridden by a wrapper or UI.

A zero sum over an empty batch-record list means “zero quantity represented by supplied batch records,” not “verified zero batch stock.” An unbatchedQuantity of null remains unknown. Missing warehouse coverage must never be displayed as a verified zero.

## 6. Proposed architecture and behavior

### 6.1 Core analysis remains unchanged

Use createReconciliationPreview for all item/warehouse/batch comparisons and supported quantity proposals. Preserve original source findings even if a hypothetical proposal produces matching totals.

Do not pick the item total, warehouse total or batch total as automatically correct. The long-term ledger source of truth does not make inconsistent legacy records authoritative.

### 6.2 New supplementary review module

Proposed new file: src/stock/reconciliationReview.ts.

This module has one responsibility beyond the existing core: attach read-only evidence and freshness information for records outside ReconciliationSource, and combine that with the unchanged core preview.

Proposed new public functions, to be implemented only after approval:

- createReconciliationReview(source, policyManifest, evidence, proposals): builds a separate immutable review envelope.
- isReconciliationReviewStale(review, source, policyManifest, evidence, proposals): checks the complete relevant review input, delegating core staleness to isReconciliationPreviewStale.

These are new orchestration functions, not alternative names for core reconciliation. Proposed types stay in this new file; none are added to the frozen model.

Inputs:

- Existing ReconciliationSource.
- A caller-supplied StockPolicyManifest, or explicit absence while policies are unverified.
- Readonly transfers and adjustments, with absence distinguished from an explicitly supplied empty list.
- Existing ProposedStockCorrection records; default is no proposals.

Output:

- The unchanged core StockReconciliationPreview.
- Detached evidence rows with record type, record ID, source index, item/warehouse references, recorded quantity, disposition/status and warning codes.
- Supplemental unresolved item IDs and unattributable workspace warnings, separately identified from core findings.
- A canonical fingerprint of relevant evidence, policy identity/version/content and proposal content.
- Explicit limitations; no approval/apply token and no verified transit/quarantine quantity inferred from documents.

Supplemental rules:

1. A transit-status transfer is a recorded document quantity, not proof that dispatch was posted or that warehouse balances exclude it.
2. Pending/received/cancelled status alone does not prove complete stock posting. Retain records and flag material allocation/posting ambiguity.
3. An adjustment marked Quarantined is evidence requiring investigation. A negative adjustment of 15 does not establish a current quarantine position of 15 or prove physical stock should be increased by 15.
4. Do not sum adjustments into current stock, replay documents, subtract transit from warehouses, or infer batch allocations absent from the record schema.
5. Invalid or duplicate evidence IDs must remain individually visible by record index; never merge or discard them.
6. Missing item/warehouse ownership, invalid quantities/statuses and ambiguous locations are explicit evidence problems.
7. Unknown batch linkage is reported as allocation evidence unavailable; do not invent a missing batch ID when the legacy type has no such field.
8. A record with several restrictions has one source identity; reason tags may overlap but must not create additive stock totals.
9. No batch-status event, reversal, opening movement, projection overwrite or correction application is generated.

Any added quantity validation must reuse approved policy helpers. The module must not recalculate core item/warehouse/batch totals.

### 6.3 Unit policies and review identity

The existing live data model supplies unit labels but does not persist the new versioned policy manifest. Do not infer measurability, indivisibility or precision from labels such as kg, cones, pcs or meters.

Recommended UI boundary for approval:

- Accept a caller-supplied policy manifest in temporary review state, with explicit provenance. Validate its shape/content through the existing manifest API.
- If no verified policy is supplied, show raw recorded values and missing-policy findings. Do not calculate trusted corrections or silently use defaults.
- Loading a manifest is not permission to change a unit, approve a policy transition or convert quantities.
- Changing manifest identity/version/content invalidates any existing review. Base units remain immutable within a policy version.
- Use a session-scoped review workspace identity for the preview; do not claim it is a new persisted workspace ID or registered ledger.
- No policy or review-session state is written to storage.

The method of supplying policy data is a review decision in section 15, not an implemented feature.

### 6.4 Read-only presentation

Proposed component: src/components/StockReconciliationPreview.tsx.

Display:

- Recorded item, warehouse and batch quantities separately, with units.
- Exact source/record identities and the source revision.
- Core discrepancies plus supplemental evidence warnings.
- Raw recorded facts versus supported arithmetic versus unverified evidence.
- Unknown values as “Unknown / requires verification,” not blank, zero or an invented quantity.
- Original findings and candidate before/after values side by side.
- Candidate reason and evidence limitations.
- Original unresolved items, workspace problems and remaining hypothetical blockers.
- Stale-preview status and an explicit refresh action.
- “Preview only — no stock changed” and “Migration readiness not assessed.”

Candidate quantities may be entered only as explicit temporary review proposals for existing targets supported by the core API. No automatic proposal generation is planned. Reason text or an administrator's entry is not independently verified physical-count evidence.

There must be no Apply, Approve correction, Create opening stock, Activate, Repair automatically, Restore stock or Save inventory control.

The page entry remains in DataBackup's existing admin-only area. This does not grant correction authority or expand role permissions. Future correction approval for Admins and explicitly authorized inventory managers remains a separate task.

DataBackup already has currentSnapshot from its existing getCurrentSnapshot accessor. Feed a detached selection of that existing snapshot into the panel. Do not add polling, direct database/localStorage reads or calls to backup/merge/undo/reset handlers.

The new component must not receive those mutation callbacks. Existing DataBackup controls and behavior remain untouched.

### 6.5 Freshness

Persisted revision alone is insufficient because in-memory business data can change before autosave increments it.

- Keep the core source revision/content checks.
- Include supplementary transfers/adjustments, policy manifest and draft proposals in the review envelope's freshness check.
- Exclude unrelated volatile snapshot creation timestamps; opening a preview must not make itself stale merely because the accessor regenerated a timestamp.
- Treat changes to displayed relevant evidence as stale even when totals are unchanged.
- Never mutate an old preview to make it current. Generate a new detached review.
- A current fingerprint is not a security signature, approval token, storage transaction or evidence that another browser tab cannot change data.

## 7. Exact proposed file-change boundary

**None of these implementation changes is authorized by this planning document.**

| File | Proposed action | Exact responsibility |
| --- | --- | --- |
| src/stock/reconciliationReview.ts | Create | Supplementary evidence checks, review envelope, complete review freshness; call the existing core |
| src/components/StockReconciliationPreview.tsx | Create | Read-only findings, ephemeral candidate editing and explicit unknown/stale states |
| tests/stockReconciliationReview.test.ts | Create | Six-item findings, supplementary evidence, missing refs, unresolved mappings and read-only behavior |
| tests/stockReconciliationPreview.test.ts | Create | Existing core proposal/staleness contracts under additional coordinated and boundary scenarios |
| tests/stockReconciliationView.test.ts | Create | Pure/static presentation contracts, escaping, unknown/stale labels and absence of write actions |
| src/pages/DataBackup.tsx | Modify narrowly | Import/mount the read-only panel using the existing snapshot and page gate; no prop or backup-handler changes |
| src/locales.ts | Modify narrowly | Add only the new reconciliation labels in both existing languages, preserving key parity |

Proposed full-stage boundary: **five new files, two narrowly modified files, zero deletions**. No extra fixture file, config change, package installation, production alias or exported core helper is needed.

The first approval checkpoint may authorize only the first module and its two analysis/preview test files. UI work must then remain pending explicit authorization; that subset alone must not be reported as complete Stage 3.

All 12 Stage 1/2 files and all 45 existing test files remain frozen. Also excluded from modification: package manifests/lockfiles, scripts/config, src/App.tsx, src/types.ts, src/constants.ts, src/rules/stock.ts, permissions rules, useInventoryStore, persistence files and saved state. If an implementation requires any other path, stop and request a revised boundary before editing.

## 8. Baseline six-item evidence and example preview

These are **seed-source observations**, not a read of the user's browser's persisted stock. They are supported by src/constants.ts and the existing buildDefaultStockLevels 60/40 initialization rule. A test must use independently written expected values, not call that default builder to manufacture missing balances.

| Item ID/name | Unit | Item quantity | wh-1 / wh-2 recorded balances | Batch allocation wh-1 / wh-2 | Expected interpretation |
| --- | --- | ---: | --- | --- | --- |
| 1 Fabric (Cotton) | kg | 500 | 300 / 200 | 350 / 150 | Warehouse/batch coverage disagreement at both locations despite matching global totals |
| 2 Thread (Polyester) | cones | 80 | 48 / 32 | 30 / 50 | Location coverage disagreement; expiry does not remove physical quantity |
| 3 Buttons (Standard) | pcs | 2000 | 1200 / 800 | 1200 / 800 | Quantity coverage matches; historical scrap evidence still does not prove migration readiness |
| 4 Golden Zari Lace | meters | 450 | 270 / 180 | No batch records | Batch/unbatched coverage unknown; transfer TRF-002 records 100 in transit, posting/allocation unresolved |
| 5 Heavy Denim Roll (14oz) | meters | 120 | 72 / 48 | No batch records | No basis to infer unbatched quantities |
| 6 Premium Nickel Rivets | pcs | 8000 | 4800 / 3200 | No batch records | No basis to invent missing batches |

ADJ-001 records item 1, wh-1, quantity -15, disposition Quarantined. Display that exact historical claim; the current physical quarantine quantity remains unknown. TRF-001 records a received cotton transfer of 50; do not post it again or use it automatically to “explain away” the mismatch.

Illustrative preview, not a recommended correction:

| Target | Recorded before | User-supplied candidate after | Delta | Status |
| --- | ---: | ---: | ---: | --- |
| Cotton / wh-1 | 300 kg | 350 kg | +50 kg | Hypothetical only; requires actual supporting evidence |
| Cotton / wh-2 | 200 kg | 150 kg | -50 kg | Hypothetical only; requires actual supporting evidence |
| Cotton / item total | 500 kg | 500 kg | 0 kg | Arithmetic agreement only |
| Cotton quarantine position | Unknown | Unknown | Unknown | ADJ-001 does not establish the current position |

The two warehouse candidates would align recorded quantities with batch coverage, but batch records are not automatically more reliable than warehouse records. Original discrepancies remain visible; quarantine/posting evidence remains unresolved. No candidate is generated merely because this table is mathematically plausible.

For an absent/ambiguous target, current quantity and delta remain unknown. Do not create the target, assume zero, or apply a partial subset of proposals to live records.

## 9. Dependencies and implementation sequence

### 9.1 Dependencies

- Stage 1 supplies the frozen core, exact quantity validation, immutable outputs and policy contracts.
- Stage 2 supplies validated replay/projection/checkpoint behavior and 64 frozen regression cases.
- No stored ledger is required to analyze legacy records. Legacy documents must not be replayed into a new ledger.
- DataBackup's existing snapshot interface is sufficient for a read-only source; no App prop, startup or persistence changes are proposed.
- P0 Issue 4 owns durable save/backup/autosave coordination. Stage 3 provides no guarantee about storage atomicity or cross-tab freshness.
- P0 Issue 5 owns identity repair and snapshot recovery. Stage 3 identifies ambiguous identities but never repairs or remaps them.
- P0 Issue 6 owns billing/payment posting. Historical billing documents remain evidence, not movement input.
- Reconciliation approval, opening balances, migration and activation require later explicit authorization. Their original stage numbers are not reconstructed here.

### 9.2 Small, testable steps after approval

1. **Re-establish baseline.** Recompute all protected hashes and the full current manifest; run all 511 tests with no skips. Stop on any mismatch or failure.
2. **Lock fixtures and expected findings.** Add analysis/preview tests for the six items and malformed/ambiguous inputs. Existing core functions are called directly; existing tests remain untouched.
3. **Implement only missing evidence handling.** Add the new review module and supplemental tests. Preserve core output unchanged. Test transit and quarantine as document evidence with unknown posting, not stock positions.
4. **Verify proposals and freshness.** Test coordinated hypothetical proposals, unknown before-values, policy changes, evidence-only changes, same-revision edits and nonmutation. Stop if a frozen-core defect is found.
5. **Review the pure increment.** Present its results before UI work if approval was limited to this subset. Do not claim full-stage completion.
6. **Implement the read-only component after its gate.** Use temporary UI state, explicit policy input, clear distinctions between facts and hypotheses, and no writer callbacks.
7. **Insert the DataBackup panel and localized labels.** Preserve the current role gate, props, backup import/export, merge, undo and reset behavior. Do not reroute existing handlers.
8. **Verify the full permitted increment.** Run all tests, strict/project TypeScript, lint/date/alert audits, in-memory production build, both bundle checks, lock check and exact file inventory.
9. **Submit review and stop.** Report examples, counts, hashes, limitations and all actual failures. Stage 4 requires separate approval.

## 10. Business-rule preservation requirements

- InventoryItem.currentStock and StockLevel.quantity are intended to describe physical on-hand stock, but inconsistent legacy values are recorded claims, not automatically verified truth.
- Batch balances represent physical allocations; expired and restricted goods remain in physical totals.
- Available/executable stock is not reconstructed by subtracting guessed restrictions from legacy totals.
- Unknown expiry blocks normal sales; unknown manufacturing dates can block executable FIFO. Stage 3 must not weaken either rule.
- Preserve immediate sales-order deduction, explicit warehouse selection, eligible batch-first manufacture-date FIFO and unbatched allocation afterward.
- Keep transit separate from warehouse on-hand; do not double-count or subtract it without verified movement evidence.
- Count overlapping restrictions as a union when trusted positions exist; legacy evidence tags do not establish those positions.
- Preserve immutable committed movements, linked correction semantics, historical batch identity and validated-context boundaries.
- No recall-release workflow or automatic conversion between units.
- Never choose a default warehouse, default date, default zero, batch ownership, quantity precision or opening balance to make a preview look complete.
- Historical sales, purchases, production, transfer and adjustment records are never modified, deleted, recreated as movements or treated as automatically posted.
- ApprovalImplemented remains false; migrationReady remains false; migrationAssessment remains not_assessed.
- Correction approval is reserved for Admins and explicitly authorized inventory managers in a future authorized workflow. This stage implements no such authority.

## 11. Test requirements

All new cases are additive; all 511 existing tests and their assertions remain unchanged.

| Category | Cases | Independent expected result |
| --- | --- | --- |
| Positive/core | Six-item fixture; aligned quantities; multiple warehouses; exact decimals | Hand-calculated per-item/location totals and known discrepancy codes |
| Positive/proposals | Coordinated existing-target candidates with reasons | Exact before/after/delta values and separate original versus hypothetical findings |
| Positive/evidence | Transit/received/pending/cancelled documents; quarantine/scrap/return dispositions | Raw claims retained, posting uncertainty shown, no stock delta inferred |
| Negative/references | Missing items/warehouses; duplicate IDs; duplicate balance rows; conflicting batch ownership; invalid evidence locations | Every affected item or workspace problem remains visible; no merge, discard or reparenting |
| Negative/proposals | Wrong owner/location; duplicate targets; missing target; unknown item; unit mismatch; invalid precision/quantity; missing reason | Core rejection or explicit blocked preview preserved; no automatic target creation |
| Boundary/unknown | Empty collections, absent evidence, zero quantity, null unknowns, missing policies, incomplete dates | Empty is not proof of completeness; unknown remains unknown; no guessed quantity |
| Boundary/numeric | Whole/decimal policies, safe precision limits, nonfinite/negative inappropriate quantities | Existing exact validation reused; no rounding/clamping |
| Restrictions | Expired and recalled batches; quarantine evidence; overlapping tags | Physical records retained; restricted or ambiguous positions never made available |
| Staleness | Workspace/revision/content changes; same-revision edits; manifest version/content changes; transfer/adjustment-only edits; changed proposals | Old review invalidated; unchanged relevant inputs remain current; no “repair” of old fingerprints |
| No mutation | Deep-frozen caller input; repeat calls; caller mutation after return; rejected candidates | Inputs unchanged/unfrozen by callees; outputs detached/frozen; deterministic results |
| No persistence | Tripwire IndexedDB/localStorage/write APIs during pure calls; writer-free component props; no movement constructors/imports in review module | No persistence calls or movement creation on exercised paths; original history unchanged |
| UI/static | Unknown, unresolved, stale, blocked and hypothetical states; escaped user text; both languages | All required distinctions visible, no write/approve controls, no raw HTML injection |
| UI/integration | Opening/refreshing/drafting preview; source changes while open; current role gate; existing backup actions | No reconciliation write, invalidated stale display, existing backup workflows preserved |

New test-file responsibilities:

- stockReconciliationReview.test.ts: source fixtures, core comparison integration, supplemental evidence and read-only invariants.
- stockReconciliationPreview.test.ts: coordinated proposals, source/policy/evidence staleness and safe failures.
- stockReconciliationView.test.ts: static rendering with existing React/ReactDOM server APIs, rendering states, escaping and presentation contracts.

Do not calculate an expected result with the same function being tested. Do not make tests pass by changing original fixtures, deleting assertions, skipping failures or stubbing away the behavior under examination.

Static/server rendering does not prove click, keyboard, focus, browser persistence or concurrent-writer behavior. Browser interaction verification is a separate required UI acceptance activity; use an isolated in-memory fixture harness or approved disposable test context, never the user's real saved inventory. No browser-testing dependency installation is authorized. If an adequate safe harness is unavailable within the approved boundary, report the gap and obtain separate approval rather than claiming UI acceptance.

## 12. Independent verification procedure

### 12.1 Before implementation

- Verify Appendix A against approved values, not newly generated expectations.
- Compare current project bytes to the planning inventory; investigate drift rather than silently redefining the baseline.
- Run the unchanged 511-test suite with the existing cache-disabled method.
- Confirm the exact approved subset of the seven-path boundary.
- Stop if hashes/tests differ or if required policy/UI decisions remain unresolved.

### 12.2 During implementation

Run focused new tests after each small addition. Preserve a minimal failing test and stop immediately if a possible defect appears in a frozen Stage 1/2 function. Do not alter those files under a Stage 3 approval.

Use storage tripwires and test snapshots for the pure paths. Compare exact input/history content before and after both successful and failing previews. Review imports and component props to ensure the review module cannot call writers.

### 12.3 Final required checks

1. Each new test file.
2. All seven existing Stage 1/2 stock test files: 171 tests at this baseline.
3. Full suite: all 511 original tests plus the actual new test count; no skip/only/todo/fails workarounds.
4. Strict TypeScript on the stock foundation, new pure module, new component and all stock tests, using no emit. Resolve existing aliases through an in-memory TypeScript configuration if needed; do not edit tsconfig.
5. Configured whole-project TypeScript with:
       node node_modules/typescript/bin/tsc --noEmit --incremental false
6. Existing lint command, which includes date and alert audits:
       npm run lint
7. Existing Vite configuration loaded through its established programmatic method, production mode, build.write=false and emptyOutDir=false.
8. Scan each freshly generated in-memory output with the existing scanContentForSecrets export. Report scanned count and findings.
9. Existing lockfile and bundle commands:
       npm run check:lock
       npm run check:bundle
   The second command scans existing dist; report it separately from the fresh in-memory output scan.
10. Browser/manual UI acceptance if the UI subset was authorized, with explicit limitations and storage isolation.
11. Full SHA-256 comparison: the 15 protected files must remain identical; all other existing files except the specifically approved DataBackup/locales changes must remain identical.
12. New/deleted inventory comparison: only authorized new files, zero deletions, no generated caches/build outputs in the project.
13. Confirm no changes to saved stock, committed history, permissions, persistence, migrations or live stock handlers.
14. Submit actual commands/methods, exit results, test counts, warnings and final recommendation.

Do not run ordinary build-mode TypeScript or output-writing Vite commands merely for convenience. Their generated files would exceed the intended change boundary.

## 13. Risks, limitations and rollback

| Risk | Mitigation / stop condition |
| --- | --- |
| Core preview mistaken for an approved repair | Persistent preview-only wording; no apply API/button; preserve original unresolved findings |
| Historical transfer/adjustment status mistaken for current stock | Separate recorded document quantities from verified positions; current quantities remain unknown |
| Missing versioned policies in live model | Explicit policy input or unresolved policy state; no inferred defaults or conversion |
| Same-revision unsaved edits | Core content fingerprint plus supplementary evidence/policy/proposal freshness |
| UI entry causes unexpected existing persistence behavior | Reuse already supplied snapshot, no additional storage access, no writer props; exercise safe interaction tests |
| New tests expose a frozen-core problem | Stop, preserve reproducer, request separate remediation approval |
| Large inconsistent data causes slow preview | Bounded tests, on-demand review; no speculative checkpoint/performance rewrite |
| Review fingerprints treated as security | Label as freshness evidence only; no authorization or tamper-proof guarantee |
| Inadequate browser coverage | Report explicitly; do not substitute passing SSR tests for browser verification |
| Backup page regressions | Limit edits to panel mounting and new labels; preserve existing handlers/gates and run existing backup/permissions tests |

**Rollback procedure for a future authorized implementation:** Before editing, retain the exact pre-change content of the two authorized existing files outside the project under an approved review-artifact scope. If rollback is separately requested, restore only those reviewed UI/localization hunks and remove only the newly created Stage 3 files that still match the implementation's recorded hashes. Never overwrite later user edits. Recheck all protected hashes and run the original 511 tests. No database rollback is needed because this stage has no data writes or migration. Do not use reset/clearSavedData, undoMerge or a Git operation as a code rollback mechanism.

During this planning task there is nothing to roll back in the project.

## 14. Acceptance criteria and exclusions

Stage 3 may be proposed for acceptance only when:

- The approved scope and policy/UI decisions are explicit.
- All four reconstructed core responsibilities are met.
- Recorded facts, derived comparisons, hypotheses and unknowns remain distinguishable.
- Supplementary ambiguity detection preserves every relevant source record.
- Original and hypothetical comparisons are separately visible.
- All frozen contracts, protected hashes and existing tests remain intact.
- All required new tests and project checks pass; UI acceptance limitations are resolved or explicitly accepted by the user.
- No quantity, warehouse, batch, allocation, historical document or committed movement has changed.
- No approval/application, opening movements, migration, storage behavior or ledger activation was introduced.
- The completion report is reviewed and accepted by the user.

Excluded:

- Any Stage 4 implementation.
- Rewriting approved stock modules or adding a second quantity engine.
- Live sales, purchase, production, transfer, recall, adjustment, billing or payment integration.
- Reservations or dispatch-based sales deductions.
- Opening stock, migrations, corrections applied to records, or reconciliation approval.
- Autosave coordination, IndexedDB schema/transaction changes, persistent draft storage, recovery/merge changes.
- Permission redesign, new manager access to an admin-only page, or claims of trusted server authorization.
- Historical unit conversion, recall release, batch metadata corrections or ID repair.
- GitHub access, commits, pushes, merges or branch operations.

A pure-analysis subset can be accepted as a checkpoint, but cannot silently stand in for the full proposed read-only presentation deliverable.

## 15. Decisions to approve before implementation

1. **File boundary:** five new files and the two narrow DataBackup/locales edits listed in section 7, or an explicitly smaller first checkpoint.
2. **Read-only entry:** retain DataBackup's existing admin-only access; no permission expansion.
3. **Policy input:** allow a caller-supplied manifest in temporary review state, or specify another already verified source. No automatically inferred policy.
4. **Candidate entry:** allow temporary explicit quantity proposals and reasons for supported existing targets; no automatically generated corrections.
5. **Browser verification:** approve a safe isolated verification route if existing capabilities cannot exercise the panel without additional files/dependencies.

These decisions do not authorize stock correction. The plan is ready for review, not execution.

## 16. Completion report required after a future implementation

Report exact created/modified/deleted paths; purpose of every change; implemented checks; a real executed preview example with unknowns; added tests and unchanged baseline tests; actual test/type/lint/build/bundle/lock results; before/after hashes; browser evidence and limitations; confirmation of no inventory/history/persistence changes; unresolved issues; and acceptance recommendation.

Stop after that report. Do not begin Stage 4.

## Appendix A — Approved protected hashes

The following approved SHA-256 values were compared to current file bytes during this planning run. All 15 matched. “Protected” includes the 12 Stage 1/2 files and the three Issue 1 files.

| File | Approved SHA-256 / current matching SHA-256 |
| --- | --- |
| src/stock/model.ts | acfd6a040007b1ccf2fda7417d07b138c7f6f5540191b07755027b5897035125 |
| src/stock/ledger.ts | 37dda5207f0e4246be5321c327b0d1dd29bc15b8af70d84db2128ade9ecae1bb |
| src/stock/selectors.ts | d668eb6b4fe93b0d4b559d9494b38be3e29e8c09661a2d7c03e77aab2c789d1b |
| src/stock/movements.ts | 082d9cc6425947183eeeff83ab97f20116c4a16440644c1e3684c2102dfaf5d1 |
| src/stock/reconciliation.ts | bca2857e14b88f2a4f15483f7c3aa6d3747ffa50a015acb46c1013ccd6812cd6 |
| tests/stockLedger.test.ts | 9acf80fe07829923f5242a2033084267c92710e380b543e7b63985cd4513efed |
| tests/stockSelectors.test.ts | 2febef7dd807f883bedeacc833b24073e9201b495dccb09dc7e5dc2d569b70fa |
| tests/stockMovements.test.ts | f7645a01fe53814e541bda6cb98ac7b14f70410cb57a37b69dcbd2c20b8c7d80 |
| tests/stockReconciliation.test.ts | aecb71bab614f11e03ac4c8b6b4472ada5e837dee85023a943f16cb69d69dfe4 |
| tests/stockReplayInvariants.test.ts | 26b7b93431b2ec36e5201a4a1cf07ee27c313f7c07887ce2c923f85a4c7f035f |
| tests/stockProjectionInvariants.test.ts | f0f91549f23786328339e30e4b873c43b5fcdea06557d4f81fd78b34e1a5e55f |
| tests/stockCheckpointInvariants.test.ts | 4b09e68da02369f3b04c2ffdf73927bb440eb156756ec5cde20b897dff244b9d |
| package-lock.json | 702c549a38be2f9a3dddd585e7f1feb0d990e2dbcd988c4d0b57e6fdb8dd902c |
| scripts/check-lockfile.mjs | 720e9fc78bd34be6fbabc23bb5ee064798d99c49567ce0811d596ce279f44f48 |
| tests/lockfileCheck.test.ts | 91c3b324239e8c379442843215adf791543aa7c4544313f6e5ce77f9e29c5a39 |

## Appendix B — All existing tests are frozen

All 45 existing test files must remain unchanged. They jointly contain the current 511 passing cases. Their hashes are in Appendix C.

- src/rules/__tests__/clockInjection.test.ts
- src/rules/__tests__/ewayBillRules.test.ts
- src/rules/__tests__/i18nParity.test.ts
- src/rules/__tests__/manualExamples.test.ts
- src/rules/__tests__/scenarios.test.ts
- tests/acceptance.test.ts
- tests/actionGate.test.ts
- tests/alertAudit.test.ts
- tests/barcodeGeneration.test.ts
- tests/barcodeScanner.test.ts
- tests/batchAcceptance.test.ts
- tests/batchImportValidation.test.ts
- tests/bulkImport.test.ts
- tests/bulkImportValidation.test.ts
- tests/bundleSecrets.test.ts
- tests/dateAudit.test.ts
- tests/derived.test.ts
- tests/einvoice.test.ts
- tests/ewayBill.test.ts
- tests/gstRates.test.ts
- tests/gstinAndNic.test.ts
- tests/lazyWithRetry.test.ts
- tests/lockfileCheck.test.ts
- tests/mergePlan.test.ts
- tests/notification.test.ts
- tests/paymentReminder.test.ts
- tests/permissionsMatrix.test.ts
- tests/printElement.test.ts
- tests/relativeSeedData.test.ts
- tests/reorderPo.test.ts
- tests/roleEnforcement.test.ts
- tests/sampleFile.test.ts
- tests/scanParsing.test.ts
- tests/snapshot.test.ts
- tests/snapshotStorage.test.ts
- tests/stockCheckpointInvariants.test.ts
- tests/stockLedger.test.ts
- tests/stockMovements.test.ts
- tests/stockProjectionInvariants.test.ts
- tests/stockReconciliation.test.ts
- tests/stockReplayInvariants.test.ts
- tests/stockSelectors.test.ts
- tests/toastSystem.test.ts
- tests/wedgeBuffer.test.ts
- tests/wordingAudit.test.ts

## Appendix C — Current full project preservation manifest

This is a fresh 241-file snapshot collected during planning, excluding installed node_modules. It protects current project bytes for subsequent review. Only the 15 hashes in Appendix A are independently compared here with explicitly recorded approved historical hashes; this appendix does not retroactively certify historical hashes for other files. A separately approved implementation may change only its explicit boundary. Generated dist and cache files are included so accidental writes are detectable.

```json
{
  ".gitignore": "c0069249e2fb5d37b45d6d7f7d468803df266a87983916eb1de48af394960d02",
  "index.html": "f881b16a4dbb1000441e64f095b6503f3873a0936af75862ea95c0590d061297",
  "components.json": "156858e2da20785ac0f1853580c7e34d5b8496f519e8839d2176e85947d4f779",
  "vercel.json": "0ecff71cc2ad5da02ba9cdae5333431044f59c4b7f9376e50356e856fec2e20a",
  "DOCS.md": "d03d8f5e5dc4aa0631f6679e11d76d604f4bfa85ee9186b3e1fbe5935ca0012a",
  "vitest.config.ts": "60939bb5e8c671a73467d3d50d76aec61b64c54ceeb2672749917a74310d6b9f",
  "vite.config.ts": "4b09bb8d796cce40a12c16412c79651003c37bb80a937e9ebecc8e80e019ec08",
  "metadata.json": "10a96e53d15c70df91644a3d46e261047aa39c3f544ba4b42b992a5f8506b556",
  "package.json": "7b0135c18a19b34ee3ea3c3baf07c0ee3a19826300f4b8952253293a9f29e7fd",
  "tsconfig.tsbuildinfo": "c246d6105734fbe6f121aa852c4244b4ff175e547a7e4b3314d4f48dab8a2496",
  "eslint.config.js": "83d8d5817fdd8ac36714e41d3043bdea0951997b671566ddff447ecd9470774e",
  "package-lock.json": "702c549a38be2f9a3dddd585e7f1feb0d990e2dbcd988c4d0b57e6fdb8dd902c",
  "README.md": "a27bc04df2a12bfa2c5d887e591f5df28253bdd8d5550b5f4b58930a8d7df4ce",
  "tsconfig.json": "e93e15c3794e43a117964ea191ae985cbedea70c41d3d82b2e20aa8d07374fe4",
  "bun.lock": "c29a3c25522f0333c95ae6286d34ab02aaf64dc058038e30af9244dd79b71662",
  ".github/workflows/ci.yml": "7b8c135aeee4133bb2c07c893bc3ec410244b7c9cec7b123dc3ba743da2012bf",
  "components/ui/alert.tsx": "d883a841c7f78d33447334a9ee1e5536e89a24d4b197327b9c5ff27bc7a088f0",
  "components/ui/button.tsx": "779f35d9e53834648ff2fb95d1791b462de3ef3cc66d4ee345d3a477fe23517a",
  "components/ui/dialog.tsx": "227c168916e615b00a5dd24a22acebdb82ef6250f37ad38e30b8e301340d158b",
  "components/ui/label.tsx": "fc58859ab5ee622b2fe853a6501a0ed8008d022ab34a4f0bf98bb7324c5b3619",
  "components/ui/card.tsx": "a41b4d3d618416128d0093af2575048a2de8ef25c0926bcea4f19a24a59de476",
  "components/ui/separator.tsx": "75085bd84ff6965e4a356c53a4689799cabf65caa93c0bba064d5a0c6fa78f13",
  "components/ui/tabs.tsx": "8bf9ee3935ab86c268a2a71cb5b4b67d3d5587ca9f2e0bf25f37ffdb1980434c",
  "components/ui/input.tsx": "57e65bcf979a4ebd4843a42e8ff30706c0140f05b8489100d33215128f6b0d4e",
  "components/ui/badge.tsx": "968b0403af74a785c9408ca69a677235e49d0c80b2c27fb9858ad421a8778c7d",
  "components/ui/table.tsx": "4e0d5b9f374a6dace8185d510be592c9194b67829d510c466fa8528cc1ee41df",
  "dist/index.html": "84089a28518612c2540cf5001fc6e6ae14bb2377608cc4f13e385530b1d621e2",
  "dist/assets/circle-check-big-RVSeeXIC.js": "644852cff38b5b814715b83fe737a275a380e7cb76de42d8f23e715c90f5dbb9",
  "dist/assets/AuditLogs-CS-4bv4q.js": "b98e43a6950481092f6eee5a31f7067f3c742602c11555159d102aa38c00c03e",
  "dist/assets/vendor-charts-aCTrguwX.js": "eebb9df44fc462a659a3147e14243f9797f5235325744a6e6ea62d8a3fa777b3",
  "dist/assets/Adjustments-o0jygrFb.js": "2308a0b0d003efa1f7155aee19ae18f8d5159d1360bc52c9d7aff89fe42d56bb",
  "dist/assets/vendor-zxing-BMKYUNi1.js": "41e6de2b29f15ecacae494ca9dbf7ebcc5bede46d0ef5789c9002274babcb91d",
  "dist/assets/vendor-react-EE0HwDJV.js": "ec71891a95531c89bb619726e1cd99570b512af70ab8505e1ff53b927548cc50",
  "dist/assets/trending-up-CCZo6uJC.js": "da385a5091d3bb91d0bec58d822a16463d6f210ef9bec91c1df28a42765dbc2f",
  "dist/assets/file-down-bGO1OSPz.js": "e1eb9d9075153cace7661aa00fd108b27155cf03dabc4b0b933070ca2c17d05c",
  "dist/assets/refresh-cw-V_yqFGUW.js": "429a535cf51ba706b295ee53602b0a45c13d5195381702165b07eb5f72bb9c03",
  "dist/assets/printElement-Bvw_FNlH.js": "46868aa62ca27b4ea9fd15ef067c33947a3b15e936694279a4c4499a8d09ff87",
  "dist/assets/Planning-By_itE2b.js": "2870578f53feba564564c60f0a792fc184902173f8bd4de411c9c370c932225e",
  "dist/assets/Purchase-x4_vz4nf.js": "5b1f6a699693aabc20371a0b1fadeeee6a54502efa37ecb250d887578ecbe41d",
  "dist/assets/map-pin-CNDKAGHo.js": "b7cc28f741ddc9a4bceabf2313e0631eab79cc4dbbf7296af614394647a02318",
  "dist/assets/trending-down-DVTDR-KS.js": "992c117f14b5a44a1aa7da714e905003ab038c18aea3c2f19929aaf4491f8eb2",
  "dist/assets/EwayBillPanel-CGXtiaLu.js": "27df15bfd135fdf6ce8638d26bc1bedd1f9ad66c0589b4ca2380392991234499",
  "dist/assets/Analytics-DvuF9kgj.js": "61898a3635884dad06fe6f583fb84b67aa78b42751fa04040952cb68f27a8d5f",
  "dist/assets/Dashboard-odvnoelB.js": "745f199cccfbd1063b546907cec0b4f359ebf1e4760471caa0fe8001e821247d",
  "dist/assets/card-BH9FpfCv.js": "bc77efd50be3f56dd0db6a811b87a1085346c2a0eb0867ceef9dd8dc23816373",
  "dist/assets/BranchSync-p8HPbI8j.js": "b9efeaf9c9b1b03083d6ec2e40eb0179d7707387964cd52cc5eb9feb2e5815be",
  "dist/assets/expiry-om7PE73M.js": "68f0822727d0cd1e7559348203eb39c696d00c4c2f2e4422bce703a586cbd193",
  "dist/assets/shopping-bag-tatJTYvi.js": "dcdabd1130206654262d48e78ed9e08503a5e68866bf6775a900c2a638c638c8",
  "dist/assets/qr-code-DCdiBLjX.js": "231299f8418a2ae923b238f9dcf4aef40d4d835a36bf6e01e9627f1ffb0db4a8",
  "dist/assets/cloud-upload-BVysC4hS.js": "26ce06dc81e9db55d1642b70a929cf2a9a016b6dba79be7c72616adc3bf58da9",
  "dist/assets/arrow-up-right-ZbDilymo.js": "300d5b4b1eb4e094410ededf7a5471f14ab665b162ff815325dca23cf2ef90c9",
  "dist/assets/lock-zjNr31za.js": "beb3fb3128eea00ddcbda3286a8553853e104e098236e667d86ca2a1d7a1e171",
  "dist/assets/Warehouses-DXn1iyKR.js": "08dc5dd1a762b75654ff786fa71cda65d6419cc857b0f01ec2367e1bcbb3bea4",
  "dist/assets/jspdf.es.min-BlK4_i0P.js": "b6f57a63ba32e078c0f908eb2e3eade3d34442ead791f264bab15dd5edc50e05",
  "dist/assets/Sales-CQvCx1mO.js": "2d78f6ffe4dacbeed172e31d5b54c82fd9492ed51efbcb4504772325458192a5",
  "dist/assets/download-DT8raMFk.js": "3dc42dade4675875390a8241a69400afc35854e3d70a376a463f9da53099607c",
  "dist/assets/StatCard-O7Qq_ikA.js": "ee831187a6fc9c537236f48601c1e1d80e861a8b3921eb59d1db24b70fe9c214",
  "dist/assets/ItemMaster-DkdTfq0G.js": "22befacc769ede317dd2f17f5f11f81d403bd5c0f07881a8f0972799ee556609",
  "dist/assets/separator-P5v2K8tX.js": "b2d82c8e1e6b5cc39267797ccf2d1788fe8b0f5d41f1c2cfc4decb2e0b3a7ac3",
  "dist/assets/Staff-UHseYtOi.js": "0722f6bab144ae3c32e20966a02a3713ccba46760a6837f2074d1ea8e9c307fc",
  "dist/assets/DeadStock-C4Xdbdxz.js": "8cc202ad8505d7f73a939067b61508f74389ef911920b7857826e371af2593c5",
  "dist/assets/rotate-ccw-iy5KPiyd.js": "10eacf22ca1a1a90c97d219b425b45bccf32d06f31587e9e83521b916b21891a",
  "dist/assets/file-spreadsheet-LxO7dhio.js": "66084993f446a04eeb47497537c7f59c86e4cb574fed1b4ec926f1fc9933cc9b",
  "dist/assets/html2canvas.esm-QH1iLAAe.js": "061c08e50c0dc57b8d5e6531f0b8237a52a68b233260d49ab2f2c2906ad112c4",
  "dist/assets/mail-CDR_vr3w.js": "dde15280f032d362578d73c6a976dd42c173919a720ce1baf1d228e36ed37f4c",
  "dist/assets/AddItemDialog-B0DAAl3f.js": "a192f8734a99c6021655bb3a6969758ba1b9d75604ad359b70be3d335ad4e809",
  "dist/assets/vendor-spreadsheets-F6nn4PUr.js": "293f888740503c40b03beae8fb7b5a752afc90f43f9611d9f0468fb9ebd176b5",
  "dist/assets/search-D1OmHp7r.js": "37a214d834a9432cc0f20a277adeca8efb06b18370f256a07092a378b3c3b850",
  "dist/assets/ViewInvoiceDialog-zx_x9uZV.js": "c8f4cef38fb33cb89eeafc62a3ecac072c9871bcb47de66660754aef643bc833",
  "dist/assets/chevron-right-CKfg1o-3.js": "3f0cb2cb44c2297035313e02d2b39460eb65a79e63341360902d780dd87078fb",
  "dist/assets/index-h3SqQOW_.css": "2f59be6c21e3d977319a96978bd6cb8ffa73f1cfa6b7b0f192604e917ae15cf0",
  "dist/assets/SelfTest-CEREnowy.js": "b07d743e03427da3c53ed22268c40682d00ece8a7321423151a184c3d72694ac",
  "dist/assets/table-DdmaQ3hK.js": "bf361211028550a0029e11bd7984004d2fdb74e948d4f64d06ae4fb8a2fd9440",
  "dist/assets/index.es-7Rul8PGk.js": "43263e57e100115fd477bcd28de7fe3b81202cb3a472abf63d88e60c9301a667",
  "dist/assets/purify.es-BKvm9NlY.js": "24e7f3c2678c36a7cf3e13d3bdc5a889852602a01256f9fa7ca39844faeaf128",
  "dist/assets/Consumption-UqCHbtqQ.js": "03412fa8f0a0fc22c471387d74b6250c3bf1c7a058686f3753e487fc548d6801",
  "dist/assets/circle-x-BH0ZDjsn.js": "4f4264bdc737c860e74e7d0e568c77cd7bf98d7f067eb59b9010a1f463d36427",
  "dist/assets/activity-B3lq8k8X.js": "486f6634811a798e3afaf591f18b837b64e5665d0dbef586ffac8c31884f4ce2",
  "dist/assets/DataBackup-C2_uSncx.js": "8c01a898860d49645515eef6fb3cd9692743c756d674cac2160d5509dd7fb2a8",
  "dist/assets/index-CcVYhWmV.js": "2a77a7c4c9841332b88917d1ab2ba5287534015bfc960f9b439676f387d0e5e7",
  "dist/assets/vendor-motion-CksWngRu.js": "44d406faa94c6a81c813ddf1bdbb7caaed88cf1942f3f1669995d8d2a5c4f36d",
  "dist/assets/Batches-Bd7bSFhU.js": "f9c3330d53b45ac13f422f300bcf0b2bd997fcafdf3ca795dad4d5bf0de48934",
  "dist/assets/Billing-CEle8ezi.js": "39265aeffb6ca4377919c8f517cf420b42186aa82fe575ddb70b0de458419d9b",
  "dist/assets/sparkles-D5tD5E1Z.js": "77a841d6cd7d581dab7a128efe3db399e945e065809ec2550c8ca7e465ab52a3",
  "dist/assets/arrow-right-BJoik24a.js": "1e68b925dcfb051bdf1aa31a181225eed5bc85593b4a7c9c68cd1c5bff746ca5",
  "dist/assets/jspdf.plugin.autotable-C84yQAbb.js": "e03d5f6ebe35a0c176fd9c77179d9681975b5c1ca94abf68b957ed9f9b200d16",
  "docs/r1-checklist.md": "3ef7bbeb339cc3bd247c6cbc48dc084cec353301843962f7b49c1e868e31c76c",
  "docs/existing-features-audit.md": "35c8cb1b49ff1b7ca895e9844affbdcf3fb86ab8dceb4c091b36c5c3b652e2b4",
  "docs/print-checklist.md": "d4b9cc4e0cf08d07635513ca2ca8ffb762c5b513ec29fdd23284ab5c0cdabe13",
  "docs/time-dependent-audit.md": "1121ad051c29c91fdaf5056c8be33c1da58bd784d37df21d0043c3d7ba248ec7",
  "docs/ewaybill.md": "087d76442390717d2e29aad8b4d7a8cfa9b4857ce01600dca434ffc6b9cdda09",
  "docs/manual-vs-app.md": "09706260789188324c4a0b51724aaa5053f246b0cc47f449cebebea9c40facb9",
  "docs/permissions-audit.md": "f4ef9c1bc65c32f882bd7151e6dab86070f00e4be55d125d563257eb644c8c34",
  "lib/utils.ts": "7c8c3dfc0cdd370d44932828eb067ef771c8fe7996693221d5d4b90af6d54f2d",
  "scripts/check-lockfile.mjs": "720e9fc78bd34be6fbabc23bb5ee064798d99c49567ce0811d596ce279f44f48",
  "scripts/check-no-literal-dates.mjs": "76dd57b2e8836d8d1bcc86ce18dbc2a6984f46869adff055bc81b3ed79254837",
  "scripts/check-no-alerts.mjs": "f798db4c625475a3857e3454e592e0d29f33600d87d9596e791760b89850210b",
  "scripts/check-bundle-secrets.mjs": "2af3e33438692bbbef4e8d300053308d7d47f786e4379b9aa3d262ec2784fbb3",
  "src/App.tsx": "d6518e692a5733f4dc297afa7cbc5062b589c7862e612fc2eccb3732cf2fe195",
  "src/main.tsx": "5580d48b0fec68698a113d45a640b88d479dc35eb1f4b87c51f67c6cc81cee9b",
  "src/constants.ts": "caba3f8b80117c848391b7e37a04beecee5cebb6285cb7cb562014498e075bc2",
  "src/types.ts": "2667640bc7a226a92d7878a19edda16f5f7984e9ce1e27c1652a97436a55744e",
  "src/locales.ts": "fd7eff5327c66ee03d67ebf4259e2daeaf0c5ad1bb3cda4dc4030e0e9c34df23",
  "src/index.css": "b9a65afe5516e57e99665ea813c5cbe27798438168664439f91938ada628ed86",
  "src/components/EasyTaxFilingPanel.tsx": "6ca15a921aa4ec4598a8e99895a6337b789a3ad13d926e630e718213c9750ae1",
  "src/components/SplitMergePanel.tsx": "5f5a1b57286e654950c01955936495411f3f39b93d6eab5ea3d81536ad45bde7",
  "src/components/EwayBillPanel.tsx": "a8e0549f82ee74e135a1fe6d3a8730e054aff4352cf51e9dab97c12f85c88bda",
  "src/components/FinancialReportsPage.tsx": "8764820dbe08c8a39d162a193447ff5448c8021c2c9263c420f8dbe8d5252053",
  "src/components/FifoValuationPanel.tsx": "f40539e4e7b5a2642739093815b306fd6f74997a67d08bca7220021c6140af81",
  "src/components/ProductionReorderHistoryPanel.tsx": "cad39ccd22a979762a0e8bf1bbd987000de7d6bada45f1cbdd3ba5923b826345",
  "src/components/NotificationCenterPanel.tsx": "b87732b5e6bd6b0a09077dcd0c605adb0daf4bb58fec0c48e6a49bc6b02536f1",
  "src/components/TallySyncPanel.tsx": "93a242203de386453e812752ed20f378e7775cd84feb00fc4482e67c2294dcf6",
  "src/components/NotificationSettingsModal.tsx": "9563d9c22164adc1fe949db8a5ac5cdf1a5787f549a6bb32d8bd061f6c5f1342",
  "src/components/RoleStaffManagementPanel.tsx": "364b4fde302fe63d229b487fc40cabb3c545a1542d1a62926be1d552cf56a819",
  "src/components/DraftPoDialog.tsx": "4537ba1ad066c6c2c0ea41e054eca4b0b8c1320c33206d2ba2d34d6749822d49",
  "src/components/SalesForecastingPanel.tsx": "eaa9d2e8ec029ccc63246f6683d0f69e3ba8d4e8c503b3adcc84d238b01efed8",
  "src/components/CustomerHistoryDialog.tsx": "ac6159442b5d459cb46a63f0144337db85131edc9d35384a89abbc0fcb6cf625",
  "src/components/BatchImportModal.tsx": "5636ee9146af6e70d0fb1b99952d16d2e840f48d70163c396842e0da4a019209",
  "src/components/DeadStockDamagedPage.tsx": "199ad753de7c27fcf417c8e96b021c3e246cca04aece883a5001249adc7a3cf1",
  "src/components/CategorySalesPanel.tsx": "6e29edda36c8f3287435fb2f6eb330b0a3a644a6e5050aee4c6ee6a2ef2e4cb7",
  "src/components/DeliveryChallanModal.tsx": "2869216eb7d036c4837d7257856d46ad78eddafccbd1e18830c9d881e03c3702",
  "src/components/SelfTestPage.tsx": "5b798f25a8959763c3512ae66d2aa8caded67c2ed7a83836a06c613d504da737",
  "src/components/BranchSyncTransferPage.tsx": "d97886d4392099be3d42f0b915265b1a6c63811c4ed94357b6b5e1469f7929c5",
  "src/components/BulkImportModal.tsx": "6421b2e6d7bbba26d94772bcc9184b8c9860ebc89683ae90b9a71b8709330c9e",
  "src/components/shared/SubTab.tsx": "b809e474e48e3814b771151fab86da3c4c80ff3522d81f53cb4552894812dfd7",
  "src/components/shared/StatCard.tsx": "16a672a44ee3d93f9060eee3e3146d6de761a3c5b27516bab0f8a419956bb6c6",
  "src/components/shared/ViewInvoiceDialog.tsx": "c1b40109dfa50779b51a6ccd7624376968bae07cd1e2a4a80934251bd4b0e12d",
  "src/components/shared/PageErrorBoundary.tsx": "168d7accc28694c36c8f7e99d96254c45eaa5ccca8238d4b6f547fede4caf25e",
  "src/components/shared/PrintLabelsDialog.tsx": "53c138fa1a47173af6f75ce8b4ea95c26e01eae0bbaaad1516180ddee8d8ae14",
  "src/components/shared/ToastHost.tsx": "8a12d4bd3845a0a8b4c768c90197b2c2941ed8f93a8764eaf4171d25b61f4f01",
  "src/components/shared/UpdateStockDialog.tsx": "e67849774af24e71e3efbc18894d811fa32ea64e354a1f214b0ae019690ae55b",
  "src/components/shared/WhatsAppReminderButton.tsx": "dc743960df8b066307984293bacd00609c5c3dc1f551e403a21848becae9e66c",
  "src/components/shared/BarcodeDisplay.tsx": "7a3218b2c8cfc20e6b5751094f63546066df82bf953fa851266744915ec32052",
  "src/components/shared/BarcodeModal.tsx": "1a5219b4272b787eedac09fff569ffdfe46949eb948d9e74713c4d7fcb0c2cdd",
  "src/components/shared/AddItemDialog.tsx": "9702c7ec4c6b1cb64594a5de442114dfddd14fb9c677a3e1bc05d99c78e97afe",
  "src/components/shared/DocumentActions.tsx": "d46575399b266e0c5e9802da22718802cea4643121cb2665b698e551f5edd092",
  "src/components/shared/NavButton.tsx": "2cfcd120b1c37cdd362802ed1d4d0aaf46dd7049a9f008b2450ffd5c87d319d2",
  "src/components/shared/ScannerDialog.tsx": "20de4bbfb1ba4a91a3f5c4270c8c1dc2c70624bd0bd309f49bcd4f2338a9bd37",
  "src/features/import/sampleFile.ts": "04253519fbb64d2c18c3c1d1b90f831c97915521d4a52a37c9391a7204332188",
  "src/hooks/useNow.ts": "137850b6ca23bb71335da2ad0d86054f6452b2e5ac3405d805b2a26ba8175ed7",
  "src/hooks/useInventoryStore.ts": "bec1c7519195ed11efadc0ce5b3e315aee0504ec6425ad8cc7473fba7dbfbf85",
  "src/hooks/useWedgeScanner.ts": "9123b8f821337b00b16bc839a5963efc87238ce673efddd5e2f0d4d249be4b4d",
  "src/pages/BranchSync.tsx": "d1968e369c2f0c1b2d239ad3e305507f65ba8d96e8570be69b7e4478b445e027",
  "src/pages/DataBackup.tsx": "115a574e2466e882b682dac168ac0abc4f85551f41782f29bd0b97a02e637f41",
  "src/pages/Billing.tsx": "7aaabe92f27c10f16a00773c0def12491f304732c01eb1d21ddc713b2d4fa612",
  "src/pages/Warehouses.tsx": "d81c9c34696025dc49c80401fc11ec3733774e5645967c06fe3454922df9531f",
  "src/pages/AuditLogs.tsx": "bb477cb60de2862c5f749ed1dd7edb3c8793acf4c852c68f25fca5add1f0758b",
  "src/pages/Adjustments.tsx": "dd586a63d2c2bccc2ae8801f24039bf47c65fcbe78f1b4a01b30ae76ec26fbdd",
  "src/pages/Purchase.tsx": "4c130bfe74f47fa88a97fbbffca695c6185ed8b3320266d9cc1149a7de61789b",
  "src/pages/Staff.tsx": "c83365af204a7e5ffdffac84c6140510aec67cde00a83cbb9486489bc26b45ce",
  "src/pages/DeadStock.tsx": "649ff3505b6b0cd0295d11e4410cded450ab6382b30f0117aab196678bcaf623",
  "src/pages/Analytics.tsx": "2f04e20eb5dcd9f9ecccae09d33c346e454867288d321b9c6d469edf7980245a",
  "src/pages/Batches.tsx": "d179e74280ee973fdb5f81b7a37a95bbe557bd98bc989747430260b1b01a4f2e",
  "src/pages/Sales.tsx": "dd9541afd8b6d06cd95387967b9c2c4adab3271b4fd9243399d731f9ee071fce",
  "src/pages/SelfTest.tsx": "8250436b8ee31176c3424dc201439db45d7627569bd1a68a71a7d216858f98a2",
  "src/pages/Planning.tsx": "2914e6dafc33cad107fad1eabef62b5cb3c685bd4f24f5c02d3425d8353d00eb",
  "src/pages/Dashboard.tsx": "0cd49b759769bdc4fc339ba0d06d8fec862af0ffcfcba11d23b7ae2b83d7e560",
  "src/pages/Consumption.tsx": "651a315f2ff7aebfc50fe500c27055d23e2782d511888d8330554ff6be84ba8f",
  "src/pages/ItemMaster.tsx": "75a9a0577a15e12dfeabc9fd619526eef93f8c3eab6c73dd5a2650587a047df3",
  "src/persistence/snapshot.ts": "2788e192db16c4f5f887c8b68b45ef4fb035f4969a0b44aaf324807fdbf4f87a",
  "src/persistence/snapshotStorage.ts": "9cd712246c5a857961be9e160b1d07e8fb54a52db11c013aff6a069228804303",
  "src/repositories/memoryAdapter.ts": "c71bbd13888fd8456d8b15b465ae249a53f7140f112023dcead6f53e071545fe",
  "src/repositories/types.ts": "b5c01f4f4c0f643860fcdb529941314e403dc1ac582c6cd7c4353193857d9c0f",
  "src/rules/reorderPo.ts": "540fed71b2d09c4f11553c4c35320988acdd00941554c2369808383c96983d1c",
  "src/rules/barcodeGeneration.ts": "6ca7d6b8404965ffb37f392c535932c37523a6010c6210b5f1cada1b03a01e4d",
  "src/rules/expiry.ts": "1ac1a5209247a77ffe3522d9424562f708d226327bf2cfe21ff3df519b34f174",
  "src/rules/gstRates.ts": "9089e2e7be3140fdcf0698f6e61aa9324b3d6c37bd5e80088a83e2de966439fd",
  "src/rules/tax.ts": "86e6dc057e7c0583ee1ae5a1ef83fcf519bd0bc8256b87371a43f54712c26f67",
  "src/rules/invoice.ts": "7ff86b524b4f43f2b77288afdfbd6ac13c1e8bb09b200d48a29342ec8836d474",
  "src/rules/ewayBill.ts": "3be16aca3fc99b0f853b99def4b49954796eaf6ed860fbf56b009d927b1da197",
  "src/rules/valuation.ts": "03f7b5151f325e4b44a07852383691a124cea6fbb60cab863bb6330e6500fde3",
  "src/rules/einvoice.ts": "c201c2c0d54c55d63d1ddceb9bdea0f6082a86cc096a55d3056f3adffa60b277",
  "src/rules/aging.ts": "b60146bc087c73189877e8e162bc502259f2fe85d91a852e45f6954ca493eb05",
  "src/rules/permissions.ts": "f0dfb16852672716dce18a221d6ce7db451f7c639d92241c136fa21278859d39",
  "src/rules/scanParsing.ts": "d0a328f146bd28e9d921a20c50681ccf5696ef38052e360c133684d3b3e5fb69",
  "src/rules/paymentReminder.ts": "680911c3c06c3b917fc1e053751fba784380112943bf4b8e34b759110bdb040d",
  "src/rules/clock.ts": "1675d0cb05e98727d45f29a0bd497d2a8d4898bc431c790387ad31d980fca530",
  "src/rules/audit.ts": "60149f6b632b18d807fcfce8e58965fba933602ef7d1fac8305f0c20063ac9c9",
  "src/rules/stock.ts": "d7a3263e16d377b7f32a859a2fbacaff1d5367a0ff3f036415f8decef684516c",
  "src/rules/wedgeBuffer.ts": "c100d9ea03724893470d98a87d1d3632247daa47004b0d4ff1db1c9965b9fd59",
  "src/rules/derived.ts": "48f173fa99abf13f7bf9abf9720d6c5041228376a2e8bdf1b71b8c38839bc604",
  "src/rules/__tests__/ewayBillRules.test.ts": "e6c701ba53b12d61c547136ee8586a820dfb3b7f1d17c1c195a9c0242b4dea23",
  "src/rules/__tests__/scenarios.test.ts": "89492ede172bf495a68c651bef528ad5557a2a0439a97991baccf463036adf2e",
  "src/rules/__tests__/manualExamples.test.ts": "11419b4bd7f2b8c9d46bc4a47964c08e4db75578b8bbf4bf360622b7c1e11802",
  "src/rules/__tests__/clockInjection.test.ts": "05822deed4875ffe84d0d698e44dd4c8ade655065b8ff2b943af1c6f60e8e93a",
  "src/rules/__tests__/i18nParity.test.ts": "30f86f9dfafee766a9b1355574fef097f75a6da09e544a7ba62e7584f56c0d35",
  "src/services/barcodeScanner.ts": "5bce5c732e9d5a1ce8c181066602186073c133981ac556d0e6903d11ae75044d",
  "src/services/ewayBillProvider.ts": "75f00a4bce5f7d757d6863b552f74346fb46f21b47ae5b647f904d84e4a306b0",
  "src/stock/reconciliation.ts": "bca2857e14b88f2a4f15483f7c3aa6d3747ffa50a015acb46c1013ccd6812cd6",
  "src/stock/movements.ts": "082d9cc6425947183eeeff83ab97f20116c4a16440644c1e3684c2102dfaf5d1",
  "src/stock/model.ts": "acfd6a040007b1ccf2fda7417d07b138c7f6f5540191b07755027b5897035125",
  "src/stock/selectors.ts": "d668eb6b4fe93b0d4b559d9494b38be3e29e8c09661a2d7c03e77aab2c789d1b",
  "src/stock/ledger.ts": "37dda5207f0e4246be5321c327b0d1dd29bc15b8af70d84db2128ade9ecae1bb",
  "src/utils/toastBus.ts": "041a03460352dcac5f4994c2e9bd9c1b4432e219db0172b84196cf9082aa68f3",
  "src/utils/batchImport.ts": "385095b9274cf3141a2ee5c68a354e6abb0908766c419e58203e58f702d935d1",
  "src/utils/documentPdf.ts": "a5c33630bb87a2227b52ee112911ae65af083216e7fc3c8a901ccc212c3fbf81",
  "src/utils/printElement.ts": "b94a533b0e99a3111f4c3ea73fb52f284f013febffce0a7937cda648de7b04a4",
  "src/utils/notificationCenter.ts": "a74810c985e310cfa889fac6f640e837033957eefd9b153f28dd84525f92df8e",
  "src/utils/lazyWithRetry.ts": "a93cd9e08c9cd44d59abd3ec6b4e7122c85bd40d4143f352ed578efe6b33bd0e",
  "src/utils/barcodeRendering.ts": "c203efdeaa20b09c6bb385b8c4bd4787f4eb4eb2ad6af00c01f73b7ae8685460",
  "src/utils/bulkImport.ts": "cbf3755c59059095fffcad32f00bf98cd31afb5665b08f0a73ee83e2bee05b52",
  "tests/barcodeScanner.test.ts": "4cc39e6b66fceea8147cbf81d3819f3c490b52bb58b4fdfc577b08c99fc6caf2",
  "tests/barcodeGeneration.test.ts": "50e63ebca72dea6d3911be6a1263e3ee75040a4b2257a0b91fa1b17a109ad142",
  "tests/scanParsing.test.ts": "e130915ba63f2949065387fd687936bd11a6e3796024f9ba53c84c2570960471",
  "tests/derived.test.ts": "7f96257e21880167c719320f6d41d489bce2742504c32df6d56948b5d30fab46",
  "tests/wedgeBuffer.test.ts": "6ffd9f3fb9e78509b026dbfd5ee696a7a55bea2a040cfa7d0dff7a79afa444cb",
  "tests/batchImportValidation.test.ts": "0fdc6b91060cbb56511660b0db9e2e50d3fd80958464a6359a089cb193d44d55",
  "tests/batchAcceptance.test.ts": "7e0b8edef6356871551fb29783fef4737c19bc5f17da1cd62f47aad7665d6047",
  "tests/sampleFile.test.ts": "ed24b13178d3193e123ac9b2f1ae554a9ae8bc93fd2612da5fe072a527076527",
  "tests/stockCheckpointInvariants.test.ts": "4b09e68da02369f3b04c2ffdf73927bb440eb156756ec5cde20b897dff244b9d",
  "tests/ewayBill.test.ts": "fa908dc634e62854cf9977129b70670a2ee6402a5ef824f2f39f91ca991c6bd8",
  "tests/roleEnforcement.test.ts": "cd5d9bcaee3b6d33e5d27843c6d398fa4df2dddf6535c0f555919203e8830be4",
  "tests/stockMovements.test.ts": "f7645a01fe53814e541bda6cb98ac7b14f70410cb57a37b69dcbd2c20b8c7d80",
  "tests/acceptance.test.ts": "2f36e2b411506e7623dd5d4944d37c787a4ed724714522f19f1b54d512db2fd3",
  "tests/actionGate.test.ts": "14cfca7123cc607b84de9dcfa7858c7a61b0d138bddbcac8467b8922eef8e794",
  "tests/stockSelectors.test.ts": "2febef7dd807f883bedeacc833b24073e9201b495dccb09dc7e5dc2d569b70fa",
  "tests/lockfileCheck.test.ts": "91c3b324239e8c379442843215adf791543aa7c4544313f6e5ce77f9e29c5a39",
  "tests/relativeSeedData.test.ts": "424e6f164922d30de87970bcf3435b82a78585bd01b987fb11129467fffd8a95",
  "tests/printElement.test.ts": "854fd0d8a7777ecab67a0e71e5922d744d2864b16b7145a29a97ffac96fdab6e",
  "tests/einvoice.test.ts": "abb0bc5780d2ef41a04b6fafa4ed3312287f6d6e0ac43ff94f82479adcd1969f",
  "tests/bulkImport.test.ts": "5b5a5077185bafcd318d7cc0b421fc7c70536ee01c5d952dcd93f11b990b31c9",
  "tests/stockReconciliation.test.ts": "aecb71bab614f11e03ac4c8b6b4472ada5e837dee85023a943f16cb69d69dfe4",
  "tests/stockLedger.test.ts": "9acf80fe07829923f5242a2033084267c92710e380b543e7b63985cd4513efed",
  "tests/snapshot.test.ts": "7ce91ac20b225a29550b06b59a0ed6810ab5c62741c65cf9d935da961e78ff2b",
  "tests/reorderPo.test.ts": "a4d622af6c25e718ac53fd7ef62dd9f7f03871f62465f48b3fe1748c378ce303",
  "tests/permissionsMatrix.test.ts": "9d26bc54a74c658c47afb6f490007800a7468a3197380c00355b78645bc5f188",
  "tests/alertAudit.test.ts": "9da5059677bfc6cb9ecd89318bce0489be272a00977bcd0b3e7c1e7a54f3ba49",
  "tests/stockReplayInvariants.test.ts": "26b7b93431b2ec36e5201a4a1cf07ee27c313f7c07887ce2c923f85a4c7f035f",
  "tests/toastSystem.test.ts": "3e911b367405ea3ea5dbd467d99dc56ff43d201fa5f8cd6713edcbdeafb8dae8",
  "tests/notification.test.ts": "1c9ce45f448bdd86cb94dd208ffae0c152d71658e69988a02d178bd498d6d9f1",
  "tests/wordingAudit.test.ts": "103899663f8d4216d8b7ba27eadd5ca31dfc72abe27f381af1ff0e59001c15ae",
  "tests/snapshotStorage.test.ts": "16a4e6d793eed3ac7db566ca40eb85dfc4c26d10d7aa84ef41a5a8cca62ce856",
  "tests/lazyWithRetry.test.ts": "42b5452a377f707e1e40cd236cee1a1c2a9a43c69974a6bb363e6754cb375b5c",
  "tests/stockProjectionInvariants.test.ts": "f0f91549f23786328339e30e4b873c43b5fcdea06557d4f81fd78b34e1a5e55f",
  "tests/dateAudit.test.ts": "a984f0600d4acd5f0992800d8302b10043433190b864e7805c4f5d047fd18de9",
  "tests/gstRates.test.ts": "0cec5b0265404e33077a5afdf9c57775743d126126a0e8ddaf90fe4974487403",
  "tests/bundleSecrets.test.ts": "d9144bee49c03112dadb28b61cef71b2ddcaffefac5cded7b15cc4cc8d3ff095",
  "tests/mergePlan.test.ts": "3a0555a0a7f8f0f65fcd468f5a015fbe8e2edeee304003ca32a5ce8ed0f0a36c",
  "tests/gstinAndNic.test.ts": "51bcff53ea344e9969ec80d370cafce9f5b3748a642a76de3e77e14ad2b70f02",
  "tests/paymentReminder.test.ts": "a98e6d985d16a0b14fcd7196468db6545df9c65d94ef67d4b282aa52553558eb",
  "tests/bulkImportValidation.test.ts": "80e183f33babdd2381460cd8c5d3f105a2481dd029e8553421b39a1db09d7703"
}
```

**Final status:** Reconstructed working plan. Original excerpt unavailable. No implementation authorization is implied. Await explicit approval.

