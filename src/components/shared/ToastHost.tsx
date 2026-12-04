import React, { useEffect, useSyncExternalStore } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Info,
  X
} from 'lucide-react';
import { formatLocaleMessage, Language, LOCALES } from '../../locales';
import {
  clearAllToasts,
  dismissNewestToast,
  dismissToast,
  getToastSnapshot,
  notify,
  pauseToastTimer,
  resumeToastTimer,
  subscribeToasts,
  ToastItem,
  ToastVariant
} from '../../utils/toastBus';

export interface ToastAriaProps {
  role: 'status' | 'alert';
  'aria-live': 'polite' | 'assertive';
}

export function getToastAriaProps(variant: ToastVariant): ToastAriaProps {
  if (variant === 'warning' || variant === 'error') {
    return { role: 'alert', 'aria-live': 'assertive' };
  }
  return { role: 'status', 'aria-live': 'polite' };
}

function ToastVariantIcon({ variant }: { variant: ToastVariant }) {
  switch (variant) {
    case 'success':
      return <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" aria-hidden="true" />;
    case 'warning':
      return <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />;
    case 'error':
      return <AlertCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" aria-hidden="true" />;
    case 'simulation':
      return <FlaskConical className="w-4 h-4 text-violet-600 shrink-0 mt-0.5" aria-hidden="true" />;
    case 'info':
    default:
      return <Info className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" aria-hidden="true" />;
  }
}

function getVariantSurfaceClasses(variant: ToastVariant): string {
  switch (variant) {
    case 'success':
      return 'bg-white border-emerald-200 text-slate-900';
    case 'warning':
      return 'bg-amber-50 border-amber-300 text-amber-950';
    case 'error':
      return 'bg-rose-50 border-rose-300 text-rose-950';
    case 'simulation':
      return 'bg-violet-50 border-violet-200 text-violet-950';
    case 'info':
    default:
      return 'bg-white border-indigo-200 text-slate-900';
  }
}

export interface ToastCardProps {
  toast: ToastItem;
  language: Language;
  onDismiss: (id: string) => void;
  onPause: (id: string) => void;
  onResume: (id: string) => void;
}

export function ToastCard({
  toast,
  language,
  onDismiss,
  onPause,
  onResume
}: ToastCardProps) {
  const t = LOCALES[language];
  const aria = getToastAriaProps(toast.variant);
  const message = formatLocaleMessage(language, toast.messageKey, toast.params);

  return (
    <div
      role={aria.role}
      aria-live={aria['aria-live']}
      aria-atomic="true"
      data-toast-id={toast.id}
      data-toast-variant={toast.variant}
      data-toast-sticky={toast.sticky ? 'true' : 'false'}
      onMouseEnter={() => onPause(toast.id)}
      onMouseLeave={() => onResume(toast.id)}
      onFocus={() => onPause(toast.id)}
      onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
          onResume(toast.id);
        }
      }}
      className={`pointer-events-auto w-full rounded-xl border shadow-lg px-3.5 py-3 text-xs flex items-start gap-2.5 transition-all duration-200 motion-reduce:transition-none motion-reduce:animate-none ${getVariantSurfaceClasses(toast.variant)}`}
    >
      <ToastVariantIcon variant={toast.variant} />

      <div className="min-w-0 flex-1 space-y-1">
        {toast.variant === 'simulation' && (
          <span
            data-toast-simulation-badge="true"
            className="inline-flex items-center rounded-md bg-violet-100 border border-violet-300 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-violet-800"
          >
            {t['toast.badge.simulation']}
          </span>
        )}

        <p className="font-medium leading-relaxed break-words">{message}</p>

        {toast.details && toast.details.length > 0 && (
          <ul
            data-toast-details="true"
            className="list-disc pl-4 space-y-0.5 text-[11px] leading-snug opacity-90"
          >
            {toast.details.map((detail, index) => (
              <li key={`${toast.id}-detail-${index}`}>{detail}</li>
            ))}
          </ul>
        )}

        {toast.action && (
          <div className="pt-1">
            <button
              type="button"
              onClick={() => {
                toast.action?.onClick();
                onDismiss(toast.id);
              }}
              className="inline-flex items-center rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white px-2.5 py-1 text-[11px] font-semibold focus:outline-none focus:ring-2 focus:ring-indigo-400"
            >
              {formatLocaleMessage(language, toast.action.labelKey)}
            </button>
          </div>
        )}
      </div>

      <button
        type="button"
        aria-label={t['toast.dismiss']}
        data-toast-dismiss="true"
        onClick={() => onDismiss(toast.id)}
        className="shrink-0 p-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-black/5 focus:outline-none focus:ring-2 focus:ring-slate-400"
      >
        <X className="w-3.5 h-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

export function useToast() {
  return {
    notify,
    dismiss: dismissToast,
    dismissNewest: dismissNewestToast,
    clearAll: clearAllToasts
  };
}

export interface ToastHostProps {
  language?: Language;
}

export function ToastHost({ language = 'en' }: ToastHostProps) {
  const snapshot = useSyncExternalStore(
    subscribeToasts,
    getToastSnapshot,
    getToastSnapshot
  );

  useEffect(() => {
    if (snapshot.visible.length === 0) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        dismissNewestToast();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [snapshot.visible.length]);

  if (snapshot.visible.length === 0) return null;

  return (
    <div
      data-no-print
      data-toast-host="true"
      className="fixed z-[80] left-4 right-4 sm:left-auto sm:right-4 sm:w-full sm:max-w-md bottom-[calc(5rem+env(safe-area-inset-bottom))] sm:bottom-[calc(1rem+env(safe-area-inset-bottom))] flex flex-col gap-2.5 pointer-events-none"
    >
      {snapshot.visible.map(toast => (
        <ToastCard
          key={toast.id}
          toast={toast}
          language={language}
          onDismiss={dismissToast}
          onPause={pauseToastTimer}
          onResume={resumeToastTimer}
        />
      ))}
    </div>
  );
}
