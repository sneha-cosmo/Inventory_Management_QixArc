import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  BarcodeScannerError,
  classifyCameraError,
  createBarcodeScanner,
  createDuplicateSuppressor,
  detectSupport
} from '../src/services/barcodeScanner';

describe('Barcode Scanner Service (src/services/barcodeScanner.ts)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('detectSupport reports barcodeDetector, getUserMedia, and secureContext accurately from stubbed globals', () => {
    // Full support on HTTPS
    vi.stubGlobal('window', {
      isSecureContext: true,
      location: { protocol: 'https:', hostname: 'inventory.example.com' },
      BarcodeDetector: class MockDetector {}
    });
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn()
      }
    });
    expect(detectSupport()).toEqual({
      barcodeDetector: true,
      getUserMedia: true,
      secureContext: true
    });

    // Insecure HTTP, no BarcodeDetector, no getUserMedia
    vi.stubGlobal('window', {
      isSecureContext: false,
      location: { protocol: 'http:', hostname: '192.168.1.50' }
    });
    vi.stubGlobal('navigator', {});
    expect(detectSupport()).toEqual({
      barcodeDetector: false,
      getUserMedia: false,
      secureContext: false
    });

    // Secure context with getUserMedia but no native BarcodeDetector (ZXing fallback case)
    vi.stubGlobal('window', {
      isSecureContext: true,
      location: { protocol: 'http:', hostname: 'localhost' }
    });
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn()
      }
    });
    expect(detectSupport()).toEqual({
      barcodeDetector: false,
      getUserMedia: true,
      secureContext: true
    });
  });

  it('classifyCameraError maps DOMException names cleanly', () => {
    expect(classifyCameraError({ name: 'NotAllowedError' })).toBe('permission_denied');
    expect(classifyCameraError({ name: 'NotFoundError' })).toBe('no_camera');
    expect(classifyCameraError({ name: 'NotReadableError' })).toBe('camera_busy');
    expect(classifyCameraError(new BarcodeScannerError('insecure_context'))).toBe(
      'insecure_context'
    );
    expect(classifyCameraError(new Error('other'))).toBe('unknown');
  });

  it('createDuplicateSuppressor blocks identical codes within 1500 ms and allows them afterwards', () => {
    let fakeClockMs = 0;
    const suppressor = createDuplicateSuppressor(1500, () => fakeClockMs);

    expect(suppressor.shouldEmit('5012345678900')).toBe(true);

    // Same code at 500 ms and 1499 ms -> suppressed
    fakeClockMs = 500;
    expect(suppressor.shouldEmit('5012345678900')).toBe(false);
    fakeClockMs = 1499;
    expect(suppressor.shouldEmit(']E05012345678900\r\n')).toBe(false);

    // Different code immediately -> allowed
    expect(suppressor.shouldEmit('5012345678917')).toBe(true);

    // Original code at 1500 ms -> allowed again
    fakeClockMs = 1500;
    expect(suppressor.shouldEmit('5012345678900')).toBe(true);
  });

  it('start() suppresses duplicates across 1500 ms with fake timers and stop() releases every MediaStream track', async () => {
    const videoStopSpy = vi.fn();
    const auxStopSpy = vi.fn();
    const applyConstraintsSpy = vi.fn().mockResolvedValue(undefined);

    const mockVideoTrack = {
      kind: 'video',
      stop: videoStopSpy,
      getCapabilities: () => ({ torch: true }),
      getSettings: () => ({ deviceId: 'cam-back' }),
      applyConstraints: applyConstraintsSpy
    };
    const mockAuxTrack = {
      kind: 'audio',
      stop: auxStopSpy
    };
    const mockStream = {
      getTracks: () => [mockVideoTrack, mockAuxTrack],
      getVideoTracks: () => [mockVideoTrack]
    } as unknown as MediaStream;

    const detectSpy = vi.fn().mockResolvedValue([
      { rawValue: '5012345678900', format: 'ean_13' }
    ]);

    class FakeBarcodeDetector {
      static async getSupportedFormats() {
        return ['ean_13', 'qr_code'];
      }
      detect = detectSpy;
    }

    vi.stubGlobal('window', {
      isSecureContext: true,
      location: { protocol: 'https:', hostname: 'localhost' },
      BarcodeDetector: FakeBarcodeDetector
    });
    vi.stubGlobal('navigator', {
      mediaDevices: {
        getUserMedia: vi.fn().mockResolvedValue(mockStream),
        enumerateDevices: vi.fn().mockResolvedValue([
          { kind: 'videoinput', deviceId: 'cam-back', label: 'Back Camera' },
          { kind: 'videoinput', deviceId: 'cam-front', label: 'Front Camera' }
        ])
      }
    });

    const mockVideoEl = {
      srcObject: null as MediaStream | null,
      playsInline: false,
      muted: false,
      readyState: 4,
      play: vi.fn().mockResolvedValue(undefined),
      pause: vi.fn()
    } as unknown as HTMLVideoElement;

    let clockMs = 0;
    const scanner = createBarcodeScanner({
      dedupeMs: 1500,
      pollIntervalMs: 100,
      nowFn: () => clockMs
    });

    const onResult = vi.fn();
    const startResult = await scanner.start(mockVideoEl, onResult);

    expect(startResult.engine).toBe('native');
    expect(startResult.torchSupported).toBe(true);
    expect(startResult.cameras).toHaveLength(2);
    expect(mockVideoEl.srcObject).toBe(mockStream);

    // First poll at t=100ms -> fires once
    clockMs = 100;
    await vi.advanceTimersByTimeAsync(100);
    expect(onResult).toHaveBeenCalledTimes(1);
    expect(onResult).toHaveBeenCalledWith('5012345678900', 'ean_13');

    // Polls within 1500ms window -> suppressed
    clockMs = 700;
    await vi.advanceTimersByTimeAsync(200);
    expect(onResult).toHaveBeenCalledTimes(1);

    // Poll after 1500ms window -> fires a second time
    clockMs = 1700;
    await vi.advanceTimersByTimeAsync(150);
    expect(onResult).toHaveBeenCalledTimes(2);

    // Torch toggle applies constraint
    const torchOn = await scanner.toggleTorch(true);
    expect(torchOn).toBe(true);
    expect(applyConstraintsSpy).toHaveBeenCalledWith({
      advanced: [{ torch: true }]
    });

    // stop() must stop EVERY track, detach srcObject, and cancel further polls
    scanner.stop();
    expect(videoStopSpy).toHaveBeenCalledTimes(1);
    expect(auxStopSpy).toHaveBeenCalledTimes(1);
    expect(mockVideoEl.srcObject).toBeNull();
    expect(scanner.isRunning()).toBe(false);

    // Advancing timers after stop() must NOT trigger any further detection
    const detectCountAtStop = detectSpy.mock.calls.length;
    clockMs = 5000;
    await vi.advanceTimersByTimeAsync(500);
    expect(detectSpy).toHaveBeenCalledTimes(detectCountAtStop);
    expect(onResult).toHaveBeenCalledTimes(2);
  });
});
