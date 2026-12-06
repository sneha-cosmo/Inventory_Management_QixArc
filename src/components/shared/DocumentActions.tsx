import React, { useEffect, useId, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  ExternalLink,
  FileDown,
  MoreHorizontal,
  Printer,
  X
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { LOCALES, Language } from '../../locales';
import {
  hasBlockedPrintToastBeenShown,
  isEmbeddedPreview,
  isPrintBlockedInSession,
  markBlockedPrintToastShown,
  markPrintBlockedInSession,
  PrintResult
} from '../../utils/printElement';

export interface DocumentActionMenuItem {
  id: string;
  label: string;
  onSelect: () => void;
  icon?: 'print' | 'external' | 'download';
  tooltip?: string;
}

export interface DocumentActionsModel {
  isPrintRestricted: boolean;
  visibleControls: Array<'downloadPdf' | 'print' | 'more'>;
  primaryAction: 'downloadPdf' | 'print';
  moreMenuItems: DocumentActionMenuItem[];
}

/**
 * Pure helper computing roving keyboard focus index inside a WAI-ARIA menu.
 */
export function getNextMenuIndex(
  currentIndex: number,
  key: string,
  itemCount: number
): number {
  if (itemCount <= 0) return -1;
  if (key === 'ArrowDown') {
    return (currentIndex + 1) % itemCount;
  }
  if (key === 'ArrowUp') {
    return (currentIndex - 1 + itemCount) % itemCount;
  }
  if (key === 'Home') {
    return 0;
  }
  if (key === 'End') {
    return itemCount - 1;
  }
  return currentIndex;
}

/**
 * Pure view-model builder for DocumentActions so tests can verify the exact
 * visible footer controls, primary/secondary swap when embedded or blocked,
 * and exact More menu items across English & Tamil locales.
 */
export function buildDocumentActionsModel(params: {
  isEmbedded: boolean;
  isPrintBlocked: boolean;
  language?: Language;
  onPrint: () => void;
  onOpenPrintablePage: () => void;
  extraMoreItems?: DocumentActionMenuItem[];
}): DocumentActionsModel {
  const t = LOCALES[params.language ?? 'en'];
  const isPrintRestricted = params.isEmbedded || params.isPrintBlocked;

  const moreMenuItems: DocumentActionMenuItem[] = [];
  if (isPrintRestricted) {
    moreMenuItems.push({
      id: 'print',
      label: t.printDocument,
      onSelect: params.onPrint,
      icon: 'print',
      tooltip: t.printUnavailableInPreview
    });
  }
  moreMenuItems.push({
    id: 'open-printable-page',
    label: t.openPrintablePage,
    onSelect: params.onOpenPrintablePage,
    icon: 'external'
  });
  if (params.extraMoreItems && params.extraMoreItems.length > 0) {
    moreMenuItems.push(...params.extraMoreItems);
  }

  return {
    isPrintRestricted,
    visibleControls: isPrintRestricted
      ? ['downloadPdf', 'more']
      : ['downloadPdf', 'print', 'more'],
    primaryAction: isPrintRestricted ? 'downloadPdf' : 'print',
    moreMenuItems
  };
}

/* -------------------------------------------------------------------------- */
/* ACCESSIBLE KEYBOARD MENU (Enter, Space, Escape, ArrowUp, ArrowDown)        */
/* -------------------------------------------------------------------------- */

interface AccessibleMenuProps {
  trigger: (props: {
    ref: React.RefObject<HTMLButtonElement | null>;
    onClick: () => void;
    onKeyDown: (e: React.KeyboardEvent<HTMLButtonElement>) => void;
    'aria-haspopup': 'menu';
    'aria-expanded': boolean;
    'aria-controls': string;
  }) => React.ReactNode;
  menuLabel: string;
  items: DocumentActionMenuItem[];
  placement?: 'top' | 'bottom';
  align?: 'right' | 'left';
  initialOpen?: boolean;
}

function MenuItemIcon({ icon }: { icon?: DocumentActionMenuItem['icon'] }) {
  if (icon === 'print') return <Printer className="w-4 h-4 text-slate-500 shrink-0" />;
  if (icon === 'external') return <ExternalLink className="w-4 h-4 text-slate-500 shrink-0" />;
  if (icon === 'download') return <Download className="w-4 h-4 text-slate-500 shrink-0" />;
  return null;
}

function AccessibleMenu({
  trigger,
  menuLabel,
  items,
  placement = 'top',
  align = 'right',
  initialOpen = false
}: AccessibleMenuProps) {
  const [open, setOpen] = useState(initialOpen);
  const [activeIndex, setActiveIndex] = useState(0);
  const menuId = useId();
  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [open]);

  useEffect(() => {
    if (open && itemRefs.current[activeIndex]) {
      itemRefs.current[activeIndex]?.focus();
    }
  }, [open, activeIndex]);

  const openMenuAt = (index: number) => {
    setActiveIndex(index);
    setOpen(true);
  };

  const closeAndFocusTrigger = () => {
    setOpen(false);
    triggerRef.current?.focus();
  };

  const handleTriggerKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (open && (e.key === 'Enter' || e.key === ' ')) {
        setOpen(false);
      } else {
        openMenuAt(0);
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      openMenuAt(Math.max(0, items.length - 1));
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      closeAndFocusTrigger();
    }
  };

  const handleMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeAndFocusTrigger();
      return;
    }
    if (e.key === 'Tab') {
      setOpen(false);
      return;
    }
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault();
      const next = getNextMenuIndex(activeIndex, e.key, items.length);
      setActiveIndex(next);
    }
  };

  const handleItemKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, item: DocumentActionMenuItem) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setOpen(false);
      item.onSelect();
      triggerRef.current?.focus();
    }
  };

  const positionClasses =
    placement === 'top'
      ? `bottom-full mb-2 ${align === 'right' ? 'right-0' : 'left-0'}`
      : `top-full mt-2 ${align === 'right' ? 'right-0' : 'left-0'}`;

  return (
    <div ref={containerRef} className="relative inline-flex shrink-0">
      {trigger({
        ref: triggerRef,
        onClick: () => {
          if (open) {
            setOpen(false);
          } else {
            openMenuAt(0);
          }
        },
        onKeyDown: handleTriggerKeyDown,
        'aria-haspopup': 'menu',
        'aria-expanded': open,
        'aria-controls': menuId
      })}

      {open && (
        <div
          id={menuId}
          role="menu"
          aria-label={menuLabel}
          onKeyDown={handleMenuKeyDown}
          className={`absolute ${positionClasses} z-50 min-w-[210px] max-w-[260px] rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl`}
        >
          {items.map((item, idx) => (
            <button
              key={item.id}
              ref={el => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              role="menuitem"
              tabIndex={idx === activeIndex ? 0 : -1}
              title={item.tooltip}
              data-menu-item-id={item.id}
              onClick={() => {
                setOpen(false);
                item.onSelect();
              }}
              onKeyDown={e => handleItemKeyDown(e, item)}
              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-100 focus:bg-indigo-50 focus:text-indigo-700 focus:outline-none"
            >
              <MenuItemIcon icon={item.icon} />
              <span className="truncate">{item.label}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* COMPACT BLOCKED-PRINT TOAST (one line, Download PDF, dismiss, 6s auto-hide)*/
/* -------------------------------------------------------------------------- */

export interface PrintBlockedToastProps {
  visible: boolean;
  language?: Language;
  downloadingPdf?: boolean;
  onDownloadPdf: () => void;
  onDismiss: () => void;
  autoHideMs?: number;
}

export function PrintBlockedToast({
  visible,
  language = 'en',
  downloadingPdf = false,
  onDownloadPdf,
  onDismiss,
  autoHideMs = 6000
}: PrintBlockedToastProps) {
  const t = LOCALES[language];

  useEffect(() => {
    if (!visible) return;
    const timer = setTimeout(() => {
      onDismiss();
    }, autoHideMs);
    return () => clearTimeout(timer);
  }, [visible, autoHideMs, onDismiss]);

  if (!visible) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-no-print
      data-print-blocked-toast="true"
      className="fixed bottom-4 right-4 left-4 sm:left-auto z-[70] mx-auto sm:mx-0 max-w-md flex items-center justify-between gap-2 rounded-xl bg-slate-900 text-white px-3.5 py-2.5 text-xs shadow-2xl border border-slate-700"
    >
      <span className="truncate font-medium">{t.printBlockedToast}</span>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          disabled={downloadingPdf}
          onClick={() => {
            onDismiss();
            onDownloadPdf();
          }}
          className="h-7 px-2.5 rounded-lg bg-indigo-500 hover:bg-indigo-400 text-white font-semibold text-xs whitespace-nowrap focus:outline-none focus:ring-2 focus:ring-indigo-300"
        >
          {downloadingPdf ? t.generatingPdf : t.downloadPdf}
        </button>
        <button
          type="button"
          aria-label={t.dismiss}
          onClick={onDismiss}
          className="p-1 text-slate-300 hover:text-white rounded-md focus:outline-none focus:ring-2 focus:ring-slate-400"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* EXPORT DRAFT DROPDOWN (for E-Invoice IRN panel only)                       */
/* -------------------------------------------------------------------------- */

export interface ExportDraftMenuProps {
  visible: boolean;
  language?: Language;
  onDownloadNicJson: () => void;
  onDownloadSimulationSidecar: () => void;
  initialOpen?: boolean;
}

export function ExportDraftMenu({
  visible,
  language = 'en',
  onDownloadNicJson,
  onDownloadSimulationSidecar,
  initialOpen = false
}: ExportDraftMenuProps) {
  if (!visible) return null;
  const t = LOCALES[language];

  const items: DocumentActionMenuItem[] = [
    {
      id: 'nic-json',
      label: t.downloadNicJsonDraft,
      onSelect: onDownloadNicJson,
      icon: 'download'
    },
    {
      id: 'simulation-sidecar',
      label: t.simulationSidecar,
      onSelect: onDownloadSimulationSidecar,
      icon: 'download'
    }
  ];

  return (
    <div data-no-print data-export-draft-menu="true" className="inline-flex">
      <AccessibleMenu
        placement="bottom"
        align="right"
        menuLabel={t.exportDraft}
        items={items}
        initialOpen={initialOpen}
        trigger={triggerProps => (
          <Button
            type="button"
            variant="outline"
            {...triggerProps}
            className="h-10 px-3 rounded-xl border-indigo-200 bg-white text-indigo-700 hover:bg-indigo-50 text-xs font-semibold gap-1.5"
          >
            <Download className="w-4 h-4 shrink-0" />
            <span>{t.exportDraft}</span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-70" />
          </Button>
        )}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* SHARED DOCUMENT ACTIONS STICKY FOOTER                                      */
/* -------------------------------------------------------------------------- */

export interface DocumentActionsProps {
  disclaimer: string;
  language?: Language;
  onDownloadPdf: () => void | Promise<void>;
  onPrint: () => Promise<PrintResult> | PrintResult;
  onOpenPrintablePage: () => void;
  extraMoreItems?: DocumentActionMenuItem[];
  /** Optional overrides for deterministic testing */
  embeddedOverride?: boolean;
  printBlockedOverride?: boolean;
  initialMenuOpen?: boolean;
  initialToastVisible?: boolean;
}

export function DocumentActions({
  disclaimer,
  language = 'en',
  onDownloadPdf,
  onPrint,
  onOpenPrintablePage,
  extraMoreItems,
  embeddedOverride,
  printBlockedOverride,
  initialMenuOpen = false,
  initialToastVisible = false
}: DocumentActionsProps) {
  const t = LOCALES[language];
  const [downloadingPdf, setDownloadingPdf] = useState(false);
  const [blockedInSession, setBlockedInSession] = useState<boolean>(
    () => printBlockedOverride ?? isPrintBlockedInSession()
  );
  const [toastVisible, setToastVisible] = useState(initialToastVisible);

  const isEmbedded = embeddedOverride ?? isEmbeddedPreview();
  const isBlocked = printBlockedOverride ?? blockedInSession;

  const handleDownloadPdf = async () => {
    setDownloadingPdf(true);
    try {
      await onDownloadPdf();
    } finally {
      setDownloadingPdf(false);
    }
  };

  const handlePrint = async () => {
    const result = await onPrint();
    if (result.blocked || !result.ok) {
      markPrintBlockedInSession();
      setBlockedInSession(true);
      if (!hasBlockedPrintToastBeenShown()) {
        markBlockedPrintToastShown();
        setToastVisible(true);
      }
    }
  };

  const model = buildDocumentActionsModel({
    isEmbedded,
    isPrintBlocked: isBlocked,
    language,
    onPrint: () => void handlePrint(),
    onOpenPrintablePage,
    extraMoreItems
  });

  return (
    <>
      <footer
        data-no-print
        data-document-actions="true"
        data-print-restricted={model.isPrintRestricted ? 'true' : 'false'}
        className="sticky bottom-0 z-20 shrink-0 border-t border-slate-200 bg-white/95 backdrop-blur-xs px-4 sm:px-6 py-3"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 min-w-0">
          <p
            data-document-disclaimer="true"
            className="text-[11px] text-slate-500 truncate min-w-0"
            title={disclaimer}
          >
            {disclaimer}
          </p>

          <div
            data-document-actions-controls="true"
            className="flex items-center gap-2 w-full sm:w-auto shrink-0"
          >
            {model.primaryAction === 'downloadPdf' ? (
              <Button
                type="button"
                data-action-control="download-pdf"
                data-button-role="primary"
                disabled={downloadingPdf}
                onClick={() => void handleDownloadPdf()}
                className="h-10 flex-1 sm:flex-none px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm whitespace-nowrap"
              >
                <FileDown className="w-4 h-4 mr-1.5 shrink-0" />
                {downloadingPdf ? t.generatingPdf : t.downloadPdf}
              </Button>
            ) : (
              <>
                <Button
                  type="button"
                  variant="outline"
                  data-action-control="download-pdf"
                  data-button-role="secondary"
                  disabled={downloadingPdf}
                  onClick={() => void handleDownloadPdf()}
                  className="h-10 flex-1 sm:flex-none px-3.5 rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50 text-xs font-semibold whitespace-nowrap"
                >
                  <FileDown className="w-4 h-4 mr-1.5 shrink-0" />
                  {downloadingPdf ? t.generatingPdf : t.downloadPdf}
                </Button>
                <Button
                  type="button"
                  data-action-control="print"
                  data-button-role="primary"
                  onClick={() => void handlePrint()}
                  className="h-10 flex-1 sm:flex-none px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold shadow-sm whitespace-nowrap"
                >
                  <Printer className="w-4 h-4 mr-1.5 shrink-0" />
                  {t.printDocument}
                </Button>
              </>
            )}

            <AccessibleMenu
              placement="top"
              align="right"
              menuLabel={t.moreActions}
              items={model.moreMenuItems}
              initialOpen={initialMenuOpen}
              trigger={triggerProps => (
                <Button
                  type="button"
                  variant="outline"
                  data-action-control="more"
                  aria-label={t.moreActions}
                  {...triggerProps}
                  className="h-10 w-10 p-0 rounded-xl border-slate-200 bg-white text-slate-700 hover:bg-slate-50 shrink-0"
                >
                  <MoreHorizontal className="w-4 h-4" />
                </Button>
              )}
            />
          </div>
        </div>
      </footer>

      <PrintBlockedToast
        visible={toastVisible}
        language={language}
        downloadingPdf={downloadingPdf}
        onDownloadPdf={() => void handleDownloadPdf()}
        onDismiss={() => setToastVisible(false)}
      />
    </>
  );
}
