import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Barcode,
  Camera,
  CheckCircle2,
  Flashlight,
  FlashlightOff,
  History,
  Layers,
  Plus,
  RefreshCcw,
  Scan,
  SwitchCamera,
  Trash2,
  Volume2,
  VolumeX
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger
} from '@/components/ui/dialog';
import type { InventoryItem, Staff } from '../../types';
import { LOCALES, Language } from '../../locales';
import { Clock as AppClock } from '../../rules/clock';
import { classifyScan, resolveItem } from '../../rules/scanParsing';
import {
  BarcodeScannerController,
  CameraDeviceInfo,
  ScannerEngineType,
  ScannerErrorCode,
  classifyCameraError,
  createBarcodeScanner
} from '../../services/barcodeScanner';
import { useWedgeScanner } from '../../hooks/useWedgeScanner';
import { useActionGate } from '../../hooks/useInventoryStore';

const SOUND_PREF_KEY = 'inventory_scan_sound';
const MAX_SCAN_HISTORY = 20;

type CameraStatus = 'idle' | 'requesting' | 'ready' | ScannerErrorCode;

interface ScanHistoryEntry {
  id: number;
  code: string;
  time: string;
  status: 'found' | 'not_found' | 'ambiguous';
  itemName?: string;
}

export interface ScannedCartEntry {
  item: InventoryItem;
  quantity: number;
}

export interface ScannerDialogProps {
  inventory: InventoryItem[];
  onScan: (item: InventoryItem) => void;
  trigger?: React.ReactElement;
  language?: Language;
  currentUser?: Staff;
  allowContinuousToggle?: boolean;
  defaultContinuousMode?: boolean;
  onAddNewItem?: (barcode: string) => void;
  onApplyCart?: (entries: ScannedCartEntry[]) => void;
}

function readSoundPreference(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const saved = window.localStorage.getItem(SOUND_PREF_KEY);
    return saved !== 'off';
  } catch {
    return true;
  }
}

function persistSoundPreference(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(SOUND_PREF_KEY, enabled ? 'on' : 'off');
  } catch {
    // Ignore storage quota or privacy-mode errors
  }
}

function playSuccessBeep(): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  try {
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.08, ctx.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.11);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.12);
    osc.onended = () => {
      void ctx.close();
    };
  } catch {
    // Ignore autoplay restrictions
  }
}

function triggerHapticFeedback(): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(80);
    } catch {
      // Ignore vibration errors
    }
  }
}

export function ScannerDialog({
  inventory,
  onScan,
  trigger,
  language = 'en',
  currentUser,
  allowContinuousToggle = false,
  defaultContinuousMode = false,
  onAddNewItem,
  onApplyCart
}: ScannerDialogProps) {
  const t = LOCALES[language];
  const createItemGate = useActionGate(currentUser, 'createItem', language);

  const [open, setOpen] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [engine, setEngine] = useState<ScannerEngineType | null>(null);
  const [cameras, setCameras] = useState<CameraDeviceInfo[]>([]);
  const [activeDeviceId, setActiveDeviceId] = useState<string | null>(null);
  const [torchSupported, setTorchSupported] = useState(false);
  const [torchEnabled, setTorchEnabled] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => readSoundPreference());
  const [continuousMode, setContinuousMode] = useState<boolean>(
    allowContinuousToggle && defaultContinuousMode
  );
  const [showHistory, setShowHistory] = useState(false);

  const [lastMatched, setLastMatched] = useState<InventoryItem | null>(null);
  const [notFoundState, setNotFoundState] = useState<{
    code: string;
    invalidCheckDigit: boolean;
  } | null>(null);
  const [ambiguousItems, setAmbiguousItems] = useState<InventoryItem[]>([]);
  const [scannedCart, setScannedCart] = useState<ScannedCartEntry[]>([]);
  const [scanHistory, setScanHistory] = useState<ScanHistoryEntry[]>([]);
  const [liveAnnouncement, setLiveAnnouncement] = useState('');

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const scannerRef = useRef<BarcodeScannerController | null>(null);
  const historySeqRef = useRef(0);
  const cameraRetryCounterRef = useRef(0);
  const [cameraRetryTick, setCameraRetryTick] = useState(0);

  const isDevMode = Boolean(
    (import.meta as ImportMeta & { env?: { DEV?: boolean } }).env?.DEV
  );

  const recordHistory = useCallback(
    (entry: Omit<ScanHistoryEntry, 'id' | 'time'>) => {
      historySeqRef.current += 1;
      const next: ScanHistoryEntry = {
        id: historySeqRef.current,
        time: AppClock.formatDisplayTime(),
        ...entry
      };
      setScanHistory(prev => [next, ...prev].slice(0, MAX_SCAN_HISTORY));
    },
    []
  );

  const handleMatchedItem = useCallback(
    (item: InventoryItem, rawCode: string) => {
      if (soundEnabled) {
        playSuccessBeep();
      }
      triggerHapticFeedback();

      setLastMatched(item);
      setNotFoundState(null);
      setAmbiguousItems([]);
      setManualCode('');
      setLiveAnnouncement(`${t['scanner.matchedPrefix']} ${item.name} (${item.sku})`);
      recordHistory({ code: rawCode, status: 'found', itemName: item.name });

      if (continuousMode) {
        setScannedCart(prev => {
          const existing = prev.find(e => e.item.id === item.id);
          if (existing) {
            return prev.map(e =>
              e.item.id === item.id ? { ...e, quantity: e.quantity + 1 } : e
            );
          }
          return [...prev, { item, quantity: 1 }];
        });
        onScan(item);
      } else {
        onScan(item);
        setOpen(false);
      }
    },
    [soundEnabled, continuousMode, onScan, recordHistory, t]
  );

  const handleRawCode = useCallback(
    (rawInput: string) => {
      const classification = classifyScan(rawInput);
      const resolved = resolveItem(rawInput, inventory);

      if ('item' in resolved) {
        handleMatchedItem(resolved.item, rawInput.trim());
        return;
      }

      if ('ambiguous' in resolved) {
        setLastMatched(null);
        setNotFoundState(null);
        setAmbiguousItems(resolved.ambiguous);
        setLiveAnnouncement(t['scanner.ambiguousTitle']);
        recordHistory({ code: rawInput.trim(), status: 'ambiguous' });
        return;
      }

      const displayCode = resolved.normalizedCode || rawInput.trim();
      if (!displayCode) return;
      const invalidCheckDigit =
        (classification.kind === 'ean13' ||
          classification.kind === 'ean8' ||
          classification.kind === 'upc') &&
        !classification.valid;

      setLastMatched(null);
      setAmbiguousItems([]);
      setNotFoundState({ code: displayCode, invalidCheckDigit });
      setLiveAnnouncement(`${t['scanner.notFoundPrefix']} ${displayCode}`);
      recordHistory({ code: displayCode, status: 'not_found' });
    },
    [inventory, handleMatchedItem, recordHistory, t]
  );

  const handleRawCodeRef = useRef(handleRawCode);
  handleRawCodeRef.current = handleRawCode;

  // Capture USB / Bluetooth keyboard-wedge bursts while the dialog is open
  // without intercepting normal typing inside the manual entry input.
  useWedgeScanner({
    enabled: open,
    onScan: code => handleRawCodeRef.current(code),
    ignoreFocusedInputsCompletely: true
  });

  const stopCamera = useCallback(() => {
    if (scannerRef.current) {
      scannerRef.current.stop();
    }
    setTorchEnabled(false);
    setTorchSupported(false);
    setEngine(null);
  }, []);

  // Manage live camera lifecycle: start on open, stop on close/unmount/tab-hidden
  useEffect(() => {
    if (!open) {
      stopCamera();
      setCameraStatus('idle');
      return;
    }

    let cancelled = false;
    if (!scannerRef.current) {
      scannerRef.current = createBarcodeScanner();
    }
    const scanner = scannerRef.current;

    const startCamera = async () => {
      if (cancelled) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const videoEl = videoRef.current;
      if (!videoEl) return;

      setCameraStatus('requesting');
      try {
        const result = await scanner.start(
          videoEl,
          rawValue => {
            handleRawCodeRef.current(rawValue);
          },
          { facingMode: 'environment' }
        );
        if (cancelled) {
          scanner.stop();
          return;
        }
        setEngine(result.engine);
        setCameras(result.cameras);
        setActiveDeviceId(result.activeDeviceId);
        setTorchSupported(result.torchSupported);
        setTorchEnabled(false);
        setCameraStatus('ready');
      } catch (err) {
        if (cancelled) return;
        const code = classifyCameraError(err);
        setCameraStatus(code);
        setEngine(null);
        setTorchSupported(false);
        setTorchEnabled(false);
      }
    };

    // Wait one animation frame so DialogContent mounts the <video> ref cleanly
    const mountTimer = setTimeout(() => {
      void startCamera();
    }, 30);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        scanner.stop();
        setTorchEnabled(false);
        setCameraStatus('idle');
      } else if (open && !cancelled) {
        void startCamera();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      cancelled = true;
      clearTimeout(mountTimer);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      scanner.stop();
      setTorchEnabled(false);
      setTorchSupported(false);
      setEngine(null);
    };
  }, [open, stopCamera, cameraRetryTick]);

  const handleToggleSound = () => {
    setSoundEnabled(prev => {
      const next = !prev;
      persistSoundPreference(next);
      return next;
    });
  };

  const handleSwitchCamera = async (deviceId?: string) => {
    if (!scannerRef.current) return;
    setCameraStatus('requesting');
    try {
      const result = await scannerRef.current.switchCamera(deviceId);
      if (result) {
        setEngine(result.engine);
        setCameras(result.cameras);
        setActiveDeviceId(result.activeDeviceId);
        setTorchSupported(result.torchSupported);
        setTorchEnabled(false);
        setCameraStatus('ready');
      }
    } catch (err) {
      setCameraStatus(classifyCameraError(err));
    }
  };

  const handleToggleTorch = async () => {
    if (!scannerRef.current) return;
    const next = await scannerRef.current.toggleTorch();
    setTorchEnabled(next);
  };

  const handleRetryCamera = () => {
    cameraRetryCounterRef.current += 1;
    setCameraRetryTick(cameraRetryCounterRef.current);
  };

  const handleDialogOpenChange = (nextOpen: boolean) => {
    if (!nextOpen) {
      stopCamera();
      setNotFoundState(null);
      setAmbiguousItems([]);
      setLastMatched(null);
      setManualCode('');
    }
    setOpen(nextOpen);
  };

  const errorBanner = useMemo(() => {
    switch (cameraStatus) {
      case 'permission_denied':
        return {
          title: t['scanner.statusPermissionDeniedTitle'],
          body: t['scanner.statusPermissionDeniedBody'],
          canRetry: true
        };
      case 'no_camera':
        return {
          title: t['scanner.statusNoCameraTitle'],
          body: t['scanner.statusNoCameraBody'],
          canRetry: true
        };
      case 'camera_busy':
        return {
          title: t['scanner.statusCameraBusyTitle'],
          body: t['scanner.statusCameraBusyBody'],
          canRetry: true
        };
      case 'insecure_context':
        return {
          title: t['scanner.statusInsecureContextTitle'],
          body: t['scanner.statusInsecureContextBody'],
          canRetry: false
        };
      case 'unsupported':
        return {
          title: t['scanner.statusUnsupportedTitle'],
          body: t['scanner.statusUnsupportedBody'],
          canRetry: false
        };
      case 'unknown':
        return {
          title: t['scanner.statusUnknownTitle'],
          body: t['scanner.statusUnknownBody'],
          canRetry: true
        };
      default:
        return null;
    }
  }, [cameraStatus, t]);

  const totalCartQuantity = scannedCart.reduce((sum, entry) => sum + entry.quantity, 0);

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogTrigger
        render={
          trigger || (
            <button
              type="button"
              aria-label={t['scanner.triggerFinder']}
              className="flex items-center gap-2 p-3 bg-white border border-gray-200 rounded-2xl shadow-sm text-gray-500 hover:text-indigo-600 hover:border-indigo-200 transition-all active:scale-95 cursor-pointer"
            >
              <Scan size={20} aria-hidden="true" />
              <span className="text-sm font-semibold pr-1">{t['scanner.triggerFinder']}</span>
            </button>
          )
        }
      />

      <DialogContent className="sm:max-w-[520px] max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex flex-wrap items-center justify-between gap-2 pr-6">
            <DialogTitle className="flex items-center gap-2">
              <Scan className="text-indigo-600 w-5 h-5" aria-hidden="true" />
              {t['scanner.title']}
            </DialogTitle>
            <div className="flex items-center gap-1.5">
              {engine && cameraStatus === 'ready' && (
                <Badge
                  variant="outline"
                  className="bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px] font-semibold"
                >
                  {engine === 'native' ? t['scanner.engineNative'] : t['scanner.engineZxing']}
                </Badge>
              )}
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                onClick={handleToggleSound}
                aria-label={soundEnabled ? t['scanner.soundOn'] : t['scanner.soundOff']}
                title={soundEnabled ? t['scanner.soundOn'] : t['scanner.soundOff']}
              >
                {soundEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4 text-slate-400" />}
              </Button>
              <Button
                type="button"
                variant={showHistory ? 'default' : 'outline'}
                size="icon-sm"
                onClick={() => setShowHistory(prev => !prev)}
                aria-label={t['scanner.historyTitle']}
                title={t['scanner.historyTitle']}
              >
                <History className="w-4 h-4" />
              </Button>
            </div>
          </div>
          <DialogDescription>{t['scanner.description']}</DialogDescription>
        </DialogHeader>

        {/* Screen-reader live region announcing scan outcomes */}
        <div role="status" aria-live="polite" className="sr-only">
          {liveAnnouncement}
        </div>

        <div className="space-y-4 py-2">
          {/* Live camera preview container */}
          <div className="relative aspect-video bg-slate-950 rounded-2xl border border-slate-800 overflow-hidden flex items-center justify-center">
            <video
              ref={videoRef}
              playsInline
              muted
              autoPlay
              className={`w-full h-full object-cover ${cameraStatus === 'ready' ? 'opacity-100' : 'opacity-0'}`}
            />

            {/* Viewfinder scan frame overlay when live */}
            {cameraStatus === 'ready' && (
              <>
                <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                  <div className="w-3/4 h-3/5 relative rounded-xl border-2 border-white/70 shadow-[0_0_0_9999px_rgba(15,23,42,0.45)]">
                    <span className="absolute -top-0.5 -left-0.5 w-5 h-5 border-t-4 border-l-4 border-emerald-400 rounded-tl-lg" />
                    <span className="absolute -top-0.5 -right-0.5 w-5 h-5 border-t-4 border-r-4 border-emerald-400 rounded-tr-lg" />
                    <span className="absolute -bottom-0.5 -left-0.5 w-5 h-5 border-b-4 border-l-4 border-emerald-400 rounded-bl-lg" />
                    <span className="absolute -bottom-0.5 -right-0.5 w-5 h-5 border-b-4 border-r-4 border-emerald-400 rounded-br-lg" />
                  </div>
                </div>

                {/* Camera controls overlay */}
                <div className="absolute top-2.5 right-2.5 flex items-center gap-1.5 z-10">
                  {torchSupported && (
                    <Button
                      type="button"
                      size="icon-sm"
                      variant="secondary"
                      onClick={handleToggleTorch}
                      aria-label={torchEnabled ? t['scanner.torchOn'] : t['scanner.torchOff']}
                      title={torchEnabled ? t['scanner.torchOn'] : t['scanner.torchOff']}
                      className="bg-slate-900/75 text-white hover:bg-slate-900 border border-white/15"
                    >
                      {torchEnabled ? (
                        <Flashlight className="w-4 h-4 text-amber-300" />
                      ) : (
                        <FlashlightOff className="w-4 h-4" />
                      )}
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="icon-sm"
                    variant="secondary"
                    onClick={() => void handleSwitchCamera()}
                    aria-label={t['scanner.switchCamera']}
                    title={t['scanner.switchCamera']}
                    className="bg-slate-900/75 text-white hover:bg-slate-900 border border-white/15"
                  >
                    <SwitchCamera className="w-4 h-4" />
                  </Button>
                </div>

                <div className="absolute bottom-2 inset-x-3 text-center pointer-events-none">
                  <span className="inline-block px-2.5 py-1 rounded-md bg-slate-950/75 text-[11px] font-medium text-white">
                    {t['scanner.statusReady']}
                  </span>
                </div>
              </>
            )}

            {/* Requesting permission state */}
            {cameraStatus === 'requesting' && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center text-slate-200">
                <Camera className="w-8 h-8 text-indigo-400 animate-pulse" aria-hidden="true" />
                <p className="text-xs font-semibold">{t['scanner.statusRequesting']}</p>
              </div>
            )}

            {/* Clear non-working camera states */}
            {errorBanner && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 p-5 text-center bg-slate-900/95 text-slate-100">
                <AlertTriangle className="w-7 h-7 text-amber-400 shrink-0" aria-hidden="true" />
                <p className="text-sm font-bold">{errorBanner.title}</p>
                <p className="text-xs text-slate-300 max-w-sm leading-relaxed">
                  {errorBanner.body}
                </p>
                {errorBanner.canRetry && (
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={handleRetryCamera}
                    className="mt-1 gap-1.5"
                  >
                    <RefreshCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    {t['scanner.retryCamera']}
                  </Button>
                )}
              </div>
            )}
          </div>

          {/* Camera selector (when multiple video inputs exist) + Continuous mode toggle */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            {cameras.length >= 2 && (
              <label className="flex items-center gap-2 text-xs text-slate-600 flex-1 min-w-[180px]">
                <Camera className="w-3.5 h-3.5 text-slate-400 shrink-0" aria-hidden="true" />
                <select
                  aria-label={t['scanner.selectCamera']}
                  value={activeDeviceId || ''}
                  onChange={e => void handleSwitchCamera(e.target.value)}
                  className="flex-1 h-9 rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700"
                >
                  {cameras.map(cam => (
                    <option key={cam.deviceId} value={cam.deviceId}>
                      {cam.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            {allowContinuousToggle && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer select-none px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50">
                <input
                  type="checkbox"
                  checked={continuousMode}
                  onChange={e => setContinuousMode(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <Layers className="w-3.5 h-3.5 text-indigo-600" aria-hidden="true" />
                <span>{t['scanner.continuousMode']}</span>
              </label>
            )}
          </div>

          {/* Dev-only quick scan helpers (strictly stripped from production builds) */}
          {isDevMode && (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
              <span className="font-semibold">{t['scanner.devTestLabel']}</span>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => handleRawCode('5012345678900')}
              >
                5012345678900 (FAB-COT-001)
              </Button>
              <Button
                type="button"
                size="xs"
                variant="outline"
                onClick={() => handleRawCode('5012345678917')}
              >
                5012345678917 (THR-POL-001)
              </Button>
            </div>
          )}

          {/* Manual entry box — ALWAYS works even when camera is unavailable */}
          <form
            onSubmit={e => {
              e.preventDefault();
              handleRawCode(manualCode);
            }}
            className="space-y-2"
          >
            <div className="relative">
              <Input
                ref={manualInputRef}
                aria-label={t['scanner.manualInputLabel']}
                placeholder={t['scanner.manualPlaceholder']}
                value={manualCode}
                onChange={e => setManualCode(e.target.value)}
                className="rounded-xl h-11 pl-10 pr-24 focus:ring-indigo-500"
              />
              <Barcode
                className="absolute left-3 top-3 text-slate-400 w-5 h-5 pointer-events-none"
                aria-hidden="true"
              />
              <Button
                type="submit"
                className="absolute right-1 top-1 h-9 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs px-3"
              >
                {t['scanner.manualSubmit']}
              </Button>
            </div>
            <p className="text-[11px] text-slate-500 px-1">{t['scanner.wedgeHint']}</p>
          </form>

          {/* Matched item highlight */}
          {lastMatched && (
            <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900">
              <div className="flex items-center gap-2.5 min-w-0">
                <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" aria-hidden="true" />
                <div className="min-w-0">
                  <p className="text-xs font-bold truncate">
                    {t['scanner.matchedPrefix']} {lastMatched.name}
                  </p>
                  <p className="text-[11px] text-emerald-700 font-mono truncate">
                    {lastMatched.sku}
                    {lastMatched.barcode ? ` · ${lastMatched.barcode}` : ''}
                  </p>
                </div>
              </div>
              <Badge className="bg-emerald-600 text-white text-[10px] shrink-0">
                {lastMatched.currentStock} {lastMatched.unit}
              </Badge>
            </div>
          )}

          {/* Ambiguous match selector */}
          {ambiguousItems.length > 0 && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 space-y-2">
              <p className="text-xs font-bold text-amber-900">{t['scanner.ambiguousTitle']}</p>
              <div className="space-y-1.5">
                {ambiguousItems.map(item => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleMatchedItem(item, item.barcode || item.sku)}
                    className="w-full flex items-center justify-between p-2 rounded-lg bg-white border border-amber-200 hover:border-indigo-400 text-left text-xs transition-colors"
                  >
                    <span className="font-semibold text-slate-900">{item.name}</span>
                    <span className="font-mono text-slate-500">{item.sku}</span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Not found state with permission-gated "Add as new item" */}
          {notFoundState && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5 min-w-0">
                  <p className="text-xs font-semibold text-rose-800 break-all">
                    {t['scanner.notFoundPrefix']}{' '}
                    <span className="font-mono font-bold">{notFoundState.code}</span>
                  </p>
                  {notFoundState.invalidCheckDigit && (
                    <p className="text-[11px] text-amber-700 font-medium">
                      {t['scanner.invalidCheckDigitNote']}
                    </p>
                  )}
                </div>
                {createItemGate.allowed && onAddNewItem && (
                  <Button
                    type="button"
                    size="sm"
                    onClick={() => {
                      const codeToCreate = notFoundState.code;
                      handleDialogOpenChange(false);
                      onAddNewItem(codeToCreate);
                    }}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs gap-1.5 shrink-0"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    {t['scanner.addAsNewItem']}
                  </Button>
                )}
              </div>
            </div>
          )}

          {/* Continuous mode running cart */}
          {continuousMode && scannedCart.length > 0 && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-slate-800">
                  {t['scanner.scannedCartTitle']} ({totalCartQuantity})
                </p>
                <Button
                  type="button"
                  size="xs"
                  variant="ghost"
                  onClick={() => setScannedCart([])}
                  className="text-slate-500 hover:text-rose-600 gap-1"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  {t['scanner.scannedCartClear']}
                </Button>
              </div>
              <div className="max-h-36 overflow-y-auto divide-y divide-slate-200/70">
                {scannedCart.map(entry => (
                  <div
                    key={entry.item.id}
                    className="py-1.5 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{entry.item.name}</p>
                      <p className="text-[10px] text-slate-500 font-mono">{entry.item.sku}</p>
                    </div>
                    <Badge variant="outline" className="font-mono font-bold bg-white">
                      × {entry.quantity}
                    </Badge>
                  </div>
                ))}
              </div>
              {onApplyCart && (
                <Button
                  type="button"
                  onClick={() => {
                    onApplyCart(scannedCart);
                    setScannedCart([]);
                    handleDialogOpenChange(false);
                  }}
                  className="w-full bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold"
                >
                  {t['scanner.scannedCartDone']} ({totalCartQuantity})
                </Button>
              )}
            </div>
          )}

          {/* Optional in-memory Scan History (last 20 scans) */}
          {showHistory && (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
              <p className="text-xs font-bold text-slate-800">
                {t['scanner.historyTitle']} ({scanHistory.length}/{MAX_SCAN_HISTORY})
              </p>
              {scanHistory.length === 0 ? (
                <p className="text-xs text-slate-500">{t['scanner.historyEmpty']}</p>
              ) : (
                <ul className="max-h-40 overflow-y-auto divide-y divide-slate-200/70 text-xs">
                  {scanHistory.map(entry => (
                    <li
                      key={entry.id}
                      className="py-1.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-mono font-semibold text-slate-800 truncate">
                          {entry.code}
                        </p>
                        {entry.itemName && (
                          <p className="text-[11px] text-slate-600 truncate">{entry.itemName}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <Badge
                          variant="outline"
                          className={
                            entry.status === 'found'
                              ? 'bg-emerald-50 text-emerald-700 border-emerald-200 text-[10px]'
                              : entry.status === 'ambiguous'
                                ? 'bg-amber-50 text-amber-700 border-amber-200 text-[10px]'
                                : 'bg-rose-50 text-rose-700 border-rose-200 text-[10px]'
                          }
                        >
                          {entry.status === 'found'
                            ? t['scanner.historyFound']
                            : entry.status === 'ambiguous'
                              ? t['scanner.historyAmbiguous']
                              : t['scanner.historyNotFound']}
                        </Badge>
                        <span className="text-[10px] font-mono text-slate-400">{entry.time}</span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
