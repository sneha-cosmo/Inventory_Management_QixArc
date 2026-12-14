import { describe, expect, it } from 'vitest';
import { INITIAL_INVENTORY } from '../src/constants';
import { LOCALES } from '../src/locales';
import {
  allCategories, canManageItemCategories, classificationCounts, createImportCategoryLookup, importedCategoryId,
  isActiveCategory, matchesClassification, normalizeCategory, uncategorized,
  validateCategory, validateItemClassification
} from '../src/rules/itemCategories';
import type { Category, InventoryItem } from '../src/types';
import { validateBulkImportRows } from '../src/utils/bulkImport';

const fibers: Category = { id: 'fibers', name: 'Fibers' };
const packaging: Category = { id: 'packaging', name: 'Packaging' };
const cotton: Category = { id: 'cotton', name: 'Cotton', parentId: fibers.id };
const rootAndChild = [fibers, packaging, cotton];
const item: InventoryItem = { ...INITIAL_INVENTORY[0], categoryId: fibers.id, subcategoryId: cotton.id };

describe('Item Master category rules', () => {
  it('accepts creating and editing roots and children without changing their IDs', () => {
    expect(validateCategory(fibers, [], [])).toBeUndefined();
    expect(validateCategory({ ...fibers, name: ' Fibers & threads ', description: ' Woven materials ' }, [fibers], []))
      .toBeUndefined();
    expect(normalizeCategory({ ...fibers, name: ' Fibers & threads ', description: ' Woven materials ' }))
      .toEqual({ ...fibers, name: 'Fibers & threads', description: 'Woven materials' });
    expect(validateCategory(cotton, [fibers], [])).toBeUndefined();
    expect(validateCategory({ ...cotton, name: 'Organic cotton' }, rootAndChild, [item])).toBeUndefined();
    expect(validateCategory({ ...cotton, parentId: packaging.id }, rootAndChild, [])).toBeUndefined();
  });

  it('rejects blank labels, missing parents, self-parenting, deeper levels and cycles', () => {
    expect(validateCategory({ ...cotton, name: '  ' }, rootAndChild, [])).toBe('categories.invalidName');
    expect(validateCategory({ ...cotton, description: 'x'.repeat(501) }, rootAndChild, [])).toBe('categories.invalidDescription');
    for (const parentId of ['missing', cotton.id]) {
      expect(validateCategory({ ...cotton, parentId }, rootAndChild, [])).toBe('categories.invalidParent');
    }
    expect(validateCategory({ id: 'deeper', name: 'Deeper', parentId: cotton.id }, rootAndChild, [])).toBe('categories.invalidParent');
    expect(validateCategory({ ...fibers, parentId: cotton.id }, rootAndChild, [])).toBe('categories.invalidParent');
  });

  it('reserves archived names and checks sibling names without global child uniqueness', () => {
    const categories = [fibers, packaging, { ...cotton, active: false }];
    expect(validateCategory({ id: 'root-copy', name: ' FIBERS ' }, categories, [])).toBe('categories.duplicate');
    expect(validateCategory({ id: 'child-copy', name: ' COTTON ', parentId: fibers.id }, categories, [])).toBe('categories.duplicate');
    expect(validateCategory({ id: 'child-copy', name: ' COTTON ', parentId: packaging.id }, categories, [])).toBeUndefined();
  });

  it('allows legacy category-only items and optional classifications', () => {
    expect(validateItemClassification({ categoryId: fibers.id }, rootAndChild)).toBeUndefined();
    expect(validateItemClassification({ categoryId: '' }, rootAndChild)).toBeUndefined();
    expect(validateItemClassification(item, rootAndChild)).toBeUndefined();
    expect(validateItemClassification({ categoryId: cotton.id }, rootAndChild)).toBe('categories.invalidClassification');
    expect(validateItemClassification({ categoryId: '', subcategoryId: cotton.id }, rootAndChild)).toBe('categories.invalidClassification');
    expect(validateItemClassification({ categoryId: packaging.id, subcategoryId: cotton.id }, rootAndChild))
      .toBe('categories.invalidClassification');
  });

  it('protects referenced children and keeps archived classifications readable', () => {
    const categories = [{ ...fibers, active: false }, packaging, cotton];
    expect(validateCategory({ ...cotton, parentId: packaging.id }, rootAndChild, [item])).toBe('categories.referenced');
    expect(validateCategory({ ...fibers, active: false }, rootAndChild, [item])).toBeUndefined();
    expect(isActiveCategory(cotton, categories)).toBe(false);
    expect(validateItemClassification(item, categories)).toBe('categories.inactiveSelection');
    expect(validateItemClassification(item, categories, item)).toBeUndefined();
    expect(validateItemClassification(item, [{ ...fibers, active: true }, packaging, cotton])).toBeUndefined();
    expect(item.currentStock).toBe(INITIAL_INVENTORY[0].currentStock);
  });

  it('counts both levels and filters roots, specific children and unclassified items', () => {
    const direct = { categoryId: fibers.id };
    const legacy = { categoryId: '' };
    const items = [item, direct, legacy, { categoryId: packaging.id }];
    const rootIds = new Set([fibers.id, packaging.id]);
    expect([...classificationCounts(items)]).toEqual([[fibers.id, 2], [cotton.id, 1], [packaging.id, 1]]);
    const filter = (category: string, subcategory = '') =>
      items.filter(candidate => matchesClassification(candidate, { category, subcategory }, rootIds));
    expect(filter('id:' + fibers.id)).toEqual([item, direct]);
    expect(filter('id:' + fibers.id, cotton.id)).toEqual([item]);
    expect(filter(uncategorized)).toEqual([legacy]);
    expect(filter(allCategories)).toEqual(items);
  });

  it('requires inventory permission and applies the authenticated role in connected mode', () => {
    expect(canManageItemCategories({ role: 'admin' })).toBe(true);
    expect(canManageItemCategories({ role: 'inventory_manager' })).toBe(true);
    expect(canManageItemCategories({ role: 'viewer', permissions: { editInventory: true } })).toBe(false);
    expect(canManageItemCategories({ role: 'admin' }, 'billing_clerk')).toBe(false);
    expect(canManageItemCategories({ role: 'inventory_manager', readOnlyWorkspace: true })).toBe(false);
    expect(canManageItemCategories({ role: 'inventory_manager', readOnlyWorkspace: true }, 'inventory_manager')).toBe(true);
    expect(canManageItemCategories({ role: 'inventory_manager', readOnlyWorkspace: true }, 'viewer')).toBe(false);
    expect(canManageItemCategories({ role: 'inventory_manager', permissions: { editInventory: false } })).toBe(false);
  });

  it('keeps imports mapped to active roots and avoids Tamil name ID collisions', () => {
    const context = { existingCategories: [{ ...fibers, active: false }, packaging, cotton],
      createMissingCategoriesWarehouses: true };
    const headers = { sku: 'SKU', name: 'Name', unit: 'Unit', category: 'Category' };
    const result = (category: string) => validateBulkImportRows(
      [{ SKU: 'NEW-ITEM', Name: 'Test item', Unit: 'pcs', Category: category }], headers, context
    )[0];
    expect(createImportCategoryLookup(context.existingCategories)('packaging')).toEqual(packaging);
    expect(result('Fibers').errors).toContain(LOCALES.en['categories.importInvalid']);
    expect(result('Cotton').errors).toContain(LOCALES.en['categories.importInvalid']);
    expect(result('Packaging').errors).not.toContain(LOCALES.en['categories.importInvalid']);
    expect(importedCategoryId(' நூல் ')).toBe(importedCategoryId('நூல்'));
    expect(importedCategoryId('நூல்')).not.toBe(importedCategoryId('துணி'));
  });

  it('provides English and Tamil labels for the full feature', () => {
    const keys = Object.keys(LOCALES.en).filter(key => key.startsWith('categories.'));
    expect(keys.length).toBeGreaterThan(30);
    expect(Object.keys(LOCALES.ta).filter(key => key.startsWith('categories.'))).toEqual(keys);
    for (const key of keys as Array<keyof typeof LOCALES.en>) expect(LOCALES.ta[key]).toMatch(/[\u0b80-\u0bff]/);
  });
});
