import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  clearAllToasts,
  DEDUPE_WINDOW_MS,
  dismissNewestToast,
  dismissToast,
  getAutoDismissDurationMs,
  getToastSnapshot,
  MAX_VISIBLE_TOASTS,
  notify,
  pauseToastTimer,
  resumeToastTimer,
  subscribeToasts
} from '../src/utils/toastBus';
import {
  getToastAriaProps,
  ToastHost
} from '../src/components/shared/ToastHost';
import { formatLocaleMessage, LOCALES } from '../src/locales';
import { useInventoryStore } from '../src/hooks/useInventoryStore';
import { validateBranchTransferAndNotify } from '../src/components/BranchSyncTransferPage';
import { checkEwbReadinessOrNotify } from '../src/components/EwayBillPanel';
import { checkEwbReadiness } from '../src/rules/ewayBill';
import { InventoryItem, StockLevel, Warehouse } from '../src/types';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? (store.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    }
  };
}

beforeEach(() => {
  clearAllToasts();
});

afterEach(() => {
  clearAllToasts();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('Shared Toast Bus & ToastHost', () => {
  it('is safe to call notify() when no ToastHost is subscribed', () => {
    const id = notify({
      variant: 'info',
      messageKey: 'toast.deadStock.clearanceLogged',
      params: { itemName: 'Fabric (Cotton)' }
    });
    expect(id).toBeTruthy();
    expect(getToastSnapshot().visible).toHaveLength(1);
  });

  it('assigns correct ARIA roles/live regions, icons, reduced-motion, safe positioning, and Simulation badge', () => {
    expect(getToastAriaProps('success')).toEqual({ role: 'status', 'aria-live': 'polite' });
    expect(getToastAriaProps('info')).toEqual({ role: 'status', 'aria-live': 'polite' });
    expect(getToastAriaProps('simulation')).toEqual({ role: 'status', 'aria-live': 'polite' });
    expect(getToastAriaProps('warning')).toEqual({ role: 'alert', 'aria-live': 'assertive' });
    expect(getToastAriaProps('error')).toEqual({ role: 'alert', 'aria-live': 'assertive' });

    notify({ variant: 'success', messageKey: 'toast.planning.planCreated' });
    notify({ variant: 'simulation', messageKey: 'toast.branchSync.syncAllComplete' });
    notify({ variant: 'error', messageKey: 'toast.store.adjustmentReasonRequired' });

    const enHtml = renderToStaticMarkup(React.createElement(ToastHost, { language: 'en' }));
    expect(enHtml).toContain('data-toast-host="true"');
    expect(enHtml).toContain('sm:right-4');
    expect(enHtml).toContain('left-4 right-4');
    expect(enHtml).toContain('env(safe-area-inset-bottom)');
    expect(enHtml).toContain('motion-reduce:transition-none');
    expect(enHtml).toContain('role="status" aria-live="polite"');
    expect(enHtml).toContain('role="alert" aria-live="assertive"');
    expect(enHtml).toContain('data-toast-simulation-badge="true"');
    expect(enHtml).toContain('>Simulation<');
    expect(enHtml).toContain(`aria-label="${LOCALES.en['toast.dismiss']}"`);
    expect(enHtml).toContain(LOCALES.en['toast.planning.planCreated']);
    expect(enHtml).toContain(LOCALES.en['toast.branchSync.syncAllComplete']);
    expect(enHtml).toContain(LOCALES.en['toast.store.adjustmentReasonRequired']);

    const taHtml = renderToStaticMarkup(React.createElement(ToastHost, { language: 'ta' }));
    expect(taHtml).toContain(`>${LOCALES.ta['toast.badge.simulation']}<`);
    expect(taHtml).toContain(`aria-label="${LOCALES.ta['toast.dismiss']}"`);
    expect(taHtml).toContain(LOCALES.ta['toast.planning.planCreated']);
  });

  it('auto-dismisses success/info/simulation at 5s, warning at 8s, and keeps error and sticky statutory warnings until dismissed', () => {
    vi.useFakeTimers();

    expect(getAutoDismissDurationMs('success')).toBe(5000);
    expect(getAutoDismissDurationMs('info')).toBe(5000);
    expect(getAutoDismissDurationMs('simulation')).toBe(5000);
    expect(getAutoDismissDurationMs('warning')).toBe(8000);
    expect(getAutoDismissDurationMs('warning', true)).toBeNull();
    expect(getAutoDismissDurationMs('error')).toBeNull();

    notify({ variant: 'success', messageKey: 'toast.planning.planCreated' });
    notify({ variant: 'simulation', messageKey: 'toast.branchSync.warehouseAdded' });
    notify({ variant: 'warning', messageKey: 'toast.consumption.alreadyCompleted' });

    expect(getToastSnapshot().visible).toHaveLength(3);

    vi.advanceTimersByTime(4999);
    expect(getToastSnapshot().visible).toHaveLength(3);

    vi.advanceTimersByTime(1);
    // success & simulation auto-dismissed at 5000ms; warning remains
    expect(getToastSnapshot().visible.map(t => t.variant)).toEqual(['warning']);

    vi.advanceTimersByTime(2999);
    expect(getToastSnapshot().visible).toHaveLength(1);

    vi.advanceTimersByTime(1);
    // warning auto-dismissed at 8000ms
    expect(getToastSnapshot().visible).toHaveLength(0);

    // Error and sticky statutory warning remain indefinitely until dismissed
    const errId = notify({ variant: 'error', messageKey: 'toast.store.adjustmentReasonRequired' });
    const stickyWarnId = notify({
      variant: 'warning',
      sticky: true,
      messageKey: 'toast.sales.statutoryEwbWarning',
      params: { amount: '75,000' }
    });

    vi.advanceTimersByTime(60000);
    expect(getToastSnapshot().visible).toHaveLength(2);
    expect(getToastSnapshot().visible.map(t => t.id)).toEqual([errId, stickyWarnId]);

    dismissToast(errId!);
    dismissToast(stickyWarnId!);
    expect(getToastSnapshot().visible).toHaveLength(0);
  });

  it('pauses auto-dismiss on hover/focus and resumes with remaining time', () => {
    vi.useFakeTimers();
    const id = notify({ variant: 'info', messageKey: 'toast.deadStock.clearanceLogged', params: { itemName: 'Silk' } });
    expect(id).toBeTruthy();

    // Advance 3s out of 5s, then pause (hover/focus)
    vi.advanceTimersByTime(3000);
    pauseToastTimer(id!);

    // While paused, toast does not dismiss even after 20s
    vi.advanceTimersByTime(20000);
    expect(getToastSnapshot().visible).toHaveLength(1);

    // Resume: 2000ms remain
    resumeToastTimer(id!);
    vi.advanceTimersByTime(1999);
    expect(getToastSnapshot().visible).toHaveLength(1);

    vi.advanceTimersByTime(1);
    expect(getToastSnapshot().visible).toHaveLength(0);
  });

  it('dedupes identical messageKey + params within 2s and allows again after 2s or with different params', () => {
    vi.useFakeTimers();

    const first = notify({
      variant: 'error',
      messageKey: 'toast.consumption.itemNotFound',
      params: { itemName: 'Cotton', orderId: 'ORD-001' }
    });
    const dupSameOrder = notify({
      variant: 'error',
      messageKey: 'toast.consumption.itemNotFound',
      params: { orderId: 'ORD-001', itemName: 'Cotton' }
    });
    const differentParams = notify({
      variant: 'error',
      messageKey: 'toast.consumption.itemNotFound',
      params: { itemName: 'Thread', orderId: 'ORD-001' }
    });

    expect(first).toBeTruthy();
    expect(dupSameOrder).toBeNull();
    expect(differentParams).toBeTruthy();
    expect(getToastSnapshot().visible).toHaveLength(2);

    vi.advanceTimersByTime(DEDUPE_WINDOW_MS);
    const afterWindow = notify({
      variant: 'error',
      messageKey: 'toast.consumption.itemNotFound',
      params: { itemName: 'Cotton', orderId: 'ORD-001' }
    });
    expect(afterWindow).toBeTruthy();
    expect(getToastSnapshot().visible).toHaveLength(3);
  });

  it('caps visible toasts at 3 with newest at the bottom, queues overflow, and dismisses newest on Escape', () => {
    vi.useFakeTimers();
    const listener = vi.fn();
    const unsubscribe = subscribeToasts(listener);

    const id1 = notify({ variant: 'error', messageKey: 'toast.splitMerge.occupyFirst' })!;
    const id2 = notify({ variant: 'error', messageKey: 'toast.splitMerge.invalidQtyRate' })!;
    const id3 = notify({ variant: 'error', messageKey: 'toast.splitMerge.sameTable' })!;
    const id4 = notify({ variant: 'success', messageKey: 'toast.planning.planCreated' })!;
    const id5 = notify({ variant: 'error', messageKey: 'toast.purchase.invalidReceiveQty' })!;

    expect(MAX_VISIBLE_TOASTS).toBe(3);
    expect(getToastSnapshot().visible.map(t => t.id)).toEqual([id1, id2, id3]);
    expect(getToastSnapshot().queuedCount).toBe(2);

    // Dismiss oldest -> promotes id4 to bottom and starts its 5s timer only now
    dismissToast(id1);
    expect(getToastSnapshot().visible.map(t => t.id)).toEqual([id2, id3, id4]);
    expect(getToastSnapshot().queuedCount).toBe(1);

    // Escape dismisses newest visible toast (id4 at bottom) and promotes id5
    dismissNewestToast();
    expect(getToastSnapshot().visible.map(t => t.id)).toEqual([id2, id3, id5]);
    expect(getToastSnapshot().queuedCount).toBe(0);

    expect(listener).toHaveBeenCalled();
    unsubscribe();
  });

  it('renders multi-error details as a bulleted list and contains zero emoji across all toast locale strings', () => {
    notify({
      variant: 'error',
      messageKey: 'toast.ewayBill.notReady',
      details: ['Supplier GSTIN is invalid.', 'Vehicle number is required for Road mode.']
    });

    const html = renderToStaticMarkup(React.createElement(ToastHost, { language: 'en' }));
    expect(html).toContain('data-toast-details="true"');
    expect(html).toContain('<ul');
    expect(html).toContain('<li>Supplier GSTIN is invalid.</li>');
    expect(html).toContain('<li>Vehicle number is required for Road mode.</li>');

    // Verify zero emoji in any toast.* key (EN or TA)
    const emojiPattern = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    for (const [key, value] of Object.entries(LOCALES.en)) {
      if (key.startsWith('toast.')) {
        expect(emojiPattern.test(value), `Emoji found in LOCALES.en['${key}']`).toBe(false);
        const taValue = LOCALES.ta[key as keyof typeof LOCALES.ta];
        expect(emojiPattern.test(taValue), `Emoji found in LOCALES.ta['${key}']`).toBe(false);
      }
    }

    // Verify placeholder interpolation helper works for both languages
    expect(
      formatLocaleMessage('en', 'toast.draftPo.created', { poId: 'PO-2026-001' })
    ).toBe('Draft PO created: PO-2026-001');
    expect(
      formatLocaleMessage('ta', 'toast.draftPo.created', { poId: 'PO-2026-001' })
    ).toContain('PO-2026-001');
  });
});

describe('Representative area actions emit toasts and never call window.alert()', () => {
  it('1. Inventory adjustment without a reason (useInventoryStore) emits error toast and never calls alert', () => {
    const prevLocalStorage = globalThis.localStorage;
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockWindow = { alert: () => {}, location: { pathname: '/', hash: '' } };
    Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true });
    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });
    const alertSpy = vi.spyOn(mockWindow, 'alert');
    Object.defineProperty(globalThis, 'alert', { value: alertSpy, configurable: true });

    try {
      let capturedStore: ReturnType<typeof useInventoryStore> | null = null;
      function StoreCapture() {
        capturedStore = useInventoryStore();
        return null;
      }
      renderToStaticMarkup(React.createElement(StoreCapture));
      expect(capturedStore).not.toBeNull();

      capturedStore!.handleAddAdjustment({
        id: 'ADJ-TEST-1',
        itemId: '1',
        warehouseId: 'wh-1',
        type: 'correction',
        quantity: -5,
        date: capturedStore!.now.toISOString().slice(0, 10),
        reason: '   '
      });

      const snapshot = getToastSnapshot();
      expect(snapshot.visible).toHaveLength(1);
      expect(snapshot.visible[0]?.variant).toBe('error');
      expect(snapshot.visible[0]?.messageKey).toBe('toast.store.adjustmentReasonRequired');
      expect(alertSpy).toHaveBeenCalledTimes(0);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: prevLocalStorage, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
    }
  });

  it('2. Sale above available stock (useInventoryStore) emits error toast and never calls alert', () => {
    const prevLocalStorage = globalThis.localStorage;
    const prevWindow = (globalThis as { window?: unknown }).window;
    const mockWindow = { alert: () => {}, location: { pathname: '/', hash: '' } };
    Object.defineProperty(globalThis, 'localStorage', { value: createMemoryStorage(), configurable: true });
    Object.defineProperty(globalThis, 'window', { value: mockWindow, configurable: true });
    const alertSpy = vi.spyOn(mockWindow, 'alert');
    Object.defineProperty(globalThis, 'alert', { value: alertSpy, configurable: true });

    try {
      let capturedStore: ReturnType<typeof useInventoryStore> | null = null;
      function StoreCapture() {
        capturedStore = useInventoryStore();
        return null;
      }
      renderToStaticMarkup(React.createElement(StoreCapture));
      expect(capturedStore).not.toBeNull();

      capturedStore!.handleAddSO({
        id: 'SO-TEST-OVER',
        customerId: capturedStore!.customers[0]?.id || 'cust-1',
        customerName: capturedStore!.customers[0]?.name || 'Test Customer',
        date: capturedStore!.now.toISOString().slice(0, 10),
        status: 'pending',
        items: [{ itemId: capturedStore!.inventory[0]?.id || '1', quantity: 999999, rate: 100 }],
        totalAmount: 99999900
      });

      const snapshot = getToastSnapshot();
      expect(snapshot.visible).toHaveLength(1);
      expect(snapshot.visible[0]?.variant).toBe('error');
      expect(snapshot.visible[0]?.messageKey).toBe('toast.store.saleExceedsStock');
      expect(alertSpy).toHaveBeenCalledTimes(0);
    } finally {
      Object.defineProperty(globalThis, 'localStorage', { value: prevLocalStorage, configurable: true });
      Object.defineProperty(globalThis, 'window', { value: prevWindow, configurable: true });
    }
  });

  it('3. Transfer to the same branch (BranchSyncTransferPage) emits error toast and never calls alert', () => {
    const alertSpy = vi.fn();
    Object.defineProperty(globalThis, 'alert', { value: alertSpy, configurable: true });

    const inventory: InventoryItem[] = [
      {
        id: 'item-1',
        name: 'Cotton Fabric',
        sku: 'CF-01',
        categoryId: 'cat-1',
        currentStock: 100,
        minStock: 20,
        dailyConsumption: 5,
        leadTime: 4,
        safetyStock: 10,
        unit: 'meters'
      }
    ];
    const warehouses: Warehouse[] = [
      { id: 'wh-1', name: 'Mumbai Hub', location: 'Mumbai' },
      { id: 'wh-2', name: 'Pune Depot', location: 'Pune' }
    ];
    const stockLevels: StockLevel[] = [{ itemId: 'item-1', warehouseId: 'wh-1', quantity: 100 }];

    const ok = validateBranchTransferAndNotify({
      itemId: 'item-1',
      sourceWarehouseId: 'wh-1',
      destWarehouseId: 'wh-1',
      quantity: 10,
      stockLevels,
      inventory,
      warehouses
    });

    expect(ok).toBe(false);
    const snapshot = getToastSnapshot();
    expect(snapshot.visible).toHaveLength(1);
    expect(snapshot.visible[0]?.variant).toBe('error');
    expect(snapshot.visible[0]?.messageKey).toBe('toast.branchSync.sameBranch');
    expect(alertSpy).toHaveBeenCalledTimes(0);
  });

  it('4. E-Way Bill readiness errors (EwayBillPanel) emit structured details list toast and never call alert', () => {
    const alertSpy = vi.fn();
    Object.defineProperty(globalThis, 'alert', { value: alertSpy, configurable: true });

    const readiness = checkEwbReadiness({
      fromWarehouse: {
        id: 'wh-1',
        name: 'Mumbai Hub',
        location: 'Mumbai',
        gstin: 'INVALID',
        pin: '123',
        stateCode: '2'
      },
      toParty: {
        gstin: 'BAD',
        pin: '456',
        stateCode: '9'
      },
      transMode: 'Road',
      vehicleNumber: '',
      approxDistanceKm: 0,
      items: []
    });

    const ready = checkEwbReadinessOrNotify(readiness);
    expect(ready).toBe(false);

    const snapshot = getToastSnapshot();
    expect(snapshot.visible).toHaveLength(1);
    expect(snapshot.visible[0]?.variant).toBe('error');
    expect(snapshot.visible[0]?.messageKey).toBe('toast.ewayBill.notReady');
    expect(snapshot.visible[0]?.details?.length).toBeGreaterThan(0);

    const html = renderToStaticMarkup(React.createElement(ToastHost, { language: 'en' }));
    expect(html).toContain('<ul');
    expect(html).toContain('<li>');
    expect(alertSpy).toHaveBeenCalledTimes(0);
  });

  it('ensures useInventoryStore does not import any React component and App mounts ToastHost once', () => {
    const storeSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/hooks/useInventoryStore.ts'),
      'utf8'
    );
    expect(storeSource).toContain("from '../utils/toastBus'");
    expect(storeSource).not.toContain('ToastHost');

    const appSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/App.tsx'),
      'utf8'
    );
    const hostMatches = appSource.match(/<ToastHost\b/g) || [];
    expect(hostMatches).toHaveLength(1);
    expect(appSource).not.toContain('draftPoToast');
  });
});
