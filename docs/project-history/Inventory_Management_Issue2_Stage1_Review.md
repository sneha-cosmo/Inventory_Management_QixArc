# Inventory Management — Issue 2 Stage 1 review

Stage 1 is implemented and verified. The new modules are pure and inactive: there is no connection to React state, stock handlers, IndexedDB, autosave, or application startup.

## Files created in the project

| File | Responsibility |
| --- | --- |
| `src/stock/model.ts` | Readonly movement, position, allocation, identity, metadata, reversal, checkpoint and reconciliation contracts; shared exact quantity/date validation and detached immutable outputs. Reuses existing project entity types through type-only imports. |
| `src/stock/ledger.ts` | Committed movement validation, duplicate movement/operation rejection, contiguous sequence validation, deterministic replay, exact reversal verification, full-history/prefix checkpoint checks and projection consistency checks. |
| `src/stock/selectors.ts` | Physical, warehouse, batch, unbatched, available, restricted, expired, recalled, quarantined, unknown-expiry and transit projections. Overlapping restrictions count once in restricted stock. |
| `src/stock/movements.ts` | Pure incoming-stock, issue, relocation and linked full-reversal planning; explicit warehouse allocation; manufacture-date FIFO before unbatched stock; conservation, precision and position validation. |
| `src/stock/reconciliation.ts` | Read-only item/warehouse/batch comparisons, missing/orphan/duplicate/invalid-data reports, optional caller-proposed correction previews, source revision/content tracking and stale-preview detection. No approval or apply function. |
| `tests/stockLedger.test.ts` | Ledger, immutability, sequence, duplicate, invalid-history, checkpoint, reversal and decimal replay regressions. |
| `tests/stockSelectors.test.ts` | All quantity projections, expiry-day behavior, overlapping restrictions, unbatched expiry and transit separation. |
| `tests/stockMovements.test.ts` | Allocation, FIFO ties, restricted stock exclusion, unit precision, conservation, relocation and reversal safety. |
| `tests/stockReconciliation.test.ts` | Discrepancies, ambiguous/missing data, explicit previews, read-only behavior, revision/content staleness and decimal comparison. |

## Existing files modified

No existing application source, configuration, dependency or test files were edited. A before/after SHA-256 comparison covered all 168 existing project files and the pre-existing TypeScript cache.

Verification updated the generated `tsconfig.tsbuildinfo` cache and regenerated `dist/` (60 output files). Generated files and dependency folders are excluded from the change package. No original project files were removed.

## Approved rules implemented

- Stock quantities are projected from the supplied committed movement history; no independent live stock authority is introduced.
- Plans, projections and previews are detached immutable outputs. Caller arrays and nested records are neither mutated nor frozen.
- The normal issue planner requires one explicitly selected warehouse. It cannot borrow from other warehouses.
- Eligible batches are allocated by oldest manufacturing date, with deterministic batch/position tie-breaking. Eligible unbatched stock is used afterward.
- Expired, recalled, quarantined and unknown-expiry stock cannot be allocated for normal issues. Expiry takes effect on the supplied business date matching the expiry date.
- Physical warehouse stock retains restricted goods. Transit is separate from warehouse on-hand.
- Quantity policies belong to the supplied item/unit contract. Indivisible items require whole numbers; measurable items use explicit decimal precision. Decimal validation and arithmetic use exact integer minor units, without rounding invalid input.
- Internal relocation conserves item, lot, dates and restriction identity. Reclassification conserves each item/location quantity.
- A batch retains its item and dates across locations/restrictions. Conflicting positions are rejected.
- Corrections are linked rather than replacing history. Exact full reversals are supported; repeated reversals, unavailable source quantities and later eligibility reclassification are rejected.
- Reconciliation never picks an authoritative legacy total, invents missing warehouse quantities, or treats a difference as proven unbatched stock.
- Correction candidates are caller-supplied previews only. They do not clear unresolved issues, constitute approval, or change inventory.
- Approval roles and actual correction application remain future work. No approval API was created.

## Executed verification

All final commands completed successfully with exit code 0.

| Check | Actual result |
| --- | --- |
| Four new stock test files | 75 passed; 0 failed; 4 files passed |
| Full test suite | 415 passed; 0 failed; 42 files passed |
| Existing regression coverage | All original 340 tests passed within the full suite, including imports, snapshots, merge, permissions, billing-related rules and Issue 1 lockfile tests |
| `npm run typecheck` | Passed |
| Separate strict TypeScript check of all five modules and four test files | Passed with `--strict --noEmit` |
| `npm run lint` | Passed, including date and alert audits |
| `npm run build` | Passed: TypeScript build and Vite production build; 3,523 modules transformed |
| `npm run check:lock` | Passed |
| `npm run check:bundle` after production build | Passed; scanned 60 output files |

The initial 67 new tests also passed before the additional eight consistency/boundary tests were added. No test failure was hidden or worked around. The final 75-test run and full 415-test suite include those additional tests.

Commands used:

```text
npm test -- tests/stockLedger.test.ts tests/stockSelectors.test.ts tests/stockMovements.test.ts tests/stockReconciliation.test.ts
npm test
npm run typecheck
npm run lint
npm run build
npm run check:lock
npm run check:bundle
node node_modules/typescript/bin/tsc --noEmit --strict --target ES2022 --module ESNext --moduleResolution bundler --skipLibCheck src/stock/model.ts src/stock/ledger.ts src/stock/selectors.ts src/stock/movements.ts src/stock/reconciliation.ts tests/stockLedger.test.ts tests/stockSelectors.test.ts tests/stockMovements.test.ts tests/stockReconciliation.test.ts
```

Environment: Linux, Node v24.22.3, npm 11.19.1. Windows execution was not performed. The new modules contain no OS-specific operations or new dependencies.

npm emitted an environment warning about the existing `http-proxy` configuration. It did not fail any check and no npm configuration was changed.

## Limitations and future boundaries

- These are foundations, not a fix activated in the application. Existing live stock inconsistencies remain until separately approved integration and reconciliation.
- Item precision must be supplied explicitly; supported precision is 0–6 decimal places with safe integer limits. No unit labels or conversions are guessed.
- Unknown manufacturing dates in otherwise eligible batches block FIFO allocation pending verification. Unknown expiry blocks normal allocation for unbatched goods as well as batches.
- The stage supports exact full reversals only. Partial reversals and reviewed corrections after changed eligibility are deferred.
- The reversal planner expects a replay-validated history/projection pair. Replay independently checks the reversal reference, exact entries and resulting balances before deriving a committed projection.
- Checkpoints are checked against complete history, not used as trusted shortcuts or repaired automatically. This is correctness-focused foundation code, not a large-ledger performance optimization.
- Reconciliation source fingerprints detect revision/content changes but are not security signatures or approval tokens. Source inspection has no hidden storage reads.
- Warehouse master/reference checks for future live commands, authorization, persistence atomicity, multi-tab coordination, backup integration and actual reconciliation approval remain outside this stage.
- No actual browser persistence or Windows tests were performed; no browser-testing packages were installed.

## Protected Issue 1 files

All three match their pre-Stage-1 SHA-256 values exactly:

| File | SHA-256 |
| --- | --- |
| `package-lock.json` | `702c549a38be2f9a3dddd585e7f1feb0d990e2dbcd988c4d0b57e6fdb8dd902c` |
| `scripts/check-lockfile.mjs` | `720e9fc78bd34be6fbabc23bb5ee064798d99c49567ce0811d596ce279f44f48` |
| `tests/lockfileCheck.test.ts` | `91c3b324239e8c379442843215adf791543aa7c4544313f6e5ce77f9e29c5a39` |

## Scope confirmations

- Existing inventory and saved stock data were not changed or migrated. Stock tests use isolated fixtures.
- Existing stock handlers and public UI modules were not modified.
- No new module is imported by a live application module.
- Immediate sales-order stock deduction remains unchanged. No reservations or dispatch-based sales deductions were introduced.
- No approval, reconciliation apply operation, autosave coordinator or new persistence system was implemented.
- No packages were installed.
- No GitHub access, commits, pushes, merges or branch operations occurred. This remains the uploaded ZIP copy, not the user's actual `inventory-development` branch.
- No later stage was started. Stage 1 ends here, pending explicit review and approval.

## Review package

`Inventory_Management_Issue2_Stage1_Changes.zip` contains the nine additions under `added-files/`, this report under `review/`, and the verification manifest/check outputs under `review/`. It intentionally contains no replacement of an existing application file or approved Issue 1 file.
