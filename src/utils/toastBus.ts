import { LocaleKey } from '../locales';

export type ToastVariant = 'success' | 'info' | 'warning' | 'error' | 'simulation';

export interface ToastAction {
  labelKey: LocaleKey;
  onClick: () => void;
}

export interface ToastPayload {
  variant: ToastVariant;
  messageKey: LocaleKey;
  params?: Record<string, string | number>;
  details?: string[];
  action?: ToastAction;
  /** Keep toast visible until manually dismissed (used for statutory warnings). */
  sticky?: boolean;
}

export interface ToastItem {
  id: string;
  variant: ToastVariant;
  messageKey: LocaleKey;
  params?: Record<string, string | number>;
  details?: string[];
  action?: ToastAction;
  sticky: boolean;
  durationMs: number | null;
}

export interface ToastSnapshot {
  visible: readonly ToastItem[];
  queuedCount: number;
}

export const MAX_VISIBLE_TOASTS = 3;
export const DEDUPE_WINDOW_MS = 2000;

export const TOAST_DURATIONS_MS: Record<ToastVariant, number | null> = {
  success: 5000,
  info: 5000,
  simulation: 5000,
  warning: 8000,
  error: null
};

type ToastListener = () => void;

interface ActiveTimer {
  timerId: ReturnType<typeof setTimeout> | null;
  remainingMs: number;
  startedAt: number;
  paused: boolean;
}

let nextToastSeq = 0;
let visibleToasts: ToastItem[] = [];
let queuedToasts: ToastItem[] = [];
let cachedSnapshot: ToastSnapshot = { visible: visibleToasts, queuedCount: 0 };

const listeners = new Set<ToastListener>();
const activeTimers = new Map<string, ActiveTimer>();
const recentDedupeTimers = new Map<string, ReturnType<typeof setTimeout>>();

function getMonotonicNow(): number {
  if (typeof performance !== 'undefined' && typeof performance.now === 'function') {
    return performance.now();
  }
  return 0;
}

export function getAutoDismissDurationMs(variant: ToastVariant, sticky?: boolean): number | null {
  if (sticky) return null;
  return TOAST_DURATIONS_MS[variant];
}

function buildDedupeKey(
  messageKey: LocaleKey,
  params?: Record<string, string | number>
): string {
  if (!params) return messageKey;
  const sortedEntries = Object.keys(params)
    .sort()
    .map(key => [key, params[key]] as const);
  return `${messageKey}::${JSON.stringify(sortedEntries)}`;
}

function emitChange(): void {
  cachedSnapshot = {
    visible: [...visibleToasts],
    queuedCount: queuedToasts.length
  };
  listeners.forEach(listener => {
    listener();
  });
}

function clearTimerFor(id: string): void {
  const existing = activeTimers.get(id);
  if (!existing) return;
  if (existing.timerId !== null) {
    clearTimeout(existing.timerId);
  }
  activeTimers.delete(id);
}

function scheduleTimerFor(item: ToastItem): void {
  if (item.durationMs === null) return;
  clearTimerFor(item.id);
  const timerId = setTimeout(() => {
    dismissToast(item.id);
  }, item.durationMs);
  activeTimers.set(item.id, {
    timerId,
    remainingMs: item.durationMs,
    startedAt: getMonotonicNow(),
    paused: false
  });
}

function promoteFromQueue(): void {
  while (visibleToasts.length < MAX_VISIBLE_TOASTS && queuedToasts.length > 0) {
    const next = queuedToasts.shift();
    if (!next) break;
    visibleToasts = [...visibleToasts, next];
    scheduleTimerFor(next);
  }
}

/**
 * Emits a toast notification. Safe to call from non-React modules (e.g. stores,
 * utilities) even when no ToastHost is subscribed.
 * Returns the created toast ID, or null if suppressed by the 2-second deduplicator.
 */
export function notify(payload: ToastPayload): string | null {
  const dedupeKey = buildDedupeKey(payload.messageKey, payload.params);
  if (recentDedupeTimers.has(dedupeKey)) {
    return null;
  }

  const dedupeTimer = setTimeout(() => {
    recentDedupeTimers.delete(dedupeKey);
  }, DEDUPE_WINDOW_MS);
  recentDedupeTimers.set(dedupeKey, dedupeTimer);

  nextToastSeq += 1;
  const id = `toast-${nextToastSeq}`;
  const sticky = Boolean(payload.sticky) || payload.variant === 'error';
  const durationMs = getAutoDismissDurationMs(payload.variant, sticky);

  const item: ToastItem = {
    id,
    variant: payload.variant,
    messageKey: payload.messageKey,
    params: payload.params ? { ...payload.params } : undefined,
    details: payload.details && payload.details.length > 0 ? [...payload.details] : undefined,
    action: payload.action,
    sticky,
    durationMs
  };

  if (visibleToasts.length < MAX_VISIBLE_TOASTS) {
    visibleToasts = [...visibleToasts, item];
    scheduleTimerFor(item);
  } else {
    queuedToasts = [...queuedToasts, item];
  }

  emitChange();
  return id;
}

export function dismissToast(id: string): void {
  const inVisible = visibleToasts.some(t => t.id === id);
  if (inVisible) {
    clearTimerFor(id);
    visibleToasts = visibleToasts.filter(t => t.id !== id);
    promoteFromQueue();
    emitChange();
    return;
  }

  const inQueue = queuedToasts.some(t => t.id === id);
  if (inQueue) {
    queuedToasts = queuedToasts.filter(t => t.id !== id);
    emitChange();
  }
}

export function dismissNewestToast(): void {
  if (visibleToasts.length === 0) return;
  const newest = visibleToasts[visibleToasts.length - 1];
  if (newest) {
    dismissToast(newest.id);
  }
}

export function pauseToastTimer(id: string): void {
  const timer = activeTimers.get(id);
  if (!timer || timer.paused) return;
  if (timer.timerId !== null) {
    clearTimeout(timer.timerId);
    timer.timerId = null;
  }
  const elapsed = Math.max(0, getMonotonicNow() - timer.startedAt);
  timer.remainingMs = Math.max(0, timer.remainingMs - elapsed);
  timer.paused = true;
}

export function resumeToastTimer(id: string): void {
  const timer = activeTimers.get(id);
  if (!timer || !timer.paused) return;
  if (timer.remainingMs <= 0) {
    dismissToast(id);
    return;
  }
  timer.paused = false;
  timer.startedAt = getMonotonicNow();
  timer.timerId = setTimeout(() => {
    dismissToast(id);
  }, timer.remainingMs);
}

export function clearAllToasts(): void {
  activeTimers.forEach(entry => {
    if (entry.timerId !== null) {
      clearTimeout(entry.timerId);
    }
  });
  activeTimers.clear();

  recentDedupeTimers.forEach(timerId => {
    clearTimeout(timerId);
  });
  recentDedupeTimers.clear();

  visibleToasts = [];
  queuedToasts = [];
  emitChange();
}

export function subscribeToasts(listener: ToastListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getToastSnapshot(): ToastSnapshot {
  return cachedSnapshot;
}
