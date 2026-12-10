/**
 * Pure timing-based keyboard-wedge scanner buffer.
 *
 * USB and Bluetooth HID barcode scanners emulate a keyboard by emitting
 * characters in a rapid burst (typically 5-35 ms apart) terminated by Enter.
 * Slow human typing (> maxInterKeyMs between keys) is ignored.
 */

export interface WedgeBufferOptions {
  /** Maximum milliseconds allowed between consecutive keystrokes in a scan burst. Default: 50 ms. */
  maxInterKeyMs?: number;
  /** Minimum printable character count required to trigger a scan. Default: 3. */
  minLength?: number;
  /** Callback invoked when a valid fast burst ends with Enter. */
  onScan: (rawCode: string) => void;
}

export interface WedgeKeyEventResult {
  /** True when Enter completed a valid scanner burst and should be prevented from submitting/clicking. */
  completed: boolean;
  /** The captured raw code if completed is true. */
  code?: string;
}

export interface WedgeBuffer {
  feed: (key: string, timestampMs: number) => WedgeKeyEventResult;
  reset: () => void;
  getBuffer: () => string;
}

const IGNORED_KEYS = new Set([
  'Shift',
  'Control',
  'Alt',
  'Meta',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'Dead',
  'Process'
]);

export function createWedgeBuffer(options: WedgeBufferOptions): WedgeBuffer {
  const maxInterKeyMs = options.maxInterKeyMs ?? 50;
  const minLength = options.minLength ?? 3;
  const { onScan } = options;

  let buffer = '';
  let lastKeyTimestamp: number | null = null;
  let burstCharCount = 0;

  const reset = () => {
    buffer = '';
    lastKeyTimestamp = null;
    burstCharCount = 0;
  };

  const feed = (key: string, timestampMs: number): WedgeKeyEventResult => {
    if (IGNORED_KEYS.has(key)) {
      return { completed: false };
    }

    if (key === 'Enter') {
      const gap = lastKeyTimestamp === null ? Infinity : timestampMs - lastKeyTimestamp;
      const isValidBurst =
        buffer.length >= minLength &&
        burstCharCount >= minLength &&
        gap >= 0 &&
        gap < maxInterKeyMs * 2;

      if (isValidBurst) {
        const captured = buffer;
        reset();
        onScan(captured);
        return { completed: true, code: captured };
      }

      reset();
      return { completed: false };
    }

    if (key.length === 1) {
      if (lastKeyTimestamp === null) {
        buffer = key;
        lastKeyTimestamp = timestampMs;
        burstCharCount = 1;
        return { completed: false };
      }

      const delta = timestampMs - lastKeyTimestamp;
      if (delta >= 0 && delta < maxInterKeyMs) {
        buffer += key;
        lastKeyTimestamp = timestampMs;
        burstCharCount += 1;
      } else {
        // Gap too large (human typing): start a fresh candidate from this key
        buffer = key;
        lastKeyTimestamp = timestampMs;
        burstCharCount = 1;
      }

      return { completed: false };
    }

    // Any other navigation/editing key (Escape, Backspace, Tab, arrows) cancels the burst
    reset();
    return { completed: false };
  };

  return {
    feed,
    reset,
    getBuffer: () => buffer
  };
}
