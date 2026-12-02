import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPrintableDocumentHtml,
  openPrintablePage,
  printElement,
  PRINT_STYLESHEET_CSS,
  PrintableNode
} from '../src/utils/printElement';

/**
 * Minimal DOM tree stub so we can test real DOM cloning, [data-no-print]
 * removal, hidden iframe lifecycle, and Blob anchor fallback in Node Vitest
 * without adding jsdom or any extra package.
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
  contentDocument?: {
    writtenHtml: string;
    open: () => void;
    write: (html: string) => void;
    close: () => void;
  };
  contentWindow?: {
    document?: FakeNode['contentDocument'];
    focus: () => void;
    print: () => void;
    addEventListener: (event: string, cb: () => void) => void;
    triggerAfterPrint: () => void;
  };

  constructor(tag: string, attrs: Record<string, string> = {}, children: Array<FakeNode | string> = []) {
    this.tag = tag;
    this.attrs = { ...attrs };
    this.children = [];
    for (const c of children) {
      this.appendChild(c);
    }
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

function createFakeDocument() {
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
  const printSpy = vi.fn();

  const doc = {
    head,
    body,
    createElement: (tag: string) => {
      const el = new FakeNode(tag);
      if (tag === 'iframe') {
        const listeners: Record<string, Array<() => void>> = {};
        const contentDocument = {
          writtenHtml: '',
          open: () => {
            contentDocument.writtenHtml = '';
          },
          write: (html: string) => {
            contentDocument.writtenHtml += html;
          },
          close: () => {}
        };
        el.contentDocument = contentDocument;
        el.contentWindow = {
          document: contentDocument,
          focus: vi.fn(),
          print: () => {
            printSpy();
          },
          addEventListener: (event: string, cb: () => void) => {
            listeners[event] = listeners[event] || [];
            listeners[event].push(cb);
          },
          triggerAfterPrint: () => {
            (listeners['afterprint'] || []).forEach(fn => fn());
          }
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
    printSpy
  };
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('printElement & buildPrintableDocumentHtml', () => {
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

    // Document content & compliance notices present
    expect(html).toContain('Invoice # INV-002');
    expect(html).toContain('Grand Total: ₹19,425');
    expect(html).toContain('SIMULATED — NOT SIGNED BY NIC');
    expect(html).toContain('not certified for tax filing');

    // Stylesheets and A4 print rules present
    expect(html).toContain('/assets/index.css');
    expect(html).toContain('@page');
    expect(html).toContain('size: A4');
    expect(html).toContain('thead');
    expect(html).toContain('table-header-group');
    expect(html).toContain('print-color-adjust: exact');
    expect(PRINT_STYLESHEET_CSS).toContain('[data-no-print]');

    // Sidebar, top header, and [data-no-print] buttons absent
    expect(html).not.toContain('InvPredict Sidebar Navigation');
    expect(html).not.toContain('Role Switcher & Top Bar');
    expect(html).not.toContain('Download NIC JSON');
    expect(html).not.toContain('>Print<');
    expect(html).not.toContain('Open printable page');
  });

  it('creates a hidden iframe, invokes print(), and removes the iframe cleanly afterwards', async () => {
    vi.useFakeTimers();
    const { doc, body, getLastIframe, printSpy } = createFakeDocument();

    const printableDoc = new FakeNode('div', {}, [
      new FakeNode('h2', {}, ['SANDBOX - NOT A REAL E-WAY BILL']),
      new FakeNode('p', {}, ['E-Way Bill No: 121000849302']),
      new FakeNode('button', { 'data-no-print': '' }, ['Close'])
    ]);

    const printPromise = printElement(printableDoc, {
      title: 'E-Way Bill 121000849302',
      doc,
      cleanupTimeoutMs: 50
    });

    const iframe = getLastIframe();
    expect(iframe).not.toBeNull();
    expect(iframe?.attrs['data-invpredict-print-frame']).toBe('true');
    expect(iframe?.style.width).toBe('0');
    expect(iframe?.style.height).toBe('0');
    expect(iframe?.contentDocument?.writtenHtml).toContain('SANDBOX - NOT A REAL E-WAY BILL');
    expect(iframe?.contentDocument?.writtenHtml).toContain('121000849302');
    expect(iframe?.contentDocument?.writtenHtml).not.toContain('>Close<');

    expect(printSpy).toHaveBeenCalledTimes(1);

    // Advance timers to complete cleanup
    vi.advanceTimersByTime(100);
    const ok = await printPromise;
    expect(ok).toBe(true);

    // Iframe must be removed from document.body after print
    const remainingIframes = body.children.filter(
      c => c instanceof FakeNode && c.tag === 'iframe'
    );
    expect(remainingIframes).toHaveLength(0);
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

    // Temporary anchor removed immediately after click
    const remainingAnchors = body.children.filter(c => c instanceof FakeNode && c.tag === 'a');
    expect(remainingAnchors).toHaveLength(0);
    revokeSpy.mockRestore();
  });

  it('replaces all raw window.print() calls across src/ and wires printElement in all 4 document dialogs', () => {
    const targets = [
      'src/components/shared/ViewInvoiceDialog.tsx',
      'src/components/DeliveryChallanModal.tsx',
      'src/components/EwayBillPanel.tsx',
      'src/components/CustomerHistoryDialog.tsx'
    ];

    for (const relPath of targets) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
      expect(content).not.toContain('window.print(');
      expect(content).toContain('printElement(');
      expect(content).toContain('openPrintablePage(');
    }
  });
});
