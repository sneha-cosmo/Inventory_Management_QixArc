# Item Master categories and subcategories

Open **Manage Categories** inside Item Master. Staff can browse the hierarchy and item counts. Admins and inventory managers with inventory edit permission can add, rename, describe, archive, and reactivate categories. Use the item row’s **Edit item classification** action to change its category and optional subcategory. Item Master filters include historical classifications and uncategorized items.

Names are trimmed and compared without case within their parent. Archived names remain reserved. Archiving preserves existing item links. Active children of an archived root become unavailable for new assignments. Reactivating the root restores choices for children whose own status is active. A subcategory can move between roots while it has no item references.

Supabase mode uses the existing authenticated connection. Only category management and updates to existing item classifications are enabled as connected writes. The item-create dialog and bulk imports retain their existing availability in the local workspace. Classification writes update only the two classification columns. Category edits and direct classification changes wait for database confirmation. Offline mode uses the existing snapshot and IndexedDB autosave. Backup merge keeps current records and remaps both levels for newly imported records. Legacy category-only records remain readable.

## Migration preview

`supabase/migrations/20261214000000_item_category_hierarchy.sql` extends the existing categories table with an optional parent, a description, an active flag, and an update token. Items keep their root category reference and gain an optional subcategory reference. Composite and restrictive foreign keys protect associations. Triggers enforce the two-level hierarchy and coordinate archive changes with assignments. Scoped unique indexes reject duplicate root and sibling names.

The migration preserves existing IDs and item classifications. It checks for pre-existing duplicate or invalid root names and aborts for review if it finds any. Staff keep their existing read policy. Category writes remain restricted to admins and inventory managers, and authenticated category deletion is revoked. The RPCs run with caller privileges and check for stale edits.

Apply the migration in an approved staging database before enabling category writes in a Supabase-connected workspace. An unmigrated database still serves its existing category-only data. Run `supabase/tests/category_hierarchy.sql` against a disposable migrated database for constraint, stale edit, stock, and role checks. The fixture transaction rolls back.

## Rollback strategy

Prefer rolling back the application while retaining the additive columns and data. Keep the database guards in place so older clients preserve newer classifications. Back up categories and item classification pairs before any database rollback. Dropping the new columns discards hierarchy, archive status, and subcategory assignments and requires explicit approval. On an approved database copy, remove the new RPCs, triggers, indexes, and constraints before removing columns. Keep the original root IDs and verify item associations before restoring traffic.
