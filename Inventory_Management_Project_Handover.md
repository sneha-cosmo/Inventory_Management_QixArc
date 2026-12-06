# Inventory Management — Current Backup Handover

Packaging status: 6 December 2026 (Asia/Calcutta).

This is the current backup status addendum. The accepted Checkpoint 3.2 handover is reproduced unchanged below and retained byte-for-byte in docs/project-history/Inventory_Management_Project_Handover.md. This addendum updates status only; no application code, tests, configuration, dependency, stock data or accepted project history was edited.

| Work | Current status |
|---|---|
| Issue 1 | Accepted updated version |
| Issue 2 Stage 1 | Accepted, including remediation |
| Issue 2 Stage 2 | Accepted |
| Stage 3 read-only review engine and standalone presentation | Accepted and frozen |
| Stage 3 Checkpoint 3.1 | Accepted |
| Stage 3 Checkpoint 3.2 | Accepted |
| Stage 3 Checkpoint 3.3 | Blocked; not implemented; no supported mounted-browser execution route established |
| Stage 4 | Not started or authorized |

Checkpoint 3.3 feasibility investigations compiled real components in memory but did not establish mounted-browser execution. The later harmless HTTP probe succeeded inside its server process but failed across separate command network namespaces. The connected browser is unavailable and the exposed cloud-browser API provides no documented shared server execution facility. No tunnel, proxy, port forwarding, browser-policy workaround or inventory application launch was used. The browser acceptance harness does not exist.

The accepted baseline is 778 passing tests across 50 files, zero failed or skipped. Tests, TypeScript, lint and production build were NOT rerun for this packaging operation. The accepted record includes 15 unchanged legacy expanded strict-TypeScript diagnostics. Mounted interaction/browser coverage remains unverified.

All 249 workspace project files matched the accepted manifest before packaging, including all 24 protected hashes and the three explicitly supplied Checkpoint 3.2 hashes. The 188 non-generated project files are copied exactly. The archive intentionally excludes 60 dist files and tsconfig.tsbuildinfo, plus installed dependencies/caches outside the 249-file manifest. No excluded file was deleted from the original workspace.

The current Issue 1 implementation is identified by the approved hashes and matches the accepted Issue 1 change package byte-for-byte. All 334 original lockfile records are unchanged, with 77 approved additions (411 total). No older Stage 1 patch sources were restored.

Use BACKUP_README.md for the archive contents, documentation precedence and extraction instructions. PACKAGING_MANIFEST.json records every included payload hash, exclusions and all 24 protected comparisons. Historical document hashes and test counts describe their original checkpoints, not the final accepted state.

---

# Accepted Checkpoint 3.2 handover — unchanged historical record

# Inventory Management — Project Handover

Status updated: 6 December 2026 (Asia/Calcutta).

## Acceptance and stage boundary

**Issue 2, Stage 3 — Checkpoint 3.2 is officially accepted and completed.**
The user explicitly accepted the implementation and verification evidence in this conversation.

Checkpoint 3.1 remains accepted, with its mounted React update coverage gap documented. Checkpoint 3.2 provides temporary review policy and hypothetical proposal inputs only. This acceptance does not declare the complete stock architecture production-ready.

**Checkpoint 3.3 and Stage 4 have not started and are not authorized.**
Wait for the user's explicit approval before any further implementation.

The workspace is the uploaded ZIP copy, not a connected GitHub working branch. Do not claim to be working on inventory-development. No GitHub access, commits, pushes or merges are authorized. The user transfers approved changes to their own local branch.

## Freeze record

The three Checkpoint 3.2 files below are now frozen at their verified final SHA-256 hashes. Do not modify them without separate explicit authorization for a specific change or defect. This is a recorded change-control freeze; no source permissions or source contents were changed to enforce it.

The prior 21 protected files remain unchanged. Together with the three newly frozen files, the recorded frozen/protected set now contains 24 files. This extends the freeze record; it does not replace or relabel the verified 21-file protection evidence.

### Three newly frozen files

| File | SHA-256 |
|---|---|
| src/components/StockReconciliationPanel.tsx | `922ec9612f8f483b1afd5e2f58ac4c0b012a7ef2fa98b30507d9ffc11629786e` |
| tests/stockReconciliationIntegration.test.ts | `4c591e106fe77447a08f61262f1b5b196b84f2fdd30577b3aff4008a6b516f68` |
| tests/stockReconciliationSession.test.ts | `20a5c865dcd993f69a70b2403e2e0d67030234227821c3305f247a70b179780c` |

### Prior 21 protected files

All 21 hashes were independently compared with the approved values during final verification and rechecked when this handover was recorded.

| File | SHA-256 |
|---|---|
| package-lock.json | `702c549a38be2f9a3dddd585e7f1feb0d990e2dbcd988c4d0b57e6fdb8dd902c` |
| scripts/check-lockfile.mjs | `720e9fc78bd34be6fbabc23bb5ee064798d99c49567ce0811d596ce279f44f48` |
| src/components/StockReconciliationPreview.tsx | `bc055521c42d6e4f8c245f841165ef4365eaed5540470c66c821bed821d419f8` |
| src/locales.ts | `deee2b01284a0c274063037f5b44df687b00ef816323170df444e19f04475bf3` |
| src/stock/ledger.ts | `37dda5207f0e4246be5321c327b0d1dd29bc15b8af70d84db2128ade9ecae1bb` |
| src/stock/model.ts | `acfd6a040007b1ccf2fda7417d07b138c7f6f5540191b07755027b5897035125` |
| src/stock/movements.ts | `082d9cc6425947183eeeff83ab97f20116c4a16440644c1e3684c2102dfaf5d1` |
| src/stock/reconciliation.ts | `bca2857e14b88f2a4f15483f7c3aa6d3747ffa50a015acb46c1013ccd6812cd6` |
| src/stock/reconciliationReview.ts | `9cc0c977976acd71e85c4a96b80e80303a46e78069d7ea707fd7387172cef714` |
| src/stock/selectors.ts | `d668eb6b4fe93b0d4b559d9494b38be3e29e8c09661a2d7c03e77aab2c789d1b` |
| tests/lockfileCheck.test.ts | `91c3b324239e8c379442843215adf791543aa7c4544313f6e5ce77f9e29c5a39` |
| tests/stockCheckpointInvariants.test.ts | `4b09e68da02369f3b04c2ffdf73927bb440eb156756ec5cde20b897dff244b9d` |
| tests/stockLedger.test.ts | `9acf80fe07829923f5242a2033084267c92710e380b543e7b63985cd4513efed` |
| tests/stockMovements.test.ts | `f7645a01fe53814e541bda6cb98ac7b14f70410cb57a37b69dcbd2c20b8c7d80` |
| tests/stockProjectionInvariants.test.ts | `f0f91549f23786328339e30e4b873c43b5fcdea06557d4f81fd78b34e1a5e55f` |
| tests/stockReconciliation.test.ts | `aecb71bab614f11e03ac4c8b6b4472ada5e837dee85023a943f16cb69d69dfe4` |
| tests/stockReconciliationPreview.test.ts | `bb54c16450b079fbc420b69e21499f412a440c584eb5101b0ff3d2573c2a211c` |
| tests/stockReconciliationReview.test.ts | `7d20529f28e1bfd35e291dd591e458c1cd5e1b956d3cf43495ff9f1f8ae50ef1` |
| tests/stockReconciliationView.test.ts | `fcc0c756f279094e151aa4a9f446f1717d0705f38fc9f41684830ae418f58737` |
| tests/stockReplayInvariants.test.ts | `26b7b93431b2ec36e5201a4a1cf07ee27c313f7c07887ce2c923f85a4c7f035f` |
| tests/stockSelectors.test.ts | `2febef7dd807f883bedeacc833b24073e9201b495dccb09dc7e5dc2d569b70fa` |

SHA-256 of the sorted prior-21 manifest (each line is path + space + hash + newline), identical before and after Checkpoint 3.2:

`d0be45ac7f13b12916c84d135ac2dd01e0eb1fee702a77f6da70979d2b1badfa`

## Accepted verification baseline

- Complete suite: **778 tests passed across 50 test files; zero failures and zero skipped tests**.
- Checkpoint 3.2 added 74 tests to the previously verified 704-test baseline.
- Focused session test file: 88 tests passed (63 added).
- Focused integration test file: 26 tests passed (11 added).
- Inventory: **249 project files**, excluding node_modules and .git, using the same inventory scope as previous verification. Existing dist files remain included.
- Checkpoint 3.2 changed exactly the three newly frozen files; no project files were added or deleted.
- Dependency manifests, lockfile, configuration, DataBackup, frozen review engine, frozen presentation component and locales remain unchanged.
- Original session tests were hash-reconstructed and matched the prior version. Original integration tests matched outside the explicitly approved obsolete editor-prohibition case and added imports/tests.
- Configured TypeScript check with no emit: passed.
- ESLint, date audit and alert audit: passed.
- Production Vite build in memory: passed; no build output was written.
- Fresh production bundle scan: 60 outputs, zero prohibited secret findings.
- Existing bundle-check command: passed against 60 existing dist files.
- Lockfile check: passed.
- The complete 778-test suite and hashes were rerun/rechecked in the final verification turn immediately preceding acceptance.
- This acceptance/handover turn rechecked inventory and hashes; it did not rerun the suite, lint, type checking or build. Those results are carried forward from the recorded verification, not claimed as newly executed here.
- Existing non-failing ZXing diagnostic output occurred during the barcode test; that test passed. npm emitted environment/update notices without failing checks.

## Unchanged legacy strict-TypeScript issues

The expanded strict check is **not clean**. It reports the same 15 pre-existing diagnostics recorded before Checkpoint 3.2, with no diagnostics in the three authorized files. These remain existing issues, not fixes or waived defects:

| Existing file | Diagnostic | Count | Summary |
|---|---|---:|---|
| src/components/EwayBillPanel.tsx | TS2345 | 3 | Staff permissions incompatibility with UserLike |
| src/components/shared/DocumentActions.tsx | TS2322 | 2 | Button ref type incompatibility |
| src/hooks/useInventoryStore.ts | TS2345 / TS2322 | 1 / 1 | Staff permissions incompatibility with UserLike |
| src/pages/DataBackup.tsx | TS2345 | 4 | Staff permissions incompatibility with UserLike |
| src/rules/clock.ts | TS2683 | 4 | Implicit this typing |
| **Total** | | **15** | **Unchanged; outside this checkpoint's scope** |

Configured project type checking passes. Do not misrepresent that as a clean expanded strict check. Fixes to these legacy files require separate authorization.

## Mounted interaction testing limitation

**A mounted React update test and browser interaction acceptance have not been performed.**

Existing verification covers pure controller transitions, actual stateless-editor callbacks and server-rendered composition. It does not exercise a retained mounted tree across store changes, client-side focus/click behavior, or a real browser user flow. The limitation is also documented in tests/stockReconciliationIntegration.test.ts.

The earlier investigation found the current snapshot memoization safe for normal immutable React state replacements, including same-revision collection changes. It does not establish protection against arbitrary in-place mutation, changes without a React render, other browser tabs or raw-storage changes.

The Node test environment has no installed DOM implementation or mounted React test renderer. No dependency was added to address this gap. The user accepted the documented limitation without requiring production memoization changes. Do not silently convert this acceptance into browser-test coverage.

## Preserved behavior and safety constraints

- Existing DataBackup administrator-only access gate and resolved currentUser.id session reset remain unchanged.
- Initial review inputs remain policyManifest: null and proposals: [].
- Policy and proposal drafts live only in temporary React session state, discarded through existing user-change/unmount behavior.
- Structured fields retain raw text separately from typed engine inputs.
- Proposal rows support append/edit only. No sorting, deletion, filtering, deduplication or reordering is introduced.
- Proposal request and assessment correspondence remains array-index based.
- Missing or malformed draft inputs remain visible and prevent partial-array submission.
- Decimal text conversion must not silently change the entered value. Policy/quantity semantics remain delegated to the frozen engine.
- Complete proposals blocked by engine semantics remain visible as hypothetical requests.
- No precision, policy provenance or physical stock facts are inferred from unit labels.
- Every draft edit invalidates the previous successful result until explicit successful Run/Refresh; failed refresh retains the last successful review as previous/stale results.
- Freshness is a content comparison, not approval, authorization or physical accuracy verification.
- No proposal approval/application, stock mutation, opening movements, migration, activation, persistent draft storage or new permissions were implemented.
- Existing immediate sales-order stock deduction and live stock handlers remain untouched.
- Unit labels displaying quotation marks remain a minor future observation. The frozen presentation's index-alignment contract must continue to be preserved and tested.

## Next-agent instructions

1. Treat Checkpoint 3.2 as accepted and frozen, not pending implementation.
2. Before any subsequently authorized edit, verify all applicable frozen hashes and the 249-file inventory recorded below; establish the 778-test baseline.
3. Stop on unexplained drift or failures. Do not overwrite changes or redefine expected hashes.
4. Preserve the mounted interaction limitation and the 15 legacy strict errors in subsequent reports.
5. Do not start Checkpoint 3.3 or Stage 4 until explicitly authorized.
6. Source files were not modified while recording this acceptance. This handover is stored outside the project folder and does not increase its 249-file inventory.

## Full accepted project inventory and SHA-256 manifest

This manifest records current project contents after accepted Checkpoint 3.2. It is an integrity baseline, not a stock-data accuracy or authorization guarantee.

```json
{
  ".github/workflows/ci.yml": "7b8c135aeee4133bb2c07c893bc3ec410244b7c9cec7b123dc3ba743da2012bf",
  ".gitignore": "c0069249e2fb5d37b45d6d7f7d468803df266a87983916eb1de48af394960d02",
  "DOCS.md": "d03d8f5e5dc4aa0631f6679e11d76d604f4bfa85ee9186b3e1fbe5935ca0012a",
  "README.md": "a27bc04df2a12bfa2c5d887e591f5df28253bdd8d5550b5f4b58930a8d7df4ce",
  "bun.lock": "c29a3c25522f0333c95ae6286d34ab02aaf64dc058038e30af9244dd79b71662",
  "components.json": "156858e2da20785ac0f1853580c7e34d5b8496f519e8839d2176e85947d4f779",
  "components/ui/alert.tsx": "d883a841c7f78d33447334a9ee1e5536e89a24d4b197327b9c5ff27bc7a088f0",
  "components/ui/badge.tsx": "968b0403af74a785c9408ca69a677235e49d0c80b2c27fb9858ad421a8778c7d",
  "components/ui/button.tsx": "779f35d9e53834648ff2fb95d1791b462de3ef3cc66d4ee345d3a477fe23517a",
  "components/ui/card.tsx": "a41b4d3d618416128d0093af2575048a2de8ef25c0926bcea4f19a24a59de476",
  "components/ui/dialog.tsx": "227c168916e615b00a5dd24a22acebdb82ef6250f37ad38e30b8e301340d158b",
  "components/ui/input.tsx": "57e65bcf979a4ebd4843a42e8ff30706c0140f05b8489100d33215128f6b0d4e",
  "components/ui/label.tsx": "fc58859ab5ee622b2fe853a6501a0ed8008d022ab34a4f0bf98bb7324c5b3619",
  "components/ui/separator.tsx": "75085bd84ff6965e4a356c53a4689799cabf65caa93c0bba064d5a0c6fa78f13",
  "components/ui/table.tsx": "4e0d5b9f374a6dace8185d510be592c9194b67829d510c466fa8528cc1ee41df",
  "components/ui/tabs.tsx": "8bf9ee3935ab86c268a2a71cb5b4b67d3d5587ca9f2e0bf25f37ffdb1980434c",
  "dist/assets/AddItemDialog-B0DAAl3f.js": "a192f8734a99c6021655bb3a6969758ba1b9d75604ad359b70be3d335ad4e809",
  "dist/assets/Adjustments-o0jygrFb.js": "2308a0b0d003efa1f7155aee19ae18f8d5159d1360bc52c9d7aff89fe42d56bb",
  "dist/assets/Analytics-DvuF9kgj.js": "61898a3635884dad06fe6f583fb84b67aa78b42751fa04040952cb68f27a8d5f",
  "dist/assets/AuditLogs-CS-4bv4q.js": "b98e43a6950481092f6eee5a31f7067f3c742602c11555159d102aa38c00c03e",
  "dist/assets/Batches-Bd7bSFhU.js": "f9c3330d53b45ac13f422f300bcf0b2bd997fcafdf3ca795dad4d5bf0de48934",
  "dist/assets/Billing-CEle8ezi.js": "39265aeffb6ca4377919c8f517cf420b42186aa82fe575ddb70b0de458419d9b",
  "dist/assets/BranchSync-p8HPbI8j.js": "b9efeaf9c9b1b03083d6ec2e40eb0179d7707387964cd52cc5eb9feb2e5815be",
  "dist/assets/Consumption-UqCHbtqQ.js": "03412fa8f0a0fc22c471387d74b6250c3bf1c7a058686f3753e487fc548d6801",
  "dist/assets/Dashboard-odvnoelB.js": "745f199cccfbd1063b546907cec0b4f359ebf1e4760471caa0fe8001e821247d",
  "dist/assets/DataBackup-C2_uSncx.js": "8c01a898860d49645515eef6fb3cd9692743c756d674cac2160d5509dd7fb2a8",
  "dist/assets/DeadStock-C4Xdbdxz.js": "8cc202ad8505d7f73a939067b61508f74389ef911920b7857826e371af2593c5",
  "dist/assets/EwayBillPanel-CGXtiaLu.js": "27df15bfd135fdf6ce8638d26bc1bedd1f9ad66c0589b4ca2380392991234499",
  "dist/assets/ItemMaster-DkdTfq0G.js": "22befacc769ede317dd2f17f5f11f81d403bd5c0f07881a8f0972799ee556609",
  "dist/assets/Planning-By_itE2b.js": "2870578f53feba564564c60f0a792fc184902173f8bd4de411c9c370c932225e",
  "dist/assets/Purchase-x4_vz4nf.js": "5b1f6a699693aabc20371a0b1fadeeee6a54502efa37ecb250d887578ecbe41d",
  "dist/assets/Sales-CQvCx1mO.js": "2d78f6ffe4dacbeed172e31d5b54c82fd9492ed51efbcb4504772325458192a5",
  "dist/assets/SelfTest-CEREnowy.js": "b07d743e03427da3c53ed22268c40682d00ece8a7321423151a184c3d72694ac",
  "dist/assets/Staff-UHseYtOi.js": "0722f6bab144ae3c32e20966a02a3713ccba46760a6837f2074d1ea8e9c307fc",
  "dist/assets/StatCard-O7Qq_ikA.js": "ee831187a6fc9c537236f48601c1e1d80e861a8b3921eb59d1db24b70fe9c214",
  "dist/assets/ViewInvoiceDialog-zx_x9uZV.js": "c8f4cef38fb33cb89eeafc62a3ecac072c9871bcb47de66660754aef643bc833",
  "dist/assets/Warehouses-DXn1iyKR.js": "08dc5dd1a762b75654ff786fa71cda65d6419cc857b0f01ec2367e1bcbb3bea4",
  "dist/assets/activity-B3lq8k8X.js": "486f6634811a798e3afaf591f18b837b64e5665d0dbef586ffac8c31884f4ce2",
  "dist/assets/arrow-right-BJoik24a.js": "1e68b925dcfb051bdf1aa31a181225eed5bc85593b4a7c9c68cd1c5bff746ca5",
  "dist/assets/arrow-up-right-ZbDilymo.js": "300d5b4b1eb4e094410ededf7a5471f14ab665b162ff815325dca23cf2ef90c9",
  "dist/assets/card-BH9FpfCv.js": "bc77efd50be3f56dd0db6a811b87a1085346c2a0eb0867ceef9dd8dc23816373",
  "dist/assets/chevron-right-CKfg1o-3.js": "3f0cb2cb44c2297035313e02d2b39460eb65a79e63341360902d780dd87078fb",
  "dist/assets/circle-check-big-RVSeeXIC.js": "644852cff38b5b814715b83fe737a275a380e7cb76de42d8f23e715c90f5dbb9",
  "dist/assets/circle-x-BH0ZDjsn.js": "4f4264bdc737c860e74e7d0e568c77cd7bf98d7f067eb59b9010a1f463d36427",
  "dist/assets/cloud-upload-BVysC4hS.js": "26ce06dc81e9db55d1642b70a929cf2a9a016b6dba79be7c72616adc3bf58da9",
  "dist/assets/download-DT8raMFk.js": "3dc42dade4675875390a8241a69400afc35854e3d70a376a463f9da53099607c",
  "dist/assets/expiry-om7PE73M.js": "68f0822727d0cd1e7559348203eb39c696d00c4c2f2e4422bce703a586cbd193",
  "dist/assets/file-down-bGO1OSPz.js": "e1eb9d9075153cace7661aa00fd108b27155cf03dabc4b0b933070ca2c17d05c",
  "dist/assets/file-spreadsheet-LxO7dhio.js": "66084993f446a04eeb47497537c7f59c86e4cb574fed1b4ec926f1fc9933cc9b",
  "dist/assets/html2canvas.esm-QH1iLAAe.js": "061c08e50c0dc57b8d5e6531f0b8237a52a68b233260d49ab2f2c2906ad112c4",
  "dist/assets/index-CcVYhWmV.js": "2a77a7c4c9841332b88917d1ab2ba5287534015bfc960f9b439676f387d0e5e7",
  "dist/assets/index-h3SqQOW_.css": "2f59be6c21e3d977319a96978bd6cb8ffa73f1cfa6b7b0f192604e917ae15cf0",
  "dist/assets/index.es-7Rul8PGk.js": "43263e57e100115fd477bcd28de7fe3b81202cb3a472abf63d88e60c9301a667",
  "dist/assets/jspdf.es.min-BlK4_i0P.js": "b6f57a63ba32e078c0f908eb2e3eade3d34442ead791f264bab15dd5edc50e05",
  "dist/assets/jspdf.plugin.autotable-C84yQAbb.js": "e03d5f6ebe35a0c176fd9c77179d9681975b5c1ca94abf68b957ed9f9b200d16",
  "dist/assets/lock-zjNr31za.js": "beb3fb3128eea00ddcbda3286a8553853e104e098236e667d86ca2a1d7a1e171",
  "dist/assets/mail-CDR_vr3w.js": "dde15280f032d362578d73c6a976dd42c173919a720ce1baf1d228e36ed37f4c",
  "dist/assets/map-pin-CNDKAGHo.js": "b7cc28f741ddc9a4bceabf2313e0631eab79cc4dbbf7296af614394647a02318",
  "dist/assets/printElement-Bvw_FNlH.js": "46868aa62ca27b4ea9fd15ef067c33947a3b15e936694279a4c4499a8d09ff87",
  "dist/assets/purify.es-BKvm9NlY.js": "24e7f3c2678c36a7cf3e13d3bdc5a889852602a01256f9fa7ca39844faeaf128",
  "dist/assets/qr-code-DCdiBLjX.js": "231299f8418a2ae923b238f9dcf4aef40d4d835a36bf6e01e9627f1ffb0db4a8",
  "dist/assets/refresh-cw-V_yqFGUW.js": "429a535cf51ba706b295ee53602b0a45c13d5195381702165b07eb5f72bb9c03",
  "dist/assets/rotate-ccw-iy5KPiyd.js": "10eacf22ca1a1a90c97d219b425b45bccf32d06f31587e9e83521b916b21891a",
  "dist/assets/search-D1OmHp7r.js": "37a214d834a9432cc0f20a277adeca8efb06b18370f256a07092a378b3c3b850",
  "dist/assets/separator-P5v2K8tX.js": "b2d82c8e1e6b5cc39267797ccf2d1788fe8b0f5d41f1c2cfc4decb2e0b3a7ac3",
  "dist/assets/shopping-bag-tatJTYvi.js": "dcdabd1130206654262d48e78ed9e08503a5e68866bf6775a900c2a638c638c8",
  "dist/assets/sparkles-D5tD5E1Z.js": "77a841d6cd7d581dab7a128efe3db399e945e065809ec2550c8ca7e465ab52a3",
  "dist/assets/table-DdmaQ3hK.js": "bf361211028550a0029e11bd7984004d2fdb74e948d4f64d06ae4fb8a2fd9440",
  "dist/assets/trending-down-DVTDR-KS.js": "992c117f14b5a44a1aa7da714e905003ab038c18aea3c2f19929aaf4491f8eb2",
  "dist/assets/trending-up-CCZo6uJC.js": "da385a5091d3bb91d0bec58d822a16463d6f210ef9bec91c1df28a42765dbc2f",
  "dist/assets/vendor-charts-aCTrguwX.js": "eebb9df44fc462a659a3147e14243f9797f5235325744a6e6ea62d8a3fa777b3",
  "dist/assets/vendor-motion-CksWngRu.js": "44d406faa94c6a81c813ddf1bdbb7caaed88cf1942f3f1669995d8d2a5c4f36d",
  "dist/assets/vendor-react-EE0HwDJV.js": "ec71891a95531c89bb619726e1cd99570b512af70ab8505e1ff53b927548cc50",
  "dist/assets/vendor-spreadsheets-F6nn4PUr.js": "293f888740503c40b03beae8fb7b5a752afc90f43f9611d9f0468fb9ebd176b5",
  "dist/assets/vendor-zxing-BMKYUNi1.js": "41e6de2b29f15ecacae494ca9dbf7ebcc5bede46d0ef5789c9002274babcb91d",
  "dist/index.html": "84089a28518612c2540cf5001fc6e6ae14bb2377608cc4f13e385530b1d621e2",
  "docs/ewaybill.md": "087d76442390717d2e29aad8b4d7a8cfa9b4857ce01600dca434ffc6b9cdda09",
  "docs/existing-features-audit.md": "35c8cb1b49ff1b7ca895e9844affbdcf3fb86ab8dceb4c091b36c5c3b652e2b4",
  "docs/manual-vs-app.md": "09706260789188324c4a0b51724aaa5053f246b0cc47f449cebebea9c40facb9",
  "docs/permissions-audit.md": "f4ef9c1bc65c32f882bd7151e6dab86070f00e4be55d125d563257eb644c8c34",
  "docs/print-checklist.md": "d4b9cc4e0cf08d07635513ca2ca8ffb762c5b513ec29fdd23284ab5c0cdabe13",
  "docs/r1-checklist.md": "3ef7bbeb339cc3bd247c6cbc48dc084cec353301843962f7b49c1e868e31c76c",
  "docs/time-dependent-audit.md": "1121ad051c29c91fdaf5056c8be33c1da58bd784d37df21d0043c3d7ba248ec7",
  "eslint.config.js": "83d8d5817fdd8ac36714e41d3043bdea0951997b671566ddff447ecd9470774e",
  "index.html": "f881b16a4dbb1000441e64f095b6503f3873a0936af75862ea95c0590d061297",
  "lib/utils.ts": "7c8c3dfc0cdd370d44932828eb067ef771c8fe7996693221d5d4b90af6d54f2d",
  "metadata.json": "10a96e53d15c70df91644a3d46e261047aa39c3f544ba4b42b992a5f8506b556",
  "package-lock.json": "702c549a38be2f9a3dddd585e7f1feb0d990e2dbcd988c4d0b57e6fdb8dd902c",
  "package.json": "7b0135c18a19b34ee3ea3c3baf07c0ee3a19826300f4b8952253293a9f29e7fd",
  "scripts/check-bundle-secrets.mjs": "2af3e33438692bbbef4e8d300053308d7d47f786e4379b9aa3d262ec2784fbb3",
  "scripts/check-lockfile.mjs": "720e9fc78bd34be6fbabc23bb5ee064798d99c49567ce0811d596ce279f44f48",
  "scripts/check-no-alerts.mjs": "f798db4c625475a3857e3454e592e0d29f33600d87d9596e791760b89850210b",
  "scripts/check-no-literal-dates.mjs": "76dd57b2e8836d8d1bcc86ce18dbc2a6984f46869adff055bc81b3ed79254837",
  "src/App.tsx": "d6518e692a5733f4dc297afa7cbc5062b589c7862e612fc2eccb3732cf2fe195",
  "src/components/BatchImportModal.tsx": "5636ee9146af6e70d0fb1b99952d16d2e840f48d70163c396842e0da4a019209",
  "src/components/BranchSyncTransferPage.tsx": "d97886d4392099be3d42f0b915265b1a6c63811c4ed94357b6b5e1469f7929c5",
  "src/components/BulkImportModal.tsx": "6421b2e6d7bbba26d94772bcc9184b8c9860ebc89683ae90b9a71b8709330c9e",
  "src/components/CategorySalesPanel.tsx": "6e29edda36c8f3287435fb2f6eb330b0a3a644a6e5050aee4c6ee6a2ef2e4cb7",
  "src/components/CustomerHistoryDialog.tsx": "ac6159442b5d459cb46a63f0144337db85131edc9d35384a89abbc0fcb6cf625",
  "src/components/DeadStockDamagedPage.tsx": "199ad753de7c27fcf417c8e96b021c3e246cca04aece883a5001249adc7a3cf1",
  "src/components/DeliveryChallanModal.tsx": "2869216eb7d036c4837d7257856d46ad78eddafccbd1e18830c9d881e03c3702",
  "src/components/DraftPoDialog.tsx": "4537ba1ad066c6c2c0ea41e054eca4b0b8c1320c33206d2ba2d34d6749822d49",
  "src/components/EasyTaxFilingPanel.tsx": "6ca15a921aa4ec4598a8e99895a6337b789a3ad13d926e630e718213c9750ae1",
  "src/components/EwayBillPanel.tsx": "a8e0549f82ee74e135a1fe6d3a8730e054aff4352cf51e9dab97c12f85c88bda",
  "src/components/FifoValuationPanel.tsx": "f40539e4e7b5a2642739093815b306fd6f74997a67d08bca7220021c6140af81",
  "src/components/FinancialReportsPage.tsx": "8764820dbe08c8a39d162a193447ff5448c8021c2c9263c420f8dbe8d5252053",
  "src/components/NotificationCenterPanel.tsx": "b87732b5e6bd6b0a09077dcd0c605adb0daf4bb58fec0c48e6a49bc6b02536f1",
  "src/components/NotificationSettingsModal.tsx": "9563d9c22164adc1fe949db8a5ac5cdf1a5787f549a6bb32d8bd061f6c5f1342",
  "src/components/ProductionReorderHistoryPanel.tsx": "cad39ccd22a979762a0e8bf1bbd987000de7d6bada45f1cbdd3ba5923b826345",
  "src/components/RoleStaffManagementPanel.tsx": "364b4fde302fe63d229b487fc40cabb3c545a1542d1a62926be1d552cf56a819",
  "src/components/SalesForecastingPanel.tsx": "eaa9d2e8ec029ccc63246f6683d0f69e3ba8d4e8c503b3adcc84d238b01efed8",
  "src/components/SelfTestPage.tsx": "5b798f25a8959763c3512ae66d2aa8caded67c2ed7a83836a06c613d504da737",
  "src/components/SplitMergePanel.tsx": "5f5a1b57286e654950c01955936495411f3f39b93d6eab5ea3d81536ad45bde7",
  "src/components/StockReconciliationPanel.tsx": "922ec9612f8f483b1afd5e2f58ac4c0b012a7ef2fa98b30507d9ffc11629786e",
  "src/components/StockReconciliationPreview.tsx": "bc055521c42d6e4f8c245f841165ef4365eaed5540470c66c821bed821d419f8",
  "src/components/TallySyncPanel.tsx": "93a242203de386453e812752ed20f378e7775cd84feb00fc4482e67c2294dcf6",
  "src/components/shared/AddItemDialog.tsx": "9702c7ec4c6b1cb64594a5de442114dfddd14fb9c677a3e1bc05d99c78e97afe",
  "src/components/shared/BarcodeDisplay.tsx": "7a3218b2c8cfc20e6b5751094f63546066df82bf953fa851266744915ec32052",
  "src/components/shared/BarcodeModal.tsx": "1a5219b4272b787eedac09fff569ffdfe46949eb948d9e74713c4d7fcb0c2cdd",
  "src/components/shared/DocumentActions.tsx": "d46575399b266e0c5e9802da22718802cea4643121cb2665b698e551f5edd092",
  "src/components/shared/NavButton.tsx": "2cfcd120b1c37cdd362802ed1d4d0aaf46dd7049a9f008b2450ffd5c87d319d2",
  "src/components/shared/PageErrorBoundary.tsx": "168d7accc28694c36c8f7e99d96254c45eaa5ccca8238d4b6f547fede4caf25e",
  "src/components/shared/PrintLabelsDialog.tsx": "53c138fa1a47173af6f75ce8b4ea95c26e01eae0bbaaad1516180ddee8d8ae14",
  "src/components/shared/ScannerDialog.tsx": "20de4bbfb1ba4a91a3f5c4270c8c1dc2c70624bd0bd309f49bcd4f2338a9bd37",
  "src/components/shared/StatCard.tsx": "16a672a44ee3d93f9060eee3e3146d6de761a3c5b27516bab0f8a419956bb6c6",
  "src/components/shared/SubTab.tsx": "b809e474e48e3814b771151fab86da3c4c80ff3522d81f53cb4552894812dfd7",
  "src/components/shared/ToastHost.tsx": "8a12d4bd3845a0a8b4c768c90197b2c2941ed8f93a8764eaf4171d25b61f4f01",
  "src/components/shared/UpdateStockDialog.tsx": "e67849774af24e71e3efbc18894d811fa32ea64e354a1f214b0ae019690ae55b",
  "src/components/shared/ViewInvoiceDialog.tsx": "c1b40109dfa50779b51a6ccd7624376968bae07cd1e2a4a80934251bd4b0e12d",
  "src/components/shared/WhatsAppReminderButton.tsx": "dc743960df8b066307984293bacd00609c5c3dc1f551e403a21848becae9e66c",
  "src/constants.ts": "caba3f8b80117c848391b7e37a04beecee5cebb6285cb7cb562014498e075bc2",
  "src/features/import/sampleFile.ts": "04253519fbb64d2c18c3c1d1b90f831c97915521d4a52a37c9391a7204332188",
  "src/hooks/useInventoryStore.ts": "bec1c7519195ed11efadc0ce5b3e315aee0504ec6425ad8cc7473fba7dbfbf85",
  "src/hooks/useNow.ts": "137850b6ca23bb71335da2ad0d86054f6452b2e5ac3405d805b2a26ba8175ed7",
  "src/hooks/useWedgeScanner.ts": "9123b8f821337b00b16bc839a5963efc87238ce673efddd5e2f0d4d249be4b4d",
  "src/index.css": "b9a65afe5516e57e99665ea813c5cbe27798438168664439f91938ada628ed86",
  "src/locales.ts": "deee2b01284a0c274063037f5b44df687b00ef816323170df444e19f04475bf3",
  "src/main.tsx": "5580d48b0fec68698a113d45a640b88d479dc35eb1f4b87c51f67c6cc81cee9b",
  "src/pages/Adjustments.tsx": "dd586a63d2c2bccc2ae8801f24039bf47c65fcbe78f1b4a01b30ae76ec26fbdd",
  "src/pages/Analytics.tsx": "2f04e20eb5dcd9f9ecccae09d33c346e454867288d321b9c6d469edf7980245a",
  "src/pages/AuditLogs.tsx": "bb477cb60de2862c5f749ed1dd7edb3c8793acf4c852c68f25fca5add1f0758b",
  "src/pages/Batches.tsx": "d179e74280ee973fdb5f81b7a37a95bbe557bd98bc989747430260b1b01a4f2e",
  "src/pages/Billing.tsx": "7aaabe92f27c10f16a00773c0def12491f304732c01eb1d21ddc713b2d4fa612",
  "src/pages/BranchSync.tsx": "d1968e369c2f0c1b2d239ad3e305507f65ba8d96e8570be69b7e4478b445e027",
  "src/pages/Consumption.tsx": "651a315f2ff7aebfc50fe500c27055d23e2782d511888d8330554ff6be84ba8f",
  "src/pages/Dashboard.tsx": "0cd49b759769bdc4fc339ba0d06d8fec862af0ffcfcba11d23b7ae2b83d7e560",
  "src/pages/DataBackup.tsx": "976700d1bbcf925f0aba61b2cab1b4f57d7dfbd8f8647c353bb6740cac5d1737",
  "src/pages/DeadStock.tsx": "649ff3505b6b0cd0295d11e4410cded450ab6382b30f0117aab196678bcaf623",
  "src/pages/ItemMaster.tsx": "75a9a0577a15e12dfeabc9fd619526eef93f8c3eab6c73dd5a2650587a047df3",
  "src/pages/Planning.tsx": "2914e6dafc33cad107fad1eabef62b5cb3c685bd4f24f5c02d3425d8353d00eb",
  "src/pages/Purchase.tsx": "4c130bfe74f47fa88a97fbbffca695c6185ed8b3320266d9cc1149a7de61789b",
  "src/pages/Sales.tsx": "dd9541afd8b6d06cd95387967b9c2c4adab3271b4fd9243399d731f9ee071fce",
  "src/pages/SelfTest.tsx": "8250436b8ee31176c3424dc201439db45d7627569bd1a68a71a7d216858f98a2",
  "src/pages/Staff.tsx": "c83365af204a7e5ffdffac84c6140510aec67cde00a83cbb9486489bc26b45ce",
  "src/pages/Warehouses.tsx": "d81c9c34696025dc49c80401fc11ec3733774e5645967c06fe3454922df9531f",
  "src/persistence/snapshot.ts": "2788e192db16c4f5f887c8b68b45ef4fb035f4969a0b44aaf324807fdbf4f87a",
  "src/persistence/snapshotStorage.ts": "9cd712246c5a857961be9e160b1d07e8fb54a52db11c013aff6a069228804303",
  "src/repositories/memoryAdapter.ts": "c71bbd13888fd8456d8b15b465ae249a53f7140f112023dcead6f53e071545fe",
  "src/repositories/types.ts": "b5c01f4f4c0f643860fcdb529941314e403dc1ac582c6cd7c4353193857d9c0f",
  "src/rules/__tests__/clockInjection.test.ts": "05822deed4875ffe84d0d698e44dd4c8ade655065b8ff2b943af1c6f60e8e93a",
  "src/rules/__tests__/ewayBillRules.test.ts": "e6c701ba53b12d61c547136ee8586a820dfb3b7f1d17c1c195a9c0242b4dea23",
  "src/rules/__tests__/i18nParity.test.ts": "30f86f9dfafee766a9b1355574fef097f75a6da09e544a7ba62e7584f56c0d35",
  "src/rules/__tests__/manualExamples.test.ts": "11419b4bd7f2b8c9d46bc4a47964c08e4db75578b8bbf4bf360622b7c1e11802",
  "src/rules/__tests__/scenarios.test.ts": "89492ede172bf495a68c651bef528ad5557a2a0439a97991baccf463036adf2e",
  "src/rules/aging.ts": "b60146bc087c73189877e8e162bc502259f2fe85d91a852e45f6954ca493eb05",
  "src/rules/audit.ts": "60149f6b632b18d807fcfce8e58965fba933602ef7d1fac8305f0c20063ac9c9",
  "src/rules/barcodeGeneration.ts": "6ca7d6b8404965ffb37f392c535932c37523a6010c6210b5f1cada1b03a01e4d",
  "src/rules/clock.ts": "1675d0cb05e98727d45f29a0bd497d2a8d4898bc431c790387ad31d980fca530",
  "src/rules/derived.ts": "48f173fa99abf13f7bf9abf9720d6c5041228376a2e8bdf1b71b8c38839bc604",
  "src/rules/einvoice.ts": "c201c2c0d54c55d63d1ddceb9bdea0f6082a86cc096a55d3056f3adffa60b277",
  "src/rules/ewayBill.ts": "3be16aca3fc99b0f853b99def4b49954796eaf6ed860fbf56b009d927b1da197",
  "src/rules/expiry.ts": "1ac1a5209247a77ffe3522d9424562f708d226327bf2cfe21ff3df519b34f174",
  "src/rules/gstRates.ts": "9089e2e7be3140fdcf0698f6e61aa9324b3d6c37bd5e80088a83e2de966439fd",
  "src/rules/invoice.ts": "7ff86b524b4f43f2b77288afdfbd6ac13c1e8bb09b200d48a29342ec8836d474",
  "src/rules/paymentReminder.ts": "680911c3c06c3b917fc1e053751fba784380112943bf4b8e34b759110bdb040d",
  "src/rules/permissions.ts": "f0dfb16852672716dce18a221d6ce7db451f7c639d92241c136fa21278859d39",
  "src/rules/reorderPo.ts": "540fed71b2d09c4f11553c4c35320988acdd00941554c2369808383c96983d1c",
  "src/rules/scanParsing.ts": "d0a328f146bd28e9d921a20c50681ccf5696ef38052e360c133684d3b3e5fb69",
  "src/rules/stock.ts": "d7a3263e16d377b7f32a859a2fbacaff1d5367a0ff3f036415f8decef684516c",
  "src/rules/tax.ts": "86e6dc057e7c0583ee1ae5a1ef83fcf519bd0bc8256b87371a43f54712c26f67",
  "src/rules/valuation.ts": "03f7b5151f325e4b44a07852383691a124cea6fbb60cab863bb6330e6500fde3",
  "src/rules/wedgeBuffer.ts": "c100d9ea03724893470d98a87d1d3632247daa47004b0d4ff1db1c9965b9fd59",
  "src/services/barcodeScanner.ts": "5bce5c732e9d5a1ce8c181066602186073c133981ac556d0e6903d11ae75044d",
  "src/services/ewayBillProvider.ts": "75f00a4bce5f7d757d6863b552f74346fb46f21b47ae5b647f904d84e4a306b0",
  "src/stock/ledger.ts": "37dda5207f0e4246be5321c327b0d1dd29bc15b8af70d84db2128ade9ecae1bb",
  "src/stock/model.ts": "acfd6a040007b1ccf2fda7417d07b138c7f6f5540191b07755027b5897035125",
  "src/stock/movements.ts": "082d9cc6425947183eeeff83ab97f20116c4a16440644c1e3684c2102dfaf5d1",
  "src/stock/reconciliation.ts": "bca2857e14b88f2a4f15483f7c3aa6d3747ffa50a015acb46c1013ccd6812cd6",
  "src/stock/reconciliationReview.ts": "9cc0c977976acd71e85c4a96b80e80303a46e78069d7ea707fd7387172cef714",
  "src/stock/selectors.ts": "d668eb6b4fe93b0d4b559d9494b38be3e29e8c09661a2d7c03e77aab2c789d1b",
  "src/types.ts": "2667640bc7a226a92d7878a19edda16f5f7984e9ce1e27c1652a97436a55744e",
  "src/utils/barcodeRendering.ts": "c203efdeaa20b09c6bb385b8c4bd4787f4eb4eb2ad6af00c01f73b7ae8685460",
  "src/utils/batchImport.ts": "385095b9274cf3141a2ee5c68a354e6abb0908766c419e58203e58f702d935d1",
  "src/utils/bulkImport.ts": "cbf3755c59059095fffcad32f00bf98cd31afb5665b08f0a73ee83e2bee05b52",
  "src/utils/documentPdf.ts": "a5c33630bb87a2227b52ee112911ae65af083216e7fc3c8a901ccc212c3fbf81",
  "src/utils/lazyWithRetry.ts": "a93cd9e08c9cd44d59abd3ec6b4e7122c85bd40d4143f352ed578efe6b33bd0e",
  "src/utils/notificationCenter.ts": "a74810c985e310cfa889fac6f640e837033957eefd9b153f28dd84525f92df8e",
  "src/utils/printElement.ts": "b94a533b0e99a3111f4c3ea73fb52f284f013febffce0a7937cda648de7b04a4",
  "src/utils/toastBus.ts": "041a03460352dcac5f4994c2e9bd9c1b4432e219db0172b84196cf9082aa68f3",
  "tests/acceptance.test.ts": "2f36e2b411506e7623dd5d4944d37c787a4ed724714522f19f1b54d512db2fd3",
  "tests/actionGate.test.ts": "14cfca7123cc607b84de9dcfa7858c7a61b0d138bddbcac8467b8922eef8e794",
  "tests/alertAudit.test.ts": "9da5059677bfc6cb9ecd89318bce0489be272a00977bcd0b3e7c1e7a54f3ba49",
  "tests/barcodeGeneration.test.ts": "50e63ebca72dea6d3911be6a1263e3ee75040a4b2257a0b91fa1b17a109ad142",
  "tests/barcodeScanner.test.ts": "4cc39e6b66fceea8147cbf81d3819f3c490b52bb58b4fdfc577b08c99fc6caf2",
  "tests/batchAcceptance.test.ts": "7e0b8edef6356871551fb29783fef4737c19bc5f17da1cd62f47aad7665d6047",
  "tests/batchImportValidation.test.ts": "0fdc6b91060cbb56511660b0db9e2e50d3fd80958464a6359a089cb193d44d55",
  "tests/bulkImport.test.ts": "5b5a5077185bafcd318d7cc0b421fc7c70536ee01c5d952dcd93f11b990b31c9",
  "tests/bulkImportValidation.test.ts": "80e183f33babdd2381460cd8c5d3f105a2481dd029e8553421b39a1db09d7703",
  "tests/bundleSecrets.test.ts": "d9144bee49c03112dadb28b61cef71b2ddcaffefac5cded7b15cc4cc8d3ff095",
  "tests/dateAudit.test.ts": "a984f0600d4acd5f0992800d8302b10043433190b864e7805c4f5d047fd18de9",
  "tests/derived.test.ts": "7f96257e21880167c719320f6d41d489bce2742504c32df6d56948b5d30fab46",
  "tests/einvoice.test.ts": "abb0bc5780d2ef41a04b6fafa4ed3312287f6d6e0ac43ff94f82479adcd1969f",
  "tests/ewayBill.test.ts": "fa908dc634e62854cf9977129b70670a2ee6402a5ef824f2f39f91ca991c6bd8",
  "tests/gstRates.test.ts": "0cec5b0265404e33077a5afdf9c57775743d126126a0e8ddaf90fe4974487403",
  "tests/gstinAndNic.test.ts": "51bcff53ea344e9969ec80d370cafce9f5b3748a642a76de3e77e14ad2b70f02",
  "tests/lazyWithRetry.test.ts": "42b5452a377f707e1e40cd236cee1a1c2a9a43c69974a6bb363e6754cb375b5c",
  "tests/lockfileCheck.test.ts": "91c3b324239e8c379442843215adf791543aa7c4544313f6e5ce77f9e29c5a39",
  "tests/mergePlan.test.ts": "3a0555a0a7f8f0f65fcd468f5a015fbe8e2edeee304003ca32a5ce8ed0f0a36c",
  "tests/notification.test.ts": "1c9ce45f448bdd86cb94dd208ffae0c152d71658e69988a02d178bd498d6d9f1",
  "tests/paymentReminder.test.ts": "a98e6d985d16a0b14fcd7196468db6545df9c65d94ef67d4b282aa52553558eb",
  "tests/permissionsMatrix.test.ts": "9d26bc54a74c658c47afb6f490007800a7468a3197380c00355b78645bc5f188",
  "tests/printElement.test.ts": "854fd0d8a7777ecab67a0e71e5922d744d2864b16b7145a29a97ffac96fdab6e",
  "tests/relativeSeedData.test.ts": "424e6f164922d30de87970bcf3435b82a78585bd01b987fb11129467fffd8a95",
  "tests/reorderPo.test.ts": "a4d622af6c25e718ac53fd7ef62dd9f7f03871f62465f48b3fe1748c378ce303",
  "tests/roleEnforcement.test.ts": "cd5d9bcaee3b6d33e5d27843c6d398fa4df2dddf6535c0f555919203e8830be4",
  "tests/sampleFile.test.ts": "ed24b13178d3193e123ac9b2f1ae554a9ae8bc93fd2612da5fe072a527076527",
  "tests/scanParsing.test.ts": "e130915ba63f2949065387fd687936bd11a6e3796024f9ba53c84c2570960471",
  "tests/snapshot.test.ts": "7ce91ac20b225a29550b06b59a0ed6810ab5c62741c65cf9d935da961e78ff2b",
  "tests/snapshotStorage.test.ts": "16a4e6d793eed3ac7db566ca40eb85dfc4c26d10d7aa84ef41a5a8cca62ce856",
  "tests/stockCheckpointInvariants.test.ts": "4b09e68da02369f3b04c2ffdf73927bb440eb156756ec5cde20b897dff244b9d",
  "tests/stockLedger.test.ts": "9acf80fe07829923f5242a2033084267c92710e380b543e7b63985cd4513efed",
  "tests/stockMovements.test.ts": "f7645a01fe53814e541bda6cb98ac7b14f70410cb57a37b69dcbd2c20b8c7d80",
  "tests/stockProjectionInvariants.test.ts": "f0f91549f23786328339e30e4b873c43b5fcdea06557d4f81fd78b34e1a5e55f",
  "tests/stockReconciliation.test.ts": "aecb71bab614f11e03ac4c8b6b4472ada5e837dee85023a943f16cb69d69dfe4",
  "tests/stockReconciliationIntegration.test.ts": "4c591e106fe77447a08f61262f1b5b196b84f2fdd30577b3aff4008a6b516f68",
  "tests/stockReconciliationPreview.test.ts": "bb54c16450b079fbc420b69e21499f412a440c584eb5101b0ff3d2573c2a211c",
  "tests/stockReconciliationReview.test.ts": "7d20529f28e1bfd35e291dd591e458c1cd5e1b956d3cf43495ff9f1f8ae50ef1",
  "tests/stockReconciliationSession.test.ts": "20a5c865dcd993f69a70b2403e2e0d67030234227821c3305f247a70b179780c",
  "tests/stockReconciliationView.test.ts": "fcc0c756f279094e151aa4a9f446f1717d0705f38fc9f41684830ae418f58737",
  "tests/stockReplayInvariants.test.ts": "26b7b93431b2ec36e5201a4a1cf07ee27c313f7c07887ce2c923f85a4c7f035f",
  "tests/stockSelectors.test.ts": "2febef7dd807f883bedeacc833b24073e9201b495dccb09dc7e5dc2d569b70fa",
  "tests/toastSystem.test.ts": "3e911b367405ea3ea5dbd467d99dc56ff43d201fa5f8cd6713edcbdeafb8dae8",
  "tests/wedgeBuffer.test.ts": "6ffd9f3fb9e78509b026dbfd5ee696a7a55bea2a040cfa7d0dff7a79afa444cb",
  "tests/wordingAudit.test.ts": "103899663f8d4216d8b7ba27eadd5ca31dfc72abe27f381af1ff0e59001c15ae",
  "tsconfig.json": "e93e15c3794e43a117964ea191ae985cbedea70c41d3d82b2e20aa8d07374fe4",
  "tsconfig.tsbuildinfo": "c246d6105734fbe6f121aa852c4244b4ff175e547a7e4b3314d4f48dab8a2496",
  "vercel.json": "0ecff71cc2ad5da02ba9cdae5333431044f59c4b7f9376e50356e856fec2e20a",
  "vite.config.ts": "4b09bb8d796cce40a12c16412c79651003c37bb80a937e9ebecc8e80e019ec08",
  "vitest.config.ts": "60939bb5e8c671a73467d3d50d76aec61b64c54ceeb2672749917a74310d6b9f"
}
```
