# P0 issue 1: clean installation reproducibility

Status: implemented and verified; stopped for user review.

Date: 5 December 2026. Scope: the uploaded ZIP workspace only. No GitHub access, repository operations, commits, pushes, or branch changes were performed. The directory name comes from the uploaded archive; it does not establish a connection to the user's `inventory-development` branch.

## 1. Root cause

The supplied npm lockfile contained the direct dependencies but omitted transitive package records, predominantly native optional dependencies for other operating systems and CPU architectures. A fresh installation using only the original package manifests failed with `EUSAGE` and 71 missing-package messages. Affected families included Tailwind Oxide, esbuild, Lightning CSS, Rollup, and fsevents.

The existing lockfile checker compared root declarations and direct package entries only. It therefore reported success despite the incomplete dependency graph. The evidence establishes the incomplete lockfile; it does not establish how that lockfile was originally produced.

## 2. Files modified

Exactly three existing project files changed:

| File | Change |
| --- | --- |
| `package-lock.json` | Added 77 missing package records, including dependencies of the restored records. |
| `scripts/check-lockfile.mjs` | Check ordinary and optional transitive dependency references, resolving local, ancestor, and root package entries. |
| `tests/lockfileCheck.test.ts` | Added five regression tests; this test file now contains seven tests. |

All 334 original lockfile package records remain exactly unchanged. The repaired lockfile has 411 records. No existing dependency versions were upgraded. `package.json`, `bun.lock`, CI configuration, and all application source files retain their original uploaded contents. The review document, patch, and validation logs are delivery material outside the project source changes.

## 3. Changes implemented

Repaired the lockfile in an isolated directory containing only the original manifests, using:

```sh
npm install --package-lock-only --ignore-scripts --include=optional --no-audit --no-fund
```

The updated checker detects missing records even if the current machine already has the corresponding package installed. It accepts valid nested and hoisted dependency layouts, handles scoped package names, rejects incorrectly resolving a dependency from an unrelated sibling, and permits absent optional peer dependencies. It checks structural completeness; `npm ci` remains the check for npm's complete dependency resolution and installation rules.

Regression coverage includes a missing foreign-platform binary, valid nested/ancestor/root resolution, an unrelated sibling that cannot satisfy a dependency, a missing ordinary transitive dependency with its owner identified, and removal of a native package from an in-memory copy of the actual project lockfile. Tests do not edit the project manifests.

## 4. Tests executed and results

Validation environment: Linux x86_64, Node.js 24.22.3, npm 11.19.1. Final tests used the repaired lockfile's installed versions, including Vitest 5.0.5 and Vite 6.4.5.

| Check | Result |
| --- | --- |
| Original manifests: fresh `npm ci --no-audit --no-fund` | Reproduced failure: exit 1, 71 missing-package messages. |
| New regression tests with the original checker | Four defect-detection tests failed as expected; three tests passed. |
| Targeted test file with the repaired checker | Seven tests passed. |
| Repaired manifests: fresh `npm ci --no-audit --no-fund` | Passed; 333 packages installed. |
| Project workspace: `npm ci` | Passed; 333 packages installed. |
| `npm run check:lock` | Passed. |
| `npm run typecheck` | Passed. |
| `npm run lint` | Passed, including the existing date and alert checks. |
| `npm test` | All 340 tests passed across all 38 test files: 335 existing tests plus five new tests. |
| `npm run build` | Passed. |
| `npm run check:bundle` | Passed; scanned 60 generated files using the existing checks. |
| Original ZIP comparison | Exactly the three project files above differ; no original files are missing. |
| Manifest stability after installation | Project manifests match the repaired clean-install manifests byte for byte. |

Native installation was executed on Linux. Windows/macOS package records are present and foreign-platform handling has regression coverage, but native installation on Windows or macOS was not executed. npm emitted environment/configuration notices about `http-proxy` and install-script approval for core-js/esbuild; installation and all project checks still succeeded. No npm security-audit result is claimed.

## 5. Transfer and review

The companion `Inventory_Management_P0_Issue1_Changes.zip` contains:

- `changed-files/`: only the three modified project files, with their relative paths preserved.
- `review/`: this report, a unified diff against the original upload, verification hashes, and command logs.

After review, copy the three files from `changed-files/` into the corresponding paths in your local project. If your local files have changed since the upload, compare the supplied diff before replacing them. Run `npm ci`, then the checks listed above. Any transfer to your local `inventory-development` branch remains your action.

The archive excludes dependency directories, build output, local caches, and application data. The original uploaded ZIP is unchanged.

## 6. Remaining issues

The clean-install failure is resolved in the tested environment. The following P0 work remains untouched and requires separate approval in the requested order:

1. Stock consistency across inventory items, batches, and warehouses.
2. Transfer, sales, purchasing, and production validation.
3. Autosave, persistence, and backup reliability.
4. Duplicate IDs and snapshot recovery.
5. Split/table billing and payment recording.

No application workflow fixes were attempted in this issue. Passing the existing suite does not resolve the separate defects identified during the audit. Work stops here pending review and approval for issue 2.
