# Phase 2 integration review candidate

This checkout is a test assembly. Its parent is coordinator commit `d74fb945f852472f9df7cf550f41f8b2159031b2`, which descends directly from the reviewed approval engine `8759df7b50027894bc22fc9e4903964b7397f2aa`. The feature files were copied from the following commits without a Git merge.

| Feature | Reviewed source |
| --- | --- |
| Stock Take and Variance | `7b7de9e80fab28ddd3b63bc9a04087df69c8afa7` |
| Sales Returns and Credit Notes | `e484eceebb6dc6034d0c7d5f97f37923b6054f7f` |
| Purchase Returns | `fdca58bd4119231feacc938449d42d9925ca2c33` |

The standalone registry in `src/services/phase2Policies.ts` type-checks the actual planners against the shared snapshot schema without casts. Production screens and commands do not mount it.

| Policy | Maker grants | Posting grants |
| --- | --- | --- |
| Stock Take | makeAdjustments | makeAdjustments |
| Sales Return | createSO | createSO, makeAdjustments, recordPayment |
| Customer Refund | recordPayment | recordPayment |
| Purchase Return | receivePO | receivePO, makeAdjustments |
| Supplier Settlement | receivePO, recordPayment | receivePO, recordPayment |

Reviewer access uses the existing Manage Audit Logs permission and a different operator from the maker. The sales return and supplier settlement policies require all listed posting grants. Existing grants were not expanded.

The combined tests exercise real policies for approval and rejection, stock adjustments, mixed and full sales returns, a customer refund, a purchase return, supplier credit and refund evidence, interrupted writes, idempotent replay, and backup preservation. A supplier balance projection now applies credits against a payable and refunds against net paid cash while leaving original invoices and payments intact. The two pure purchase planners now also reject an incorrect workflow kind or an unapproved request when invoked directly.

## Before live posting

- Mount the feature panels and the shared workspace adapter only after integration approval. The application must apply the committed snapshot and revision before any editor resumes.
- Use the credit-aware projections in Billing and payment-entry validation, aging, reminders and adjacent reports. Existing balance consumers continue to use their prior logic in this candidate.
- Mount the read-only return quarantine panel inside Dead Stock. Do not feed its records into legacy adjustment or repair callbacks. A future approved repair or disposal workflow is separate work.
- Recheck real UI authorization with the chosen roles. Combined sales-return and supplier settlement grants can require an admin under existing role rules.
- Inconsistent item, warehouse or batch evidence continues to block affected stock postings. The existing sales warehouse aggregate discrepancy is outside this candidate.
- Backup export and validation retain posting effects and receipts together. Additive merge requires compatible posting history, and full-snapshot undo is blocked once approval history exists. The native smoke test uses an isolated browser profile.
