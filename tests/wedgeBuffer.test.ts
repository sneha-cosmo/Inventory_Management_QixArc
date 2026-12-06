import { describe, it, expect, vi } from 'vitest';
import { createWedgeBuffer } from '../src/rules/wedgeBuffer';
import { LOCALES } from '../src/locales';

describe('Keyboard-Wedge Scanner Buffer (src/rules/wedgeBuffer.ts)', () => {
  it('fires onScan for a rapid burst (< 50 ms inter-key) terminated by Enter', () => {
    const onScan = vi.fn();
    const buf = createWedgeBuffer({ maxInterKeyMs: 50, minLength: 3, onScan });

    const code = '5012345678900';
    let t = 1000;
    for (const ch of code) {
      expect(buf.feed(ch, t).completed).toBe(false);
      t += 15; // 15 ms per keystroke (typical USB/BT HID scanner)
    }

    const end = buf.feed('Enter', t);
    expect(end).toEqual({ completed: true, code: '5012345678900' });
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith('5012345678900');
  });

  it('does NOT fire for slow human typing (>= 50 ms inter-key) followed by Enter', () => {
    const onScan = vi.fn();
    const buf = createWedgeBuffer({ maxInterKeyMs: 50, minLength: 3, onScan });

    const typed = '5012345678900';
    let t = 1000;
    for (const ch of typed) {
      buf.feed(ch, t);
      t += 120; // Human typing speed
    }

    const end = buf.feed('Enter', t);
    expect(end.completed).toBe(false);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('ignores Shift modifier keys within a fast burst and captures alphanumeric SKUs', () => {
    const onScan = vi.fn();
    const buf = createWedgeBuffer({ maxInterKeyMs: 50, minLength: 3, onScan });

    buf.feed('Shift', 100);
    buf.feed('F', 105);
    buf.feed('A', 120);
    buf.feed('B', 135);
    buf.feed('-', 150);
    buf.feed('0', 165);
    buf.feed('0', 180);
    buf.feed('1', 195);
    const end = buf.feed('Enter', 210);

    expect(end).toEqual({ completed: true, code: 'FAB-001' });
    expect(onScan).toHaveBeenCalledWith('FAB-001');
  });

  it('recovers cleanly when a fast hardware scan immediately follows slow human typing', () => {
    const onScan = vi.fn();
    const buf = createWedgeBuffer({ maxInterKeyMs: 50, minLength: 3, onScan });

    // Slow human typing
    buf.feed('x', 100);
    buf.feed('y', 400);

    // Hardware scanner burst starts at t=900
    let t = 900;
    for (const ch of 'THR-POL-001') {
      buf.feed(ch, t);
      t += 12;
    }
    const end = buf.feed('Enter', t);
    expect(end).toEqual({ completed: true, code: 'THR-POL-001' });
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(onScan).toHaveBeenCalledWith('THR-POL-001');
  });

  it('rejects bursts shorter than minLength or cancelled by navigation keys', () => {
    const onScan = vi.fn();
    const buf = createWedgeBuffer({ maxInterKeyMs: 50, minLength: 3, onScan });

    buf.feed('A', 10);
    buf.feed('B', 20);
    expect(buf.feed('Enter', 30).completed).toBe(false);

    buf.feed('1', 100);
    buf.feed('2', 110);
    buf.feed('3', 120);
    buf.feed('Escape', 130);
    expect(buf.feed('Enter', 140).completed).toBe(false);
    expect(onScan).not.toHaveBeenCalled();
  });

  it('has complete English and Tamil locale parity for all new scanner keys', () => {
    const scannerKeys = Object.keys(LOCALES.en).filter(
      key => key.startsWith('scanner.') || key.startsWith('toast.scanner.')
    );
    expect(scannerKeys.length).toBeGreaterThanOrEqual(40);
    const taMap = LOCALES.ta as Record<string, string>;
    for (const key of scannerKeys) {
      expect(typeof taMap[key], `Missing Tamil translation for ${key}`).toBe('string');
      expect(taMap[key].trim().length, `Empty Tamil translation for ${key}`).toBeGreaterThan(0);
    }
  });
});
