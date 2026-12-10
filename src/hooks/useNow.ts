import { useEffect, useState } from 'react';
import { Clock } from '../rules/clock';

export const DEFAULT_LIVE_CLOCK_INTERVAL_MS = 60_000;

export interface LiveClockTarget {
  addEventListener?: (type: string, listener: () => void) => void;
  removeEventListener?: (type: string, listener: () => void) => void;
  visibilityState?: string;
}

/**
 * Subscribes a callback to periodic ticks (default every 60s) and tab focus / visibility events.
 * Uses only the injected Clock (never raw Date) and cleans up all timers and listeners on dispose.
 */
export function subscribeLiveClock(
  onTick: (now: Date) => void,
  intervalMs: number = DEFAULT_LIVE_CLOCK_INTERVAL_MS,
  win: LiveClockTarget | undefined = typeof window !== 'undefined' ? window : undefined,
  doc: LiveClockTarget | undefined = typeof document !== 'undefined' ? document : undefined
): () => void {
  const tick = () => onTick(Clock.getCurrentDate());

  const handleVisibilityChange = () => {
    if (!doc || doc.visibilityState === undefined || doc.visibilityState === 'visible') {
      tick();
    }
  };

  const timerId = setInterval(tick, intervalMs);
  win?.addEventListener?.('focus', tick);
  doc?.addEventListener?.('visibilitychange', handleVisibilityChange);

  return () => {
    clearInterval(timerId);
    win?.removeEventListener?.('focus', tick);
    doc?.removeEventListener?.('visibilitychange', handleVisibilityChange);
  };
}

/**
 * React hook returning the live `now` Date from Clock.
 * Re-renders automatically every 60 seconds and whenever the browser tab regains focus.
 */
export function useNow(intervalMs: number = DEFAULT_LIVE_CLOCK_INTERVAL_MS): Date {
  const [now, setNow] = useState<Date>(() => Clock.getCurrentDate());

  useEffect(() => {
    setNow(Clock.getCurrentDate());
    return subscribeLiveClock(setNow, intervalMs);
  }, [intervalMs]);

  return now;
}
