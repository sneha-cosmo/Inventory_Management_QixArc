import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  buildPrintableDocumentHtml,
  hasBlockedPrintToastBeenShown,
  isEmbeddedPreview,
  isPrintBlockedInSession,
  markBlockedPrintToastShown,
  markPrintBlockedInSession,
  openPrintablePage,
  printElement,
  PRINT_STYLESHEET_CSS,
  PrintableNode,
  resetPrintSessionState
} from '../src/utils/printElement';
import {
  buildCustomerStatementPdfData,
  buildDeliveryChallanPdfData,
  buildEwayBillPdfData,
  buildInvoicePdfData,
  formatPdfRs,
  PDF_COMPLIANCE_FOOTER
} from '../src/utils/documentPdf';
import {
  buildDocumentActionsModel,
  DocumentActions,
  ExportDraftMenu,
  getNextMenuIndex,
  PrintBlockedToast
} from '../src/components/shared/DocumentActions';
import { LOCALES } from '../src/locales';
import { Customer, DeliveryChallan, EwayBill, InventoryItem, Invoice, Payment, SalesOrder, Warehouse } from '../src/types';

/**
 * Minimal DOM tree stub so we can test real DOM cloning, [data-no-print]
 * removal, iframe lifecycle (load/stylesheets/images, beforeprint/afterprint),
 * blocked-print detection, and Blob anchor fallback in Node Vitest.
 */
class FakeNode implements PrintableNode {
  tag: string;
  attrs: Record<string, string>;
  children: Array<FakeNode | string>;
  parentNode: FakeNode | null = null;
  style: Record<string, string> = {};
  href = '';
  target = '';
  rel = '';
  clicked = false;
  complete?: boolean;
  sheet?: unknown;
  private eventListeners: Record<string, Array<() => void>> = {};
  contentDocument?: {
    readyState: string;
    writtenHtml: string;
    open: () => void;
    write: (html: string) => void;
    close: () => void;
    querySelectorAll: (selector: string) => FakeNode[];
  };
  contentWindow?: {
    document?: FakeNode['contentDocument'];
    focus: () => void;
    print: () => void;
    addEventListener: (event: string, cb: () => void) => void;
    dispatchEvent: (event: string) => void;
  };

  constructor(tag: string, attrs: Record<string, string> = {}, children: Array<FakeNode | string> = []) {
    this.tag = tag;
    this.attrs = { ...attrs };
    this.children = [];
    for (const c of children) {
      this.appendChild(c);
    }
  }

  addEventListener(event: string, cb: () => void) {
    this.eventListeners[event] = this.eventListeners[event] || [];
    this.eventListeners[event].push(cb);
  }

  dispatchEvent(event: string) {
    const handlers = [...(this.eventListeners[event] || [])];
    this.eventListeners[event] = [];
    handlers.forEach(fn => fn());
  }

  setAttribute(k: string, v: string) {
    this.attrs[k] = v;
  }

  appendChild(child: FakeNode | string) {
    if (child instanceof FakeNode) {
      child.parentNode = this;
    }
    this.children.push(child);
    return child;
  }

  removeChild(child: FakeNode) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentNode = null;
    }
  }

  remove() {
    this.parentNode?.removeChild(this);
  }

  click() {
    this.clicked = true;
  }

  cloneNode(deep = false): FakeNode {
    const clonedChildren = deep
      ? this.children.map(c => (c instanceof FakeNode ? c.cloneNode(true) : c))
      : [];
    return new FakeNode(this.tag, { ...this.attrs }, clonedChildren);
  }

  querySelectorAll(selector: string): FakeNode[] {
    const matches: FakeNode[] = [];
    const visit = (node: FakeNode) => {
      for (const child of node.children) {
        if (!(child instanceof FakeNode)) continue;
        if (selector === '[data-no-print]' && 'data-no-print' in child.attrs) {
          matches.push(child);
        } else if (
          selector === 'link[rel="stylesheet"], style' &&
          ((child.tag === 'link' && child.attrs.rel === 'stylesheet') || child.tag === 'style')
        ) {
          matches.push(child);
        }
        visit(child);
      }
    };
    visit(this);
    return matches;
  }

  get outerHTML(): string {
    const attrStr = Object.entries(this.attrs)
      .map(([k, v]) => (v === '' ? k : `${k}="${v}"`))
      .join(' ');
    const open = attrStr ? `<${this.tag} ${attrStr}>` : `<${this.tag}>`;
    if (this.tag === 'link') return open;
    const inner = this.children
      .map(c => (c instanceof FakeNode ? c.outerHTML : c))
      .join('');
    return `${open}${inner}</${this.tag}>`;
  }
}

interface FakeDocumentOptions {
  emitBeforePrintOnPrint?: boolean;
  emitAfterPrintOnPrint?: boolean;
  iframeReadyState?: string;
  pendingStylesheet?: FakeNode;
  pendingImage?: FakeNode;
}

function createFakeDocument(opts: FakeDocumentOptions = {}) {
  const head = new FakeNode('head', {}, [
    new FakeNode('link', { rel: 'stylesheet', href: '/assets/index.css' }),
    new FakeNode('style', {}, ['.invoice-title { font-weight: 900; }'])
  ]);
  const body = new FakeNode('body', {}, [
    new FakeNode('aside', { id: 'app-sidebar' }, ['InvPredict Sidebar Navigation']),
    new FakeNode('header', { id: 'app-header' }, ['Role Switcher & Top Bar'])
  ]);

  let lastIframe: FakeNode | null = null;
  let lastAnchor: FakeNode | null = null;
  const callOrder: string[] = [];
  const focusSpy = vi.fn(() => {
    callOrder.push('focus');
  });
  const printSpy = vi.fn(() => {
    callOrder.push('print');
  });

  const doc = {
    head,
    body,
    defaultView: {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn()
    },
    createElement: (tag: string) => {
      const el = new FakeNode(tag);
      if (tag === 'iframe') {
        const listeners: Record<string, Array<() => void>> = {};
        const dispatch = (event: string) => {
          const list = [...(listeners[event] || [])];
          listeners[event] = [];
          list.forEach(fn => fn());
        };
        const contentDocument = {
          readyState: opts.iframeReadyState ?? 'complete',
          writtenHtml: '',
          open: () => {
            contentDocument.writtenHtml = '';
          },
          write: (html: string) => {
            contentDocument.writtenHtml += html;
          },
          close: () => {},
          querySelectorAll: (selector: string) => {
            if (selector === 'link[rel="stylesheet"]' && opts.pendingStylesheet) {
              return [opts.pendingStylesheet];
            }
            if (selector === 'img' && opts.pendingImage) {
              return [opts.pendingImage];
            }
            return [];
          }
        };
        el.contentDocument = contentDocument;
        el.contentWindow = {
          document: contentDocument,
          focus: focusSpy,
          print: () => {
            printSpy();
            if (opts.emitBeforePrintOnPrint) {
              dispatch('beforeprint');
            }
            if (opts.emitAfterPrintOnPrint) {
              dispatch('afterprint');
            }
          },
          addEventListener: (event: string, cb: () => void) => {
            listeners[event] = listeners[event] || [];
            listeners[event].push(cb);
          },
          dispatchEvent: dispatch
        };
        lastIframe = el;
      }
      if (tag === 'a') {
        lastAnchor = el;
      }
      return el;
    }
  };

  return {
    doc: doc as unknown as Document,
    body,
    getLastIframe: () => lastIframe,
    getLastAnchor: () => lastAnchor,
    focusSpy,
    printSpy,
    callOrder
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('printElement & blocked-print detection', () => {
  it('keeps invoice number, totals, SIMULATED & not-certified notices while excluding sidebar/header and [data-no-print] buttons', () => {
    const { doc } = createFakeDocument();

    const invoiceElement = new FakeNode('div', { class: 'invoice-doc' }, [
      new FakeNode('h1', {}, ['Invoice # INV-002']),
      new FakeNode('div', { class: 'irn-banner' }, [
        new FakeNode('span', {}, ['SIMULATED — NOT SIGNED BY NIC']),
        new FakeNode('button', { 'data-no-print': '' }, ['Download NIC JSON'])
      ]),
      new FakeNode('table', {}, [
        new FakeNode('thead', {}, [new FakeNode('tr', {}, [new FakeNode('th', {}, ['Item'])])]),
        new FakeNode('tbody', {}, [new FakeNode('tr', {}, [new FakeNode('td', {}, ['Grand Total: ₹19,425'])])])
      ]),
      new FakeNode('footer', {}, [
        new FakeNode('p', {}, ['Computer-generated draft invoice (not certified for tax filing).']),
        new FakeNode('div', { 'data-no-print': '' }, [
          new FakeNode('button', {}, ['Print']),
          new FakeNode('button', {}, ['Open printable page'])
        ])
      ])
    ]);

    const html = buildPrintableDocumentHtml(invoiceElement, {
      title: 'Invoice INV-002',
      doc
    });

    expect(html).toContain('Invoice # INV-002');
    expect(html).toContain('Grand Total: ₹19,425');
    expect(html).toContain('SIMULATED — NOT SIGNED BY NIC');
    expect(html).toContain('not certified for tax filing');

    expect(html).toContain('/assets/index.css');
    expect(html).toContain('@page');
    expect(html).toContain('size: A4');
    expect(html).toContain('thead');
    expect(html).toContain('table-header-group');
    expect(html).toContain('print-color-adjust: exact');
    expect(PRINT_STYLESHEET_CSS).toContain('[data-no-print]');

    expect(html).not.toContain('InvPredict Sidebar Navigation');
    expect(html).not.toContain('Role Switcher & Top Bar');
    expect(html).not.toContain('Download NIC JSON');
    expect(html).not.toContain('>Print<');
    expect(html).not.toContain('Open printable page');
  });

  it('uses a zero-sized fixed iframe (never display:none), waits for load/stylesheets/images, calls focus() before print(), and cleans up on afterprint', async () => {
    const pendingSheet = new FakeNode('link', { rel: 'stylesheet', href: '/assets/index.css' });
    const pendingImg = new FakeNode('img', { src: '/logo.png' });
    pendingImg.complete = false;

    const { doc, body, getLastIframe, focusSpy, printSpy, callOrder } = createFakeDocument({
      emitBeforePrintOnPrint: true,
      emitAfterPrintOnPrint: false,
      iframeReadyState: 'loading',
      pendingStylesheet: pendingSheet,
      pendingImage: pendingImg
    });

    const printableDoc = new FakeNode('div', {}, [
      new FakeNode('h2', {}, ['SANDBOX - NOT A REAL E-WAY BILL']),
      new FakeNode('p', {}, ['E-Way Bill No: 121000849302']),
      new FakeNode('button', { 'data-no-print': '' }, ['Close'])
    ]);

    const printPromise = printElement(printableDoc, {
      title: 'E-Way Bill 121000849302',
      doc,
      blockedDetectMs: 800,
      assetWaitTimeoutMs: 500,
      cleanupTimeoutMs: 500
    });

    const iframe = getLastIframe();
    expect(iframe).not.toBeNull();
    expect(iframe?.attrs['data-invpredict-print-frame']).toBe('true');
    // Must never use display:none; uses position:fixed with 0x0 dimensions and border:0
    expect(iframe?.style.display).not.toBe('none');
    expect(iframe?.style.position).toBe('fixed');
    expect(iframe?.style.width).toBe('0');
    expect(iframe?.style.height).toBe('0');
    expect(iframe?.style.border).toBe('0');
    expect(iframe?.contentDocument?.writtenHtml).toContain('SANDBOX - NOT A REAL E-WAY BILL');
    expect(iframe?.contentDocument?.writtenHtml).not.toContain('>Close<');

    // Print must NOT fire yet while iframe load, stylesheet, and image are pending
    expect(printSpy).not.toHaveBeenCalled();

    // Complete iframe load, stylesheet load, and image load
    iframe?.dispatchEvent('load');
    pendingSheet.dispatchEvent('load');
    pendingImg.dispatchEvent('load');

    // Flush microtask chain after all asset load events complete
    await new Promise(resolve => setTimeout(resolve, 0));

    expect(focusSpy).toHaveBeenCalledTimes(1);
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(callOrder).toEqual(['focus', 'print']);

    // Iframe stays mounted until afterprint fires
    expect(body.children.filter(c => c instanceof FakeNode && c.tag === 'iframe')).toHaveLength(1);

    // Trigger afterprint -> cleans up immediately
    iframe?.contentWindow?.dispatchEvent('afterprint');
    const result = await printPromise;
    expect(result).toEqual({ ok: true, blocked: false });
    expect(body.children.filter(c => c instanceof FakeNode && c.tag === 'iframe')).toHaveLength(0);
  });

  it('cleans up the iframe via timeout fallback if beforeprint fires but afterprint never arrives', async () => {
    vi.useFakeTimers();
    const { doc, body, printSpy } = createFakeDocument({
      emitBeforePrintOnPrint: true,
      emitAfterPrintOnPrint: false
    });

    const printableDoc = new FakeNode('div', {}, [new FakeNode('p', {}, ['Invoice # INV-010'])]);
    const printPromise = printElement(printableDoc, {
      title: 'Invoice INV-010',
      doc,
      cleanupTimeoutMs: 250
    });

    await Promise.resolve();
    await Promise.resolve();
    expect(printSpy).toHaveBeenCalledTimes(1);
    expect(body.children.filter(c => c instanceof FakeNode && c.tag === 'iframe')).toHaveLength(1);

    vi.advanceTimersByTime(300);
    const result = await printPromise;
    expect(result).toEqual({ ok: true, blocked: false });
    expect(body.children.filter(c => c instanceof FakeNode && c.tag === 'iframe')).toHaveLength(0);
  });

  it('detects a blocked print when no beforeprint event arrives within 800 ms, logs console.info, and removes the iframe', async () => {
    vi.useFakeTimers();
    const infoSpy = vi.spyOn(console, 'info').mockImplementation(() => {});
    const { doc, body, printSpy } = createFakeDocument({
      emitBeforePrintOnPrint: false,
      emitAfterPrintOnPrint: false
    });

    const invoiceNode = new FakeNode('div', {}, [new FakeNode('h1', {}, ['Invoice # INV-009'])]);
    const printPromise = printElement(invoiceNode, {
      title: 'Invoice INV-009',
      doc
    });

    // Flush waitForIframeReady microtask
    await Promise.resolve();
    await Promise.resolve();
    expect(printSpy).toHaveBeenCalledTimes(1);

    // Just before 800 ms, still waiting for beforeprint
    vi.advanceTimersByTime(799);
    expect(infoSpy).not.toHaveBeenCalled();

    // At 800 ms with no beforeprint event, treated as blocked
    vi.advanceTimersByTime(2);
    const result = await printPromise;

    expect(result.ok).toBe(false);
    expect(result.blocked).toBe(true);
    expect(result.reason).toContain('800ms');
    expect(infoSpy).toHaveBeenCalledTimes(1);
    expect(infoSpy.mock.calls[0]?.join(' ')).toContain('beforeprint');

    // Iframe cleaned up cleanly
    expect(body.children.filter(c => c instanceof FakeNode && c.tag === 'iframe')).toHaveLength(0);
  });

  it('opens the exact same standalone HTML in a new tab via Blob anchor fallback', () => {
    const { doc, body, getLastAnchor } = createFakeDocument();
    const createUrlSpy = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:mock-print-page');
    const revokeSpy = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});

    const challanEl = new FakeNode('div', {}, [
      new FakeNode('h3', {}, ['DELIVERY CHALLAN CHL-1001']),
      new FakeNode('p', {}, ['Draft challan — not certified for statutory filing'])
    ]);

    const opened = openPrintablePage(challanEl, {
      title: 'Delivery Challan CHL-1001',
      doc
    });

    expect(opened).toBe(true);
    expect(createUrlSpy).toHaveBeenCalledTimes(1);
    const anchor = getLastAnchor();
    expect(anchor?.href).toBe('blob:mock-print-page');
    expect(anchor?.target).toBe('_blank');
    expect(anchor?.rel).toBe('noopener noreferrer');
    expect(anchor?.clicked).toBe(true);

    const remainingAnchors = body.children.filter(c => c instanceof FakeNode && c.tag === 'a');
    expect(remainingAnchors).toHaveLength(0);
    revokeSpy.mockRestore();
  });

  it('renders at most 3 visible controls in DocumentActions footer and swaps primary/secondary when embedded or blocked', () => {
    resetPrintSessionState();

    // Top-level (not embedded, not blocked): Download PDF (secondary), Print (primary), More (icon)
    const normalHtml = renderToStaticMarkup(
      React.createElement(DocumentActions, {
        disclaimer: LOCALES.en.draftInvoiceShortDisclaimer,
        language: 'en',
        embeddedOverride: false,
        printBlockedOverride: false,
        initialMenuOpen: true,
        onDownloadPdf: () => {},
        onPrint: () => ({ ok: true, blocked: false }),
        onOpenPrintablePage: () => {}
      })
    );

    const normalControls = normalHtml.match(/data-action-control="[^"]+"/g) || [];
    expect(normalControls).toHaveLength(3);
    expect(normalControls).toEqual([
      'data-action-control="download-pdf"',
      'data-action-control="print"',
      'data-action-control="more"'
    ]);
    expect(normalHtml).toContain('data-action-control="download-pdf" data-button-role="secondary"');
    expect(normalHtml).toContain('data-action-control="print" data-button-role="primary"');
    expect(normalHtml).toContain('role="menu"');
    expect(normalHtml).toContain('role="menuitem"');
    expect(normalHtml).toContain('aria-haspopup="menu"');
    expect(normalHtml).toContain('aria-label="More actions"');
    expect(normalHtml).toContain('Draft invoice. Self-calculation tool, not certified for filing.');

    const normalMenuItems = normalHtml.match(/data-menu-item-id="[^"]+"/g) || [];
    expect(normalMenuItems).toEqual(['data-menu-item-id="open-printable-page"']);

    // Embedded (window.self !== window.top): Download PDF becomes primary, Print moves to More menu with tooltip
    const embeddedHtml = renderToStaticMarkup(
      React.createElement(DocumentActions, {
        disclaimer: LOCALES.en.draftInvoiceShortDisclaimer,
        language: 'en',
        embeddedOverride: true,
        printBlockedOverride: false,
        initialMenuOpen: true,
        onDownloadPdf: () => {},
        onPrint: () => ({ ok: false, blocked: true }),
        onOpenPrintablePage: () => {}
      })
    );

    const embeddedControls = embeddedHtml.match(/data-action-control="[^"]+"/g) || [];
    expect(embeddedControls.length).toBeLessThanOrEqual(3);
    expect(embeddedControls).toEqual([
      'data-action-control="download-pdf"',
      'data-action-control="more"'
    ]);
    expect(embeddedHtml).toContain('data-action-control="download-pdf" data-button-role="primary"');
    const embeddedMenuItems = embeddedHtml.match(/data-menu-item-id="[^"]+"/g) || [];
    expect(embeddedMenuItems).toEqual([
      'data-menu-item-id="print"',
      'data-menu-item-id="open-printable-page"'
    ]);
    expect(embeddedHtml).toContain('title="Printing is unavailable in this embedded preview"');

    // Pure model & embedded detector check
    expect(isEmbeddedPreview({ self: {} as Window, top: {} as Window })).toBe(true);
    const sameWin = {} as Window;
    expect(isEmbeddedPreview({ self: sameWin, top: sameWin })).toBe(false);

    const restrictedModel = buildDocumentActionsModel({
      isEmbedded: false,
      isPrintBlocked: true,
      language: 'en',
      onPrint: () => {},
      onOpenPrintablePage: () => {}
    });
    expect(restrictedModel.primaryAction).toBe('downloadPdf');
    expect(restrictedModel.visibleControls).toEqual(['downloadPdf', 'more']);
    expect(restrictedModel.moreMenuItems.map(i => i.label)).toEqual(['Print', 'Open printable page']);
    expect(restrictedModel.moreMenuItems[0]?.tooltip).toBe('Printing is unavailable in this embedded preview');
  });

  it('shows Export draft dropdown only when an IRN exists and lists NIC JSON + Simulation Sidecar', () => {
    const withoutIrn = renderToStaticMarkup(
      React.createElement(ExportDraftMenu, {
        visible: false,
        language: 'en',
        initialOpen: true,
        onDownloadNicJson: () => {},
        onDownloadSimulationSidecar: () => {}
      })
    );
    expect(withoutIrn).toBe('');

    const withIrn = renderToStaticMarkup(
      React.createElement(ExportDraftMenu, {
        visible: true,
        language: 'en',
        initialOpen: true,
        onDownloadNicJson: () => {},
        onDownloadSimulationSidecar: () => {}
      })
    );
    expect(withIrn).toContain('Export draft');
    expect(withIrn).toContain('Download NIC v1.1 JSON (Draft)');
    expect(withIrn).toContain('Simulation Sidecar');
    expect(withIrn).toContain('role="menu"');
    expect(withIrn).toContain('role="menuitem"');
  });

  it('shows a compact one-line blocked-print toast (no yellow banner) with session-only persistence and keyboard navigation', () => {
    resetPrintSessionState();
    expect(isPrintBlockedInSession()).toBe(false);
    expect(hasBlockedPrintToastBeenShown()).toBe(false);

    markPrintBlockedInSession();
    markBlockedPrintToastShown();
    expect(isPrintBlockedInSession()).toBe(true);
    expect(hasBlockedPrintToastBeenShown()).toBe(true);

    const toastHtml = renderToStaticMarkup(
      React.createElement(PrintBlockedToast, {
        visible: true,
        language: 'en',
        onDownloadPdf: () => {},
        onDismiss: () => {}
      })
    );
    expect(toastHtml).toContain('data-print-blocked-toast="true"');
    expect(toastHtml).toContain('role="status"');
    expect(toastHtml).toContain(LOCALES.en.printBlockedToast);
    expect(toastHtml).toContain(LOCALES.en.downloadPdf);
    expect(toastHtml).not.toContain('bg-amber-50');
    expect(toastHtml).not.toContain('data-print-blocked-notice');

    // Keyboard roving focus navigation helper
    expect(getNextMenuIndex(0, 'ArrowDown', 2)).toBe(1);
    expect(getNextMenuIndex(1, 'ArrowDown', 2)).toBe(0);
    expect(getNextMenuIndex(0, 'ArrowUp', 2)).toBe(1);
    expect(getNextMenuIndex(1, 'Home', 2)).toBe(0);
    expect(getNextMenuIndex(0, 'End', 2)).toBe(1);

    resetPrintSessionState();
  });

  it('provides English and Tamil labels for every document action and renders Tamil labels in DocumentActions', () => {
    const keys: Array<keyof typeof LOCALES.en> = [
      'downloadPdf',
      'generatingPdf',
      'printDocument',
      'moreActions',
      'openPrintablePage',
      'exportDraft',
      'simulationSidecar',
      'printUnavailableInPreview',
      'printBlockedToast',
      'draftInvoiceShortDisclaimer',
      'draftChallanShortDisclaimer',
      'sandboxEwbShortDisclaimer',
      'customerStatementShortDisclaimer',
      'downloadStatementTxt',
      'closeDialog'
    ];

    for (const key of keys) {
      expect(LOCALES.en[key]).toBeTruthy();
      expect(LOCALES.ta[key]).toBeTruthy();
      expect(LOCALES.ta[key]).not.toBe(LOCALES.en[key]);
    }

    const tamilHtml = renderToStaticMarkup(
      React.createElement(DocumentActions, {
        disclaimer: LOCALES.ta.draftInvoiceShortDisclaimer,
        language: 'ta',
        embeddedOverride: true,
        initialMenuOpen: true,
        initialToastVisible: true,
        onDownloadPdf: () => {},
        onPrint: () => ({ ok: false, blocked: true }),
        onOpenPrintablePage: () => {}
      })
    );
    expect(tamilHtml).toContain(LOCALES.ta.draftInvoiceShortDisclaimer);
    expect(tamilHtml).toContain(LOCALES.ta.downloadPdf);
    expect(tamilHtml).toContain(LOCALES.ta.moreActions);
    expect(tamilHtml).toContain(LOCALES.ta.printDocument);
    expect(tamilHtml).toContain(LOCALES.ta.openPrintablePage);
    expect(tamilHtml).toContain(LOCALES.ta.printUnavailableInPreview);
    expect(tamilHtml).toContain(LOCALES.ta.printBlockedToast);
  });

  it('uses shared DocumentActions across all 4 dialogs with zero raw window.print(), no yellow banner, no localStorage print key, and lazy-loaded jsPDF', () => {
    const targets = [
      'src/components/shared/ViewInvoiceDialog.tsx',
      'src/components/DeliveryChallanModal.tsx',
      'src/components/EwayBillPanel.tsx',
      'src/components/CustomerHistoryDialog.tsx'
    ];

    for (const relPath of targets) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(content).not.toContain('window.print(');
      expect(content).not.toContain('PrintBlockedNotice');
      expect(content).toContain('DocumentActions');
      expect(content).toContain('printElement(');
      expect(content).toContain('openPrintablePage(');
      // Never statically import jspdf in UI components
      expect(content).not.toMatch(/from\s+['"]jspdf/);
    }

    const invoiceDialogSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/components/shared/ViewInvoiceDialog.tsx'),
      'utf8'
    );
    expect(invoiceDialogSource).toContain('ExportDraftMenu');
    expect(invoiceDialogSource).toContain('visible={Boolean(invoice.irnGenerated)}');

    const printUtilSource = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/printElement.ts'), 'utf8');
    expect(printUtilSource).not.toContain('localStorage');

    const pdfModuleSource = fs.readFileSync(path.resolve(process.cwd(), 'src/utils/documentPdf.ts'), 'utf8');
    expect(pdfModuleSource).not.toMatch(/^import\s+(?!type\b).*from\s+['"]jspdf/m);
    expect(pdfModuleSource).toContain("import('jspdf')");
    expect(pdfModuleSource).toContain("import('jspdf-autotable')");
  });
});

describe('documentPdf data builders (A4 text-and-table PDF models)', () => {
  const sampleWarehouse: Warehouse = {
    id: 'wh-1',
    name: 'Mumbai Central Hub',
    legalName: 'Apex Textile Mills Pvt Ltd',
    location: 'Lower Parel, Mumbai',
    city: 'Mumbai',
    state: 'Maharashtra',
    stateCode: '27',
    pin: '400013',
    gstin: '27AAAAA0000A1Z2',
    addressLines: ['Plot 14, Textile Industrial Estate', 'Lower Parel, Mumbai']
  };

  const sampleCustomer: Customer = {
    id: 'cust-1',
    name: 'Navkar Garments Pvt Ltd',
    contact: '+91 98201 11223',
    email: 'accounts@navkargarments.in',
    address: '210 Market Yard, Pune',
    city: 'Pune',
    state: 'Maharashtra',
    stateCode: '27',
    pin: '411037',
    gstin: '27AAAAA1111A1ZW'
  };

  const sampleInventory: InventoryItem[] = [
    {
      id: 'item-1',
      sku: 'CTN-5208',
      name: 'Combed Cotton Fabric 60s',
      categoryId: 'cat-fabrics',
      currentStock: 400,
      minStock: 100,
      dailyConsumption: 10,
      leadTime: 5,
      safetyStock: 50,
      unit: 'meters',
      uqc: 'MTR',
      hsnCode: '5208',
      gstRate: 5
    }
  ];

  const sampleOrder: SalesOrder = {
    id: 'SO-2026-101',
    customerId: 'cust-1',
    customerName: 'Navkar Garments Pvt Ltd',
    date: '2026-11-10',
    status: 'delivered',
    totalAmount: 19425,
    items: [{ itemId: 'item-1', quantity: 100, rate: 185 }]
  };

  const sampleInvoice: Invoice = {
    id: 'INV-002',
    orderId: 'SO-2026-101',
    orderType: 'sales',
    date: '2026-11-10',
    dueDate: '2026-11-27',
    totalAmount: 19425,
    paidAmount: 5000,
    status: 'partial',
    taxableAmount: 18500,
    cgst: 462.5,
    sgst: 462.5,
    igst: 0,
    lines: [
      {
        itemId: 'item-1',
        itemName: 'Combed Cotton Fabric 60s',
        hsnCode: '5208',
        uqc: 'MTR',
        quantity: 100,
        unitPrice: 185,
        taxableAmount: 18500,
        gstRate: 5,
        cgst: 462.5,
        sgst: 462.5,
        igst: 0,
        lineTotal: 19425
      }
    ],
    irnGenerated: true,
    irn: 'a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890a1b2c3d4e5f67890',
    ackNumber: 'SIM-ACK-991022',
    ackDate: '2026-11-10 14:30:00'
  };

  const samplePayments: Payment[] = [
    {
      id: 'PAY-01',
      invoiceId: 'INV-002',
      date: '2026-11-15',
      amount: 5000,
      method: 'bank_transfer',
      reference: 'UTR123456'
    }
  ];

  it('builds complete Invoice PDF data with invoice number, GSTIN, bill-to, items, tax breakup, totals, paid, balance, SIMULATED IRN, ASCII Rs currency, and compliance footer', () => {
    const data = buildInvoicePdfData({
      invoice: sampleInvoice,
      order: sampleOrder,
      customer: sampleCustomer,
      inventory: sampleInventory,
      payments: samplePayments,
      warehouses: [sampleWarehouse],
      now: new Date('2026-12-01T10:00:00Z')
    });

    expect(data.fileName).toBe('Invoice_INV-002.pdf');
    expect(data.invoiceNumber).toBe('INV-002');
    expect(data.company.legalName).toBe('Apex Textile Mills Pvt Ltd');
    expect(data.company.gstin).toBe('27AAAAA0000A1Z2');
    expect(data.billTo.name).toBe('Navkar Garments Pvt Ltd');
    expect(data.billTo.gstinLabel).toContain('27AAAAA1111A1ZW');

    expect(data.items).toHaveLength(1);
    expect(data.items[0]).toMatchObject({
      description: 'Combed Cotton Fabric 60s',
      hsnCode: '5208',
      gstRateText: '5%',
      quantityText: '100 MTR',
      taxableAmount: 18500,
      taxableAmountText: formatPdfRs(18500)
    });

    expect(data.taxBreakup.cgst).toBe(462.5);
    expect(data.taxBreakup.sgst).toBe(462.5);
    expect(data.taxBreakup.totalTax).toBe(925);
    expect(data.totals.grandTotal).toBe(19425);
    expect(data.totals.paidAmount).toBe(5000);
    expect(data.totals.balanceDue).toBe(14425);
    expect(data.statusLabel).toBe('OVERDUE (4d)');
    expect(data.partialPaidText).toContain('Rs 5,000.00');

    // SIMULATED IRN panel text
    expect(data.irnPanel.generated).toBe(true);
    expect(data.irnPanel.heading).toContain('SIMULATED');
    expect(data.irnPanel.heading).toContain('NOT NIC SIGNED');
    expect(data.irnPanel.irn).toBe(sampleInvoice.irn);
    expect(data.irnPanel.ackNumber).toBe('SIM-ACK-991022');

    // Every page footer wording & ASCII Rs guarantee (no rupee glyph anywhere)
    expect(data.footerText).toBe(PDF_COMPLIANCE_FOOTER);
    expect(data.footerText).toContain('SIMULATED');
    expect(data.footerText).toContain('not NIC signed');
    expect(data.footerText).toContain('SANDBOX');
    expect(data.footerText).toContain('not certified for filing');
    expect(JSON.stringify(data)).not.toContain('₹');
    expect(data.totals.grandTotalText).toMatch(/^Rs /);
  });

  it('builds Delivery Challan, Sandbox E-Way Bill, and Customer Statement PDF data with ASCII Rs and compliance footers', () => {
    const challan: DeliveryChallan = {
      id: 'dc-1',
      challanNumber: 'CHL-2026-01',
      transferId: 'tr-1',
      challanDate: '2026-11-28',
      sourceWarehouseId: 'wh-1',
      destWarehouseId: 'wh-2',
      fromLegalName: 'Apex Textile Mills Pvt Ltd',
      fromGstin: '27AAAAA0000A1Z2',
      fromAddress: 'Lower Parel, Mumbai',
      fromStateCode: '27',
      fromPin: '400013',
      toLegalName: 'Apex Textile Gujarat Depot',
      toGstin: '24BBBBB2222B2ZG',
      toAddress: 'Naroda, Ahmedabad',
      toStateCode: '24',
      toPin: '382330',
      itemId: 'item-1',
      itemName: 'Combed Cotton Fabric 60s',
      hsnCode: '5208',
      quantity: 200,
      unit: 'MTR',
      declaredValue: 37000,
      reasonForTransportation: 'For Own Use',
      isSameGstin: false
    };

    const ewb: EwayBill = {
      id: 'ewb-1',
      ewbNo: '121000849302',
      ewbDate: '2026-11-28T09:00:00Z',
      validUpto: '2026-12-01T18:29:59Z',
      status: 'ACT',
      genMode: 'sandbox',
      documentRefId: 'INV-002',
      documentRefType: 'invoice',
      docType: 'INV',
      docNo: 'INV-002',
      docDate: '2026-11-10',
      fromGstin: '27AAAAA0000A1Z2',
      fromTrdName: 'Apex Textile Mills Pvt Ltd',
      fromAddr1: 'Lower Parel, Mumbai',
      fromPlace: 'Mumbai',
      fromPincode: '400013',
      fromStateCode: '27',
      actFromStateCode: '27',
      toGstin: '27AAAAA1111A1ZW',
      toTrdName: 'Navkar Garments Pvt Ltd',
      toAddr1: '210 Market Yard, Pune',
      toPlace: 'Pune',
      toPincode: '411037',
      toStateCode: '27',
      actToStateCode: '27',
      totalValue: 19425,
      taxableAmount: 18500,
      cgstValue: 462.5,
      sgstValue: 462.5,
      igstValue: 0,
      cessValue: 0,
      transMode: 'Road',
      vehicleType: 'R',
      approxDistanceKm: 155,
      vehicleNumber: 'MH12AB1234',
      items: [
        {
          itemNo: 1,
          productName: 'Combed Cotton Fabric 60s',
          hsnCode: '5208',
          quantity: 100,
          qtyUnit: 'MTR',
          taxableAmount: 18500,
          cgstRate: 2.5,
          sgstRate: 2.5,
          igstRate: 0
        }
      ],
      vehicleUpdates: [],
      isSandbox: true
    };

    const challanData = buildDeliveryChallanPdfData(challan, ewb);
    expect(challanData.challanNumber).toBe('CHL-2026-01');
    expect(challanData.distinctPersonsWarning).toContain('Distinct Persons');
    expect(challanData.items[0].declaredValueText).toBe(formatPdfRs(37000));
    expect(challanData.ewayBillRef?.ewbNo).toBe('121000849302');
    expect(challanData.footerText).toBe(PDF_COMPLIANCE_FOOTER);
    expect(JSON.stringify(challanData)).not.toContain('₹');

    const ewbData = buildEwayBillPdfData(ewb);
    expect(ewbData.ewbNo).toBe('121000849302');
    expect(ewbData.bannerText).toContain('SANDBOX - NOT A REAL E-WAY BILL');
    expect(ewbData.consignmentValueText).toBe(formatPdfRs(19425));
    expect(ewbData.partB.vehicleNumber).toBe('MH12AB1234');
    expect(ewbData.footerText).toBe(PDF_COMPLIANCE_FOOTER);
    expect(JSON.stringify(ewbData)).not.toContain('₹');

    const stmtData = buildCustomerStatementPdfData({
      customer: sampleCustomer,
      invoices: [sampleInvoice],
      payments: samplePayments,
      salesOrders: [sampleOrder],
      now: new Date('2026-12-01T10:00:00Z')
    });
    expect(stmtData.customer.name).toBe('Navkar Garments Pvt Ltd');
    expect(stmtData.metrics.balanceDueText).toBe(formatPdfRs(14425));
    expect(stmtData.metrics.overdueCount).toBe(1);
    expect(stmtData.agingRows.find(r => r.bucketLabel === '1-30 days')?.amountText).toBe(formatPdfRs(14425));
    expect(stmtData.invoiceRows[0].invoiceId).toBe('INV-002');
    expect(stmtData.invoiceRows[0].statusText).toContain('OVERDUE (4d)');
    expect(stmtData.footerText).toBe(PDF_COMPLIANCE_FOOTER);
    expect(JSON.stringify(stmtData)).not.toContain('₹');
  });
});
