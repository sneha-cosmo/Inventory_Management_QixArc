import { useEffect, useRef } from 'react';
import { createWedgeBuffer } from '../rules/wedgeBuffer';

export { createWedgeBuffer } from '../rules/wedgeBuffer';
export type { WedgeBuffer, WedgeBufferOptions, WedgeKeyEventResult } from '../rules/wedgeBuffer';

export interface UseWedgeScannerOptions {
  /** Enable or disable global keyboard-wedge capture. */
  enabled: boolean;
  /** Called with the raw scanned string when a rapid scanner burst ends with Enter. */
  onScan: (rawCode: string) => void;
  /** Maximum inter-key delay in milliseconds to classify input as a scanner burst. Default: 50. */
  maxInterKeyMs?: number;
  /** Minimum characters in a burst before Enter triggers a scan. Default: 3. */
  minLength?: number;
  /**
   * When true, never intercept keystrokes while an input/textarea/select is focused.
   * When false (default), ignores normal human typing in inputs, but still captures
   * genuine hardware-scanner bursts (< 50 ms apart) ending with Enter.
   */
  ignoreFocusedInputsCompletely?: boolean;
}

function isEditableElement(target: EventTarget | null): boolean {
  if (!target || typeof target !== 'object') return false;
  const el = target as { tagName?: string; isContentEditable?: boolean };
  if (el.isContentEditable) return true;
  const tag = (el.tagName || '').toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * Global hook for capturing USB / Bluetooth HID keyboard-wedge barcode scanners.
 *
 * Distinguishes hardware scanner bursts (< 50 ms between keys, ending with Enter)
 * from normal human typing so standard inputs and forms continue working normally.
 */
export function useWedgeScanner({
  enabled,
  onScan,
  maxInterKeyMs = 50,
  minLength = 3,
  ignoreFocusedInputsCompletely = false
}: UseWedgeScannerOptions): void {
  const onScanRef = useRef(onScan);
  onScanRef.current = onScan;

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') return;

    const buffer = createWedgeBuffer({
      maxInterKeyMs,
      minLength,
      onScan: rawCode => {
        onScanRef.current(rawCode);
      }
    });

    const handleKeyDown = (event: KeyboardEvent) => {
      // Ignore keyboard shortcuts with Ctrl/Alt/Meta modifiers
      if (event.ctrlKey || event.altKey || event.metaKey) {
        buffer.reset();
        return;
      }

      const inEditable = isEditableElement(event.target);
      if (inEditable && ignoreFocusedInputsCompletely) {
        buffer.reset();
        return;
      }

      const timestamp =
        typeof event.timeStamp === 'number' && event.timeStamp > 0
          ? event.timeStamp
          : typeof performance !== 'undefined' && typeof performance.now === 'function'
            ? performance.now()
            : 0;

      const result = buffer.feed(event.key, timestamp);

      if (result.completed) {
        event.preventDefault();
        // If a hardware scan fired while an input happened to have focus, strip the
        // scanner burst suffix if it was appended directly into that input.
        if (inEditable && result.code) {
          const inputEl = event.target as HTMLInputElement | HTMLTextAreaElement;
          if (typeof inputEl.value === 'string' && inputEl.value.endsWith(result.code)) {
            const cleaned = inputEl.value.slice(0, inputEl.value.length - result.code.length);
            inputEl.value = cleaned;
          }
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      buffer.reset();
    };
  }, [enabled, maxInterKeyMs, minLength, ignoreFocusedInputsCompletely]);
}
