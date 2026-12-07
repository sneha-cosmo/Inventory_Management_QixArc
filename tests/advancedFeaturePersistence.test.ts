import { describe, expect, it, vi } from 'vitest';
import { createSeedData } from '../src/constants';
import { buildDefaultStockLevels, buildSnapshot, parseSnapshot, serializeSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { clearRiskInboxReviews, indexedDbRiskReviews, type RiskReview } from '../src/persistence/riskInboxReviews';
import { createAuditEvent } from '../src/rules/audit';
import { Clock } from '../src/rules/clock';
import { DEFAULT_EWAY_BILL_SETTINGS } from '../src/rules/ewayBill';
import { DEFAULT_TAX_SETTINGS } from '../src/rules/tax';
import { DEFAULT_NOTIFICATION_SETTINGS } from '../src/utils/notificationCenter';
import { amountPaise, buildReplenishmentRows, MAX_PLANNER_PAISE, planReplenishment, validatePlannerDrafts } from '../src/rules/replenishmentPlanner';
import type { PurchaseOrder } from '../src/types';

describe('advanced feature persistence regressions', () => {
  it('keeps all audit events from a same-millisecond draft batch with repeated random values through backup and reload', async () => {
    const instant = '2026-12-04T07:30:00Z';
    Clock.setCurrentDate(instant);
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.123);
    try {
      const seed = createSeedData();
      const inventory = seed.inventory.map((item, i) => i < 3 ? { ...item, currentStock: 0 } : item);
      const source = { ...seed, inventory, now: Clock.getCurrentDate() };
      const plan = planReplenishment(buildReplenishmentRows(source), {}, null);
      expect(plan.requests).toHaveLength(3);
      expect(validatePlannerDrafts(plan.requests, null, source)).toBe(true);

      const drafts: PurchaseOrder[] = plan.requests.map((request, index) => ({
        id: 'PO-Regression-' + index, date: Clock.getCurrentDateString(), supplierId: request.supplierId,
        status: 'draft', totalAmount: amountPaise(request.quantity, request.rate) / 100,
        items: [{ itemId: request.itemId, quantity: request.quantity, rate: request.rate, receivedQuantity: 0 }]
      }));
      const events = drafts.map(draft => createAuditEvent({
        action: 'Draft PO created from replenishment planner', entityType: 'PurchaseOrder',
        entityId: draft.id, details: 'Regression draft', operatorId: 'reviewer'
      }));
      expect(new Set(events.map(event => event.timestamp))).toEqual(new Set([new Date(instant).toISOString()]));
      expect(new Set(events.map(event => event.id)).size).toBe(drafts.length);

      const data = { ...seed, inventory, purchaseOrders: [...drafts, ...seed.purchaseOrders],
        auditLogs: [...events, ...seed.auditLogs], stockLevels: buildDefaultStockLevels(inventory),
        adaptiveSettings: {}, notificationSettings: DEFAULT_NOTIFICATION_SETTINGS, taxSettings: DEFAULT_TAX_SETTINGS,
        ewbSettings: DEFAULT_EWAY_BILL_SETTINGS, userNotificationStates: {} };
      const snapshot = buildSnapshot({ data, createdAt: instant, revision: 1 });
      const storage = new MemorySnapshotStorage();
      await storage.save(snapshot);
      const loaded = await storage.load('current');
      expect(loaded).toBeTruthy();
      const parsed = parseSnapshot(serializeSnapshot(loaded!));
      expect(parsed.valid).toBe(true);
      if (!parsed.valid) return;
      expect(parsed.snapshot.data.purchaseOrders.slice(0, 3)).toEqual(drafts);
      expect(parsed.snapshot.data.auditLogs.slice(0, 3)).toEqual(events);
      expect(parsed.snapshot.data.inventory).toEqual(inventory);
      parsed.snapshot.data.auditLogs[1].id = parsed.snapshot.data.auditLogs[0].id;
      expect(parseSnapshot(serializeSnapshot(parsed.snapshot))).toMatchObject({
        valid: false, errors: expect.arrayContaining([expect.stringContaining('duplicate id')])
      });
    } finally {
      random.mockRestore();
      Clock.resetClock();
    }
  });

  it('reads legacy numeric supplier categories from an exported snapshot and preserves exact saved draft totals', async () => {
    const seed = createSeedData();
    const thread = seed.inventory[1];
    const categories = [...seed.categories, { id: '17', name: 'Legacy thread category' }];
    const inventory = seed.inventory.map(item => item.id === thread.id
      ? JSON.parse(JSON.stringify({ ...item, categoryId: 17, currentStock: 0 })) : item);
    const legacySupplier = JSON.parse(JSON.stringify({ ...seed.suppliers[0], id: 'legacy-supplier', category: 17 }));
    const suppliers = [...seed.suppliers, legacySupplier];
    const draftTotals = [1, 123_456, MAX_PLANNER_PAISE - 1, MAX_PLANNER_PAISE];
    const drafts: PurchaseOrder[] = draftTotals.map((paise, index) => ({
      id: 'PO-precision-' + index, supplierId: seed.suppliers[0].id, date: Clock.getCurrentDateString(),
      status: 'draft', totalAmount: amountPaise(paise, 0.01) / 100,
      items: [{ itemId: seed.inventory[0].id, quantity: paise, rate: 0.01, receivedQuantity: 0 }]
    }));
    const data = { ...seed, inventory, categories, suppliers, purchaseOrders: [...drafts, ...seed.purchaseOrders],
      stockLevels: buildDefaultStockLevels(inventory), adaptiveSettings: {}, notificationSettings: DEFAULT_NOTIFICATION_SETTINGS,
      taxSettings: DEFAULT_TAX_SETTINGS, ewbSettings: DEFAULT_EWAY_BILL_SETTINGS, userNotificationStates: {} };
    const snapshot = buildSnapshot({ data, createdAt: Clock.getCurrentDate().toISOString(), revision: 1 });
    const parsed = parseSnapshot(serializeSnapshot(snapshot));
    expect(parsed.valid).toBe(true);
    if (!parsed.valid) return;
    const storage = new MemorySnapshotStorage();
    await storage.save(parsed.snapshot);
    const reloaded = await storage.load('current');
    expect(reloaded).toBeTruthy();
    const rows = buildReplenishmentRows({ ...reloaded!.data, now: Clock.getCurrentDate() });
    expect(rows.find(row => row.item.id === thread.id)?.offers).toContainEqual(
      expect.objectContaining({ supplierId: 'legacy-supplier', rate: null })
    );
    expect(reloaded!.data.purchaseOrders.slice(0, 4).map(po => amountPaise(1, po.totalAmount))).toEqual(draftTotals);
  });

  it('preserves stored reviews on reopen and clears them on explicit reset', async () => {
    const saved = new Map<string, RiskReview>();
    vi.stubGlobal('indexedDB', {
      open: () => {
        const database = {
          close: vi.fn(),
          transaction: () => {
            const tx = {
              oncomplete: () => {},
              objectStore: () => ({
                getAll: () => ({ result: [...saved.values()] }),
                put: (review: RiskReview) => ({ result: saved.set(review.alertId, review) }),
                clear: () => ({ result: saved.clear() })
              })
            };
            queueMicrotask(() => tx.oncomplete());
            return tx;
          }
        };
        const request = { result: database, onsuccess: () => {} };
        queueMicrotask(() => request.onsuccess());
        return request;
      }
    });
    try {
      const review: RiskReview = {
        alertId: 'test-alert', status: 'reviewed', reviewerId: 'admin', reviewerName: 'Admin', reviewedAt: '2026-12-04'
      };
      await indexedDbRiskReviews.put(review);
      expect(await indexedDbRiskReviews.read()).toEqual([review]);
      expect(await indexedDbRiskReviews.read()).toEqual([review]);
      await clearRiskInboxReviews();
      expect(await indexedDbRiskReviews.read()).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
