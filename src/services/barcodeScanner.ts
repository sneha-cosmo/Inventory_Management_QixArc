/**
 * Framework-free client-side barcode scanner service.
 *
 * - Primary engine: native browser BarcodeDetector API (zero bundle cost).
 * - Fallback engine: @zxing/browser + @zxing/library loaded lazily via dynamic import()
 *   so it never enters the main bundle.
 * - Suppresses duplicate scans of the same code within 1500 ms.
 * - Guarantees complete MediaStream track and timer cleanup in stop().
 * - Never stores camera frames or sends data off-device.
 */

import { normalizeScan } from '../rules/scanParsing';

export const SUPPORTED_BARCODE_FORMATS = [
  'ean_13',
  'ean_8',
  'upc_a',
  'upc_e',
  'code_128',
  'code_39',
  'qr_code'
] as const;

export type SupportedBarcodeFormat = (typeof SUPPORTED_BARCODE_FORMATS)[number];

export interface ScannerSupport {
  barcodeDetector: boolean;
  getUserMedia: boolean;
  secureContext: boolean;
}

export type ScannerEngineType = 'native' | 'zxing';

export type ScannerErrorCode =
  | 'insecure_context'
  | 'unsupported'
  | 'permission_denied'
  | 'no_camera'
  | 'camera_busy'
  | 'unknown';

export interface CameraDeviceInfo {
  deviceId: string;
  label: string;
  facing: 'environment' | 'user' | 'unknown';
}

export interface ScannerStartResult {
  engine: ScannerEngineType;
  cameras: CameraDeviceInfo[];
  activeDeviceId: string | null;
  facingMode: 'environment' | 'user';
  torchSupported: boolean;
}

export interface ScannerStartOptions {
  facingMode?: 'environment' | 'user';
  deviceId?: string;
}

export type ScanResultHandler = (rawValue: string, format?: string) => void;

interface DetectedBarcodeLike {
  rawValue?: string;
  format?: string;
}

interface BarcodeDetectorInstanceLike {
  detect: (source: unknown) => Promise<DetectedBarcodeLike[]>;
}

interface BarcodeDetectorConstructorLike {
  new (options?: { formats?: string[] }): BarcodeDetectorInstanceLike;
  getSupportedFormats?: () => Promise<string[]>;
}

interface GlobalLike {
  window?: {
    isSecureContext?: boolean;
    location?: { protocol?: string; hostname?: string };
    BarcodeDetector?: BarcodeDetectorConstructorLike;
    requestAnimationFrame?: (cb: FrameRequestCallback) => number;
    cancelAnimationFrame?: (id: number) => void;
  };
  navigator?: {
    mediaDevices?: {
      getUserMedia?: (constraints: MediaStreamConstraints) => Promise<MediaStream>;
      enumerateDevices?: () => Promise<MediaDeviceInfo[]>;
    };
  };
}

export class BarcodeScannerError extends Error {
  public readonly code: ScannerErrorCode;

  constructor(code: ScannerErrorCode, message?: string) {
    super(message || code);
    this.name = 'BarcodeScannerError';
    this.code = code;
  }
}

/**
 * Inspects current runtime capabilities for camera barcode scanning.
 */
export function detectSupport(env?: GlobalLike): ScannerSupport {
  const g = env ?? (globalThis as unknown as GlobalLike);
  const win = g.window;
  const nav = g.navigator;

  const hostname = win?.location?.hostname ?? '';
  const protocol = win?.location?.protocol ?? '';
  const inferredSecure =
    protocol === 'https:' || hostname === 'localhost' || hostname === '127.0.0.1';
  const secureContext =
    typeof win?.isSecureContext === 'boolean' ? win.isSecureContext : inferredSecure;

  const getUserMedia = typeof nav?.mediaDevices?.getUserMedia === 'function';
  const barcodeDetector = typeof win?.BarcodeDetector === 'function';

  return {
    barcodeDetector,
    getUserMedia,
    secureContext
  };
}

/**
 * Classifies MediaDevices.getUserMedia errors into actionable UI states.
 */
export function classifyCameraError(error: unknown): ScannerErrorCode {
  if (error instanceof BarcodeScannerError) {
    return error.code;
  }
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name?: unknown }).name)
      : '';

  if (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError'
  ) {
    return 'permission_denied';
  }
  if (
    name === 'NotFoundError' ||
    name === 'DevicesNotFoundError' ||
    name === 'OverconstrainedError'
  ) {
    return 'no_camera';
  }
  if (name === 'NotReadableError' || name === 'TrackStartError' || name === 'AbortError') {
    return 'camera_busy';
  }
  return 'unknown';
}

export interface DuplicateSuppressor {
  shouldEmit: (rawCode: string, nowMs?: number) => boolean;
  reset: () => void;
}

/**
 * Prevents the same barcode from firing more than once within `windowMs` (default 1500 ms).
 */
export function createDuplicateSuppressor(
  windowMs: number = 1500,
  nowFn: () => number = () =>
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : 0
): DuplicateSuppressor {
  const lastSeenByCode = new Map<string, number>();

  return {
    shouldEmit(rawCode: string, explicitNowMs?: number): boolean {
      const normalized = normalizeScan(rawCode);
      if (!normalized) return false;
      const now = explicitNowMs ?? nowFn();
      const prev = lastSeenByCode.get(normalized);
      if (prev !== undefined && now - prev < windowMs) {
        return false;
      }
      lastSeenByCode.set(normalized, now);
      return true;
    },
    reset() {
      lastSeenByCode.clear();
    }
  };
}

function inferCameraFacing(label: string): 'environment' | 'user' | 'unknown' {
  const lower = label.toLowerCase();
  if (lower.includes('back') || lower.includes('rear') || lower.includes('environment')) {
    return 'environment';
  }
  if (lower.includes('front') || lower.includes('user') || lower.includes('facetime')) {
    return 'user';
  }
  return 'unknown';
}

function trackSupportsTorch(track: MediaStreamTrack | undefined): boolean {
  if (!track || typeof track.getCapabilities !== 'function') return false;
  try {
    const caps = track.getCapabilities() as Record<string, unknown>;
    return Boolean(caps && 'torch' in caps && caps.torch);
  } catch {
    return false;
  }
}

export interface BarcodeScannerController {
  start: (
    videoEl: HTMLVideoElement,
    onResult: ScanResultHandler,
    options?: ScannerStartOptions
  ) => Promise<ScannerStartResult>;
  stop: () => void;
  switchCamera: (deviceId?: string) => Promise<ScannerStartResult | null>;
  toggleTorch: (enabled?: boolean) => Promise<boolean>;
  isRunning: () => boolean;
  getTorchEnabled: () => boolean;
  getTorchSupported: () => boolean;
  getCameras: () => CameraDeviceInfo[];
  getEngine: () => ScannerEngineType | null;
}

export interface CreateBarcodeScannerOptions {
  /** Duplicate suppression window in milliseconds (default 1500 ms). */
  dedupeMs?: number;
  /** Interval between native BarcodeDetector frames in milliseconds (default 120 ms). */
  pollIntervalMs?: number;
  /** Optional clock callback for deterministic testing. */
  nowFn?: () => number;
}

/**
 * Creates a reusable camera barcode scanner instance.
 */
export function createBarcodeScanner(
  config: CreateBarcodeScannerOptions = {}
): BarcodeScannerController {
  const dedupeMs = config.dedupeMs ?? 1500;
  const pollIntervalMs = config.pollIntervalMs ?? 120;
  const suppressor = createDuplicateSuppressor(dedupeMs, config.nowFn);

  let activeStream: MediaStream | null = null;
  let activeVideoEl: HTMLVideoElement | null = null;
  let activeCallback: ScanResultHandler | null = null;
  let activeEngine: ScannerEngineType | null = null;
  let activeFacingMode: 'environment' | 'user' = 'environment';
  let activeDeviceId: string | null = null;
  let cameras: CameraDeviceInfo[] = [];
  let torchSupported = false;
  let torchEnabled = false;
  let running = false;
  let runToken = 0;

  let pollTimerId: ReturnType<typeof setTimeout> | null = null;
  let rafId: number | null = null;
  let zxingControls: { stop: () => void } | null = null;

  const cancelScheduledLoops = () => {
    if (pollTimerId !== null) {
      clearTimeout(pollTimerId);
      pollTimerId = null;
    }
    if (rafId !== null) {
      const g = globalThis as unknown as GlobalLike;
      if (typeof g.window?.cancelAnimationFrame === 'function') {
        g.window.cancelAnimationFrame(rafId);
      }
      rafId = null;
    }
  };

  const stop = () => {
    runToken += 1;
    running = false;
    cancelScheduledLoops();

    if (zxingControls) {
      try {
        zxingControls.stop();
      } catch {
        // Ignore cleanup errors from third-party scanner controls
      }
      zxingControls = null;
    }

    if (activeStream) {
      try {
        const tracks = activeStream.getTracks();
        for (const track of tracks) {
          try {
            track.stop();
          } catch {
            // Continue stopping remaining tracks
          }
        }
      } catch {
        // Ignore getTracks failures on synthetic streams
      }
      activeStream = null;
    }

    if (activeVideoEl) {
      try {
        activeVideoEl.pause?.();
      } catch {
        // Ignore pause errors in non-DOM environments
      }
      try {
        (activeVideoEl as { srcObject: MediaStream | null }).srcObject = null;
      } catch {
        // Ignore readonly srcObject mocks
      }
    }

    torchEnabled = false;
    torchSupported = false;
    activeEngine = null;
  };

  const emitIfFresh = (rawValue: string, format?: string) => {
    if (!running || !activeCallback) return;
    if (!suppressor.shouldEmit(rawValue)) return;
    activeCallback(rawValue, format);
  };

  const requestCameraStream = async (
    facingMode: 'environment' | 'user',
    deviceId?: string
  ): Promise<MediaStream> => {
    const g = globalThis as unknown as GlobalLike;
    const getUserMedia = g.navigator?.mediaDevices?.getUserMedia;
    if (typeof getUserMedia !== 'function') {
      throw new BarcodeScannerError('unsupported', 'Camera access is not supported in this browser.');
    }

    const mediaDevices = g.navigator!.mediaDevices!;
    const primaryConstraints: MediaStreamConstraints = deviceId
      ? { video: { deviceId: { exact: deviceId } }, audio: false }
      : { video: { facingMode: { ideal: facingMode } }, audio: false };

    try {
      return await getUserMedia.call(mediaDevices, primaryConstraints);
    } catch (err) {
      const classified = classifyCameraError(err);
      // Fallback to unconstrained video if device/facingMode constraint was too strict
      if (!deviceId && classified === 'no_camera') {
        try {
          return await getUserMedia.call(mediaDevices, { video: true, audio: false });
        } catch (fallbackErr) {
          throw new BarcodeScannerError(classifyCameraError(fallbackErr));
        }
      }
      throw new BarcodeScannerError(classified);
    }
  };

  const listCameras = async (): Promise<CameraDeviceInfo[]> => {
    const g = globalThis as unknown as GlobalLike;
    const enumerate = g.navigator?.mediaDevices?.enumerateDevices;
    if (typeof enumerate !== 'function') return [];
    try {
      const devices = await enumerate.call(g.navigator!.mediaDevices!);
      return devices
        .filter(d => d.kind === 'videoinput')
        .map((d, index) => ({
          deviceId: d.deviceId,
          label: d.label || `Camera ${index + 1}`,
          facing: inferCameraFacing(d.label || '')
        }));
    } catch {
      return [];
    }
  };

  const startNativeLoop = async (
    videoEl: HTMLVideoElement,
    token: number
  ): Promise<boolean> => {
    const g = globalThis as unknown as GlobalLike;
    const DetectorCtor = g.window?.BarcodeDetector;
    if (typeof DetectorCtor !== 'function') return false;

    let formats: string[] = [...SUPPORTED_BARCODE_FORMATS];
    if (typeof DetectorCtor.getSupportedFormats === 'function') {
      try {
        const supported = await DetectorCtor.getSupportedFormats();
        const filtered = formats.filter(f => supported.includes(f));
        if (filtered.length > 0) {
          formats = filtered;
        }
      } catch {
        // Proceed with default format list
      }
    }

    if (token !== runToken) return false;

    let detector: BarcodeDetectorInstanceLike;
    try {
      detector = new DetectorCtor({ formats });
    } catch {
      return false;
    }

    const scheduleNext = () => {
      if (!running || token !== runToken) return;
      pollTimerId = setTimeout(() => {
        pollTimerId = null;
        if (!running || token !== runToken) return;

        const runDetect = async () => {
          if (!running || token !== runToken) return;
          try {
            const readyState = (videoEl as { readyState?: number }).readyState;
            if (readyState === undefined || readyState >= 2) {
              const detected = await detector.detect(videoEl);
              if (running && token === runToken && Array.isArray(detected)) {
                for (const item of detected) {
                  if (item && typeof item.rawValue === 'string' && item.rawValue.trim()) {
                    emitIfFresh(item.rawValue, item.format);
                    break;
                  }
                }
              }
            }
          } catch {
            // Frame decode errors are transient; keep scanning
          } finally {
            scheduleNext();
          }
        };

        if (typeof g.window?.requestAnimationFrame === 'function') {
          rafId = g.window.requestAnimationFrame(() => {
            rafId = null;
            void runDetect();
          });
        } else {
          void runDetect();
        }
      }, pollIntervalMs);
    };

    scheduleNext();
    return true;
  };

  const startZxingFallback = async (
    stream: MediaStream,
    videoEl: HTMLVideoElement,
    token: number
  ): Promise<void> => {
    // Dynamic imports keep ZXing out of the main application bundle
    const [{ BrowserMultiFormatReader }, { BarcodeFormat, DecodeHintType }] = await Promise.all([
      import('@zxing/browser'),
      import('@zxing/library')
    ]);

    if (!running || token !== runToken) return;

    const hints = new Map<number, unknown>();
    hints.set(DecodeHintType.POSSIBLE_FORMATS, [
      BarcodeFormat.EAN_13,
      BarcodeFormat.EAN_8,
      BarcodeFormat.UPC_A,
      BarcodeFormat.UPC_E,
      BarcodeFormat.CODE_128,
      BarcodeFormat.CODE_39,
      BarcodeFormat.QR_CODE
    ]);
    hints.set(DecodeHintType.TRY_HARDER, true);

    const reader = new BrowserMultiFormatReader(hints);
    const controls = await reader.decodeFromStream(stream, videoEl, result => {
      if (!running || token !== runToken) return;
      if (result) {
        const text = result.getText();
        const fmt = String(result.getBarcodeFormat());
        if (text) {
          emitIfFresh(text, fmt);
        }
      }
    });

    if (!running || token !== runToken) {
      controls.stop();
      return;
    }

    zxingControls = controls;
  };

  const start = async (
    videoEl: HTMLVideoElement,
    onResult: ScanResultHandler,
    options: ScannerStartOptions = {}
  ): Promise<ScannerStartResult> => {
    stop();

    const support = detectSupport();
    if (!support.secureContext) {
      throw new BarcodeScannerError(
        'insecure_context',
        'Camera scanning requires HTTPS or localhost.'
      );
    }
    if (!support.getUserMedia) {
      throw new BarcodeScannerError(
        'unsupported',
        'Camera access is not supported by this browser.'
      );
    }

    const token = ++runToken;
    activeFacingMode = options.facingMode ?? 'environment';
    activeDeviceId = options.deviceId ?? null;
    activeVideoEl = videoEl;
    activeCallback = onResult;

    const stream = await requestCameraStream(activeFacingMode, options.deviceId);

    // If stop() was invoked while awaiting permission, release tracks immediately
    if (token !== runToken) {
      for (const track of stream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      throw new BarcodeScannerError('unknown', 'Scanner stopped before start completed.');
    }

    activeStream = stream;
    running = true;

    try {
      (videoEl as { playsInline?: boolean }).playsInline = true;
      (videoEl as { muted?: boolean }).muted = true;
      (videoEl as { srcObject: MediaStream | null }).srcObject = stream;
      if (typeof videoEl.play === 'function') {
        await videoEl.play();
      }
    } catch {
      // Autoplay might resolve asynchronously in some browsers; continue
    }

    const videoTrack = stream.getVideoTracks?.()[0] ?? stream.getTracks?.()[0];
    const trackSettings = videoTrack?.getSettings?.();
    if (trackSettings?.deviceId) {
      activeDeviceId = trackSettings.deviceId;
    }
    torchSupported = trackSupportsTorch(videoTrack);
    torchEnabled = false;
    cameras = await listCameras();

    if (token !== runToken) {
      stop();
      throw new BarcodeScannerError('unknown', 'Scanner stopped during initialization.');
    }

    const nativeStarted = await startNativeLoop(videoEl, token);
    if (nativeStarted) {
      activeEngine = 'native';
    } else {
      activeEngine = 'zxing';
      await startZxingFallback(stream, videoEl, token);
    }

    return {
      engine: activeEngine,
      cameras,
      activeDeviceId,
      facingMode: activeFacingMode,
      torchSupported
    };
  };

  const switchCamera = async (deviceId?: string): Promise<ScannerStartResult | null> => {
    if (!activeVideoEl || !activeCallback) return null;

    let nextDeviceId = deviceId;
    let nextFacing: 'environment' | 'user' =
      activeFacingMode === 'environment' ? 'user' : 'environment';

    if (!nextDeviceId && cameras.length >= 2) {
      const currentIdx = cameras.findIndex(c => c.deviceId === activeDeviceId);
      const nextCam = cameras[(currentIdx + 1) % cameras.length];
      if (nextCam) {
        nextDeviceId = nextCam.deviceId;
        if (nextCam.facing !== 'unknown') {
          nextFacing = nextCam.facing;
        }
      }
    }

    return start(activeVideoEl, activeCallback, {
      facingMode: nextFacing,
      deviceId: nextDeviceId
    });
  };

  const toggleTorch = async (desired?: boolean): Promise<boolean> => {
    if (!activeStream || !torchSupported) return false;
    const videoTrack = activeStream.getVideoTracks?.()[0] ?? activeStream.getTracks?.()[0];
    if (!videoTrack || typeof videoTrack.applyConstraints !== 'function') return false;

    const next = typeof desired === 'boolean' ? desired : !torchEnabled;
    try {
      await videoTrack.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet]
      });
      torchEnabled = next;
      return torchEnabled;
    } catch {
      return torchEnabled;
    }
  };

  return {
    start,
    stop,
    switchCamera,
    toggleTorch,
    isRunning: () => running,
    getTorchEnabled: () => torchEnabled,
    getTorchSupported: () => torchSupported,
    getCameras: () => cameras,
    getEngine: () => activeEngine
  };
}
