import type { Category, InventoryItem } from '../types';
import { can, type UserLike } from './permissions';

export type ItemClassification = Pick<InventoryItem, 'categoryId' | 'subcategoryId'>;
type CategoryProblem = 'categories.invalidName' | 'categories.invalidDescription' | 'categories.invalidParent'
  | 'categories.duplicate' | 'categories.referenced' | 'categories.invalidClassification'
  | 'categories.inactiveSelection' | 'categories.permissionDenied' | 'categories.saveFailed' | 'categories.stale';
export type CategorySaveResult = { ok: true } | { ok: false; problem: CategoryProblem };

export const categoryNameLimit = 100;
export const categoryDescriptionLimit = 500;
export const allCategories = 'all';
export const uncategorized = 'uncategorized';
export type ClassificationFilter = { category: string; subcategory: string };

export function canManageItemCategories(user: UserLike | undefined, remoteRole?: string): boolean {
  const role = remoteRole ?? user?.role;
  if (!user || (role !== 'admin' && role !== 'inventory_manager')) return false;
  // Connected catalog RPCs are the only write exception to workspace read-only mode.
  const catalogUser = remoteRole ? { ...user, role, readOnlyWorkspace: false } : user;
  return can(catalogUser, 'editInventory');
}

export function normalizeCategoryName(name: string): string {
  return name.trim().toLowerCase();
}

export function isActiveCategory(category: Category, categories: readonly Category[]): boolean {
  if (category.active === false) return false;
  return !category.parentId || categories.some(parent =>
    parent.id === category.parentId && !parent.parentId && parent.active !== false);
}

export function normalizeCategory(category: Category): Category {
  return { ...category, name: category.name.trim(), description: category.description?.trim() || undefined };
}

export function validateCategory(
  category: Category,
  categories: readonly Category[],
  inventory: readonly InventoryItem[]
): CategoryProblem | undefined {
  const normalized = normalizeCategory(category);
  if (!normalized.name || Array.from(normalized.name).length > categoryNameLimit) return 'categories.invalidName';
  if (Array.from(normalized.description ?? '').length > categoryDescriptionLimit) return 'categories.invalidDescription';

  const previous = categories.find(row => row.id === category.id);
  const parent = categories.find(row => row.id === category.parentId);
  if (Boolean(previous?.parentId) !== Boolean(category.parentId) && previous) return 'categories.invalidParent';
  if (category.parentId && (
    !parent || parent.id === category.id || parent.parentId ||
    (parent.active === false && previous?.parentId !== parent.id)
  )) return 'categories.invalidParent';
  if (previous && previous.parentId !== category.parentId &&
      inventory.some(item => item.subcategoryId === previous.id)) return 'categories.referenced';
  if (categories.some(row => row.id !== category.id && row.parentId === category.parentId &&
      normalizeCategoryName(row.name) === normalizeCategoryName(category.name))) return 'categories.duplicate';
}

export function sameClassification(a: ItemClassification, b: ItemClassification): boolean {
  return String(a.categoryId || '') === String(b.categoryId || '') &&
    (a.subcategoryId || '') === (b.subcategoryId || '');
}

export function validateItemClassification(
  value: ItemClassification,
  categories: readonly Category[],
  previous?: ItemClassification
): CategoryProblem | undefined {
  if (!value.categoryId && !value.subcategoryId) return;
  const root = categories.find(row => row.id === String(value.categoryId));
  const child = categories.find(row => row.id === value.subcategoryId);
  if (!root || root.parentId || (value.subcategoryId && child?.parentId !== root.id)) {
    return 'categories.invalidClassification';
  }
  if (previous && sameClassification(value, previous)) return;
  if (!isActiveCategory(root, categories) || (child && !isActiveCategory(child, categories))) {
    return 'categories.inactiveSelection';
  }
}

export function matchesClassification(
  item: ItemClassification,
  filter: ClassificationFilter,
  knownRoots: ReadonlySet<string>
): boolean {
  const root = String(item.categoryId || '');
  if (filter.category === uncategorized) return !knownRoots.has(root);
  if (filter.category !== allCategories && filter.category !== 'id:' + root) return false;
  return !filter.subcategory || filter.subcategory === item.subcategoryId;
}

export function classificationCounts(inventory: readonly ItemClassification[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const item of inventory) {
    if (item.categoryId) {
      const root = String(item.categoryId);
      counts.set(root, (counts.get(root) ?? 0) + 1);
    }
    if (item.subcategoryId) {
      counts.set(item.subcategoryId, (counts.get(item.subcategoryId) ?? 0) + 1);
    }
  }
  return counts;
}

export function createImportCategoryLookup(categories: readonly Category[]): (value: string) => Category | undefined {
  const byId = new Map<string, Category>();
  const byName = new Map<string, Category>();
  for (const category of categories) {
    const name = normalizeCategoryName(category.name);
    const match = byName.get(name);
    byId.set(category.id.toLowerCase(), category);
    if (!match || (match.parentId && !category.parentId)) byName.set(name, category);
  }
  return value => {
    const key = normalizeCategoryName(value);
    return byId.get(key) ?? byName.get(key);
  };
}

export function importedCategoryId(name: string): string {
  return 'cat-import-' + Array.from(normalizeCategoryName(name), char => char.codePointAt(0)?.toString(16)).join('-');
}
