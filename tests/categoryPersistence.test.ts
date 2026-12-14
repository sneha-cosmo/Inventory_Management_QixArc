import { describe, expect, it } from 'vitest';
import { createSeedData } from '../src/constants';
import { categoryFromRow, itemFromRow, itemToRow } from '../src/lib/remote/mappers';
import { applyMergePlan, buildDefaultStockLevels, buildSnapshot, parseSnapshot, planMerge, serializeSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';

function snapshot() {
  const seed = createSeedData();
  return buildSnapshot({
    createdAt: new Date().toISOString(), revision: 1,
    data: {
      ...seed, stockLevels: buildDefaultStockLevels(seed.inventory), adaptiveSettings: {},
      notificationSettings: DEFAULT_NOTIFICATION_SETTINGS, taxSettings: DEFAULT_TAX_SETTINGS,
      ewbSettings: DEFAULT_EWAY_BILL_SETTINGS, userNotificationStates: {}
    }
  });
}

describe('category persistence compatibility', () => {
  it('reads existing category-only records and retains the original Supabase insert shape', () => {
    expect(parseSnapshot(serializeSnapshot(snapshot())).valid).toBe(true);
    expect(categoryFromRow({ id: 'old', name: 'Old' })).toEqual({ id: 'old', name: 'Old' });
    const legacy = itemFromRow({ id: 'existing', category_id: 'old' }, 8);
    expect(legacy).toMatchObject({ categoryId: 'old', currentStock: 8 });
    expect(itemToRow(legacy)).not.toHaveProperty('subcategory_id');
  });

  it('round-trips hierarchy, archived classifications, and the precise server edit token', async () => {
    const before = snapshot();
    const root = before.data.categories[0].id;
    const updatedAt = '2026-12-13T12:20:00.123456+00:00';
    const child = categoryFromRow({ id: 'old-child', parent_id: root, name: 'Old child', active: false,
      description: 'Existing classification', updated_at: updatedAt });
    expect(child).toMatchObject({ updatedAt, parentId: root, active: false });
    before.data.categories.push(child);
    const original = before.data.inventory[0];
    before.data.inventory[0] = { ...original, categoryId: root, subcategoryId: child.id };
    const storage = new MemorySnapshotStorage();
    await storage.save(before);
    const reloaded = await storage.load();
    expect(reloaded?.data.stockLevels).toEqual(before.data.stockLevels);
    expect(reloaded?.data.inventory[0].currentStock).toBe(original.currentStock);
    const result = parseSnapshot(serializeSnapshot(reloaded!));
    expect(result.valid).toBe(true);
    if (result.valid) {
      expect(result.snapshot.data.categories).toContainEqual(child);
      expect(itemToRow(result.snapshot.data.inventory[0])).toMatchObject({ category_id: root, subcategory_id: child.id });
    }
  });

  it('rejects orphaned children, cycles, and mismatched classifications in backups', () => {
    const before = snapshot();
    const firstRoot = before.data.categories[0].id;
    const secondRoot = before.data.categories[1].id;
    before.data.categories.push({ id: 'fixture-child', name: 'Child', parentId: 'absent' });
    expect(parseSnapshot(serializeSnapshot(before)).valid).toBe(false);
    before.data.categories.at(-1)!.parentId = 'fixture-child';
    expect(parseSnapshot(serializeSnapshot(before)).valid).toBe(false);
    before.data.categories.at(-1)!.parentId = firstRoot;
    before.data.inventory[0] = { ...before.data.inventory[0], categoryId: secondRoot, subcategoryId: 'fixture-child' };
    expect(parseSnapshot(serializeSnapshot(before)).valid).toBe(false);
  });

  it('merges children by their remapped parent and preserves existing balances', () => {
    const current = snapshot();
    const incoming = snapshot();
    const first = current.data.categories[0];
    const second = current.data.categories[1];
    current.data.categories.push({ id: 'existing-child', name: 'Cotton', parentId: first.id },
      { id: 'other-child', name: 'Cotton', parentId: second.id });
    incoming.data.categories.unshift(
      { id: 'backup-child', name: ' cotton ', parentId: 'backup-root' },
      { id: 'backup-root', name: first.name }
    );
    incoming.data.inventory.push({
      ...incoming.data.inventory[0], id: 'new-classified-item', sku: 'CAT-FIXTURE-NEW',
      categoryId: 'backup-root', subcategoryId: 'backup-child', currentStock: 0
    });
    const plan = planMerge(current, incoming);
    expect(plan.blockingErrors).toEqual([]);
    expect(plan.idRemaps.categories).toMatchObject({ 'backup-root': first.id, 'backup-child': 'existing-child' });
    const merged = applyMergePlan(current, plan);
    expect(merged.data.inventory.find(item => item.id === 'new-classified-item'))
      .toMatchObject({ categoryId: first.id, subcategoryId: 'existing-child' });
    expect(merged.data.stockLevels).toEqual(current.data.stockLevels);
    expect(merged.data.inventory.slice(0, current.data.inventory.length)).toEqual(current.data.inventory);
  });
});
