/**
 * Dedicated iframe-based printing utility for InvPredict documents
 * (Invoices, Delivery Challans, E-Way Bills, and Customer Statements).
 *
 * Isolates the target printable DOM node inside a zero-sized fixed <iframe>
 * (never display:none), waits for load, stylesheets, and images before calling
 * contentWindow.focus() + print(), detects sandbox-blocked printing when no
 * "beforeprint" event arrives within 800 ms, and cleans up on "afterprint"
 * with a timeout fallback.
 */

export const PRINT_BLOCKED_MESSAGE =
  'Printing is blocked in this embedded preview. Download the PDF, or open the app in its own browser tab.';

const SESSION_PRINT_BLOCKED_KEY = 'invpredict_print_blocked_session';
const SESSION_PRINT_TOAST_SHOWN_KEY = 'invpredict_print_toast_shown_session';

let memoryPrintBlocked = false;
let memoryToastShown = false;

function readSessionFlag(key: string): boolean {
  try {
    if (typeof sessionStorage !== 'undefined') {
      return sessionStorage.getItem(key) === '1';
    }
  } catch {
    // Ignore restricted sessionStorage in sandboxed iframes
  }
  return false;
}

function writeSessionFlag(key: string, value: boolean): void {
  try {
    if (typeof sessionStorage !== 'undefined') {
      if (value) {
        sessionStorage.setItem(key, '1');
      } else {
        sessionStorage.removeItem(key);
      }
    }
  } catch {
    // Ignore restricted sessionStorage in sandboxed iframes
  }
}

/**
 * Returns true when running inside an embedded iframe (window.self !== window.top).
 */
export function isEmbeddedPreview(win?: { self: unknown; top: unknown }): boolean {
  const target = win ?? (typeof window !== 'undefined' ? window : undefined);
  if (!target) return false;
  try {
    return target.self !== target.top;
  } catch {
    return true;
  }
}

export function isPrintBlockedInSession(): boolean {
  return memoryPrintBlocked || readSessionFlag(SESSION_PRINT_BLOCKED_KEY);
}

export function markPrintBlockedInSession(): void {
  memoryPrintBlocked = true;
  writeSessionFlag(SESSION_PRINT_BLOCKED_KEY, true);
}

export function hasBlockedPrintToastBeenShown(): boolean {
  return memoryToastShown || readSessionFlag(SESSION_PRINT_TOAST_SHOWN_KEY);
}

export function markBlockedPrintToastShown(): void {
  memoryToastShown = true;
  writeSessionFlag(SESSION_PRINT_TOAST_SHOWN_KEY, true);
}

/**
 * Resets in-memory and sessionStorage print-blocked state (intended for tests).
 */
export function resetPrintSessionState(): void {
  memoryPrintBlocked = false;
  memoryToastShown = false;
  writeSessionFlag(SESSION_PRINT_BLOCKED_KEY, false);
  writeSessionFlag(SESSION_PRINT_TOAST_SHOWN_KEY, false);
}

export interface PrintableNode {
  outerHTML: string;
  cloneNode: (deep?: boolean) => PrintableNode | Node;
  querySelectorAll?: (selector: string) => Iterable<RemovableNode> | ArrayLike<RemovableNode>;
}

export interface RemovableNode {
  remove?: () => void;
  parentNode?: { removeChild?: (child: RemovableNode) => void } | null;
}

export interface PrintElementOptions {
  title?: string;
  extraCss?: string;
  doc?: Document;
  /** Milliseconds to wait for a "beforeprint" event before treating print as blocked. Default: 800. */
  blockedDetectMs?: number;
  /** Maximum milliseconds to wait for iframe load, stylesheets, and images before printing. Default: 1500. */
  assetWaitTimeoutMs?: number;
  /** Fallback cleanup timeout after print starts if "afterprint" never fires. Default: 1500. */
  cleanupTimeoutMs?: number;
}

export interface PrintResult {
  ok: boolean;
  blocked: boolean;
  reason?: string;
}

export const PRINT_STYLESHEET_CSS = `
@page {
  size: A4;
  margin: 12mm;
}

html, body {
  background: #ffffff !important;
  color: #0f172a !important;
  margin: 0 !important;
  padding: 0 !important;
  -webkit-print-color-adjust: exact !important;
  print-color-adjust: exact !important;
  font-family: ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
}

.invpredict-print-root {
  width: 100%;
  max-width: 100%;
  margin: 0 auto;
  padding: 0;
  background: #ffffff;
}

[data-no-print] {
  display: none !important;
}

.overflow-y-auto,
.overflow-x-auto,
.overflow-hidden {
  overflow: visible !important;
  max-height: none !important;
}

table {
  border-collapse: collapse;
  width: 100%;
}

thead {
  display: table-header-group;
}

tfoot {
  display: table-footer-group;
}

tr,
.print-avoid-break {
  break-inside: avoid;
  page-break-inside: avoid;
}

@media print {
  html, body {
    width: 210mm;
  }
  .invpredict-print-root {
    font-size: 11px;
    line-height: 1.35;
  }
}
`.trim();

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Copies stylesheet <link> and <style> elements from the host document head
 * so Tailwind and component styles are preserved inside the print iframe.
 */
export function collectDocumentStyleMarkup(doc?: Document): string {
  const targetDoc = doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.head || typeof targetDoc.head.querySelectorAll !== 'function') {
    return '';
  }

  const nodes = Array.from(targetDoc.head.querySelectorAll('link[rel="stylesheet"], style'));
  return nodes
    .map(node => ('outerHTML' in node ? String((node as { outerHTML: string }).outerHTML) : ''))
    .filter(Boolean)
    .join('\n');
}

/**
 * Strips any [data-no-print] elements from a deep clone of `element` and returns
 * a complete standalone A4 HTML document ready for iframe printing or a new tab.
 */
export function buildPrintableDocumentHtml(
  element: PrintableNode,
  options: Omit<PrintElementOptions, 'cleanupTimeoutMs' | 'blockedDetectMs' | 'assetWaitTimeoutMs'> = {}
): string {
  const clone = element.cloneNode(true) as PrintableNode;
  if (typeof clone.querySelectorAll === 'function') {
    const excluded = Array.from(clone.querySelectorAll('[data-no-print]'));
    for (const node of excluded) {
      if (typeof node.remove === 'function') {
        node.remove();
      } else if (node.parentNode && typeof node.parentNode.removeChild === 'function') {
        node.parentNode.removeChild(node);
      }
    }
  }

  const title = escapeHtml(options.title || 'InvPredict Document');
  const hostStyles = collectDocumentStyleMarkup(options.doc);
  const extraCss = options.extraCss ? `\n${options.extraCss}` : '';

  return [
    '<!DOCTYPE html>',
    '<html lang="en">',
    '<head>',
    '  <meta charset="utf-8" />',
    `  <title>${title}</title>`,
    hostStyles,
    `  <style data-invpredict-print-css="true">\n${PRINT_STYLESHEET_CSS}${extraCss}\n  </style>`,
    '</head>',
    '<body>',
    `  <div class="invpredict-print-root">${clone.outerHTML}</div>`,
    '</body>',
    '</html>'
  ].join('\n');
}

interface PendingLoadElement {
  complete?: boolean;
  sheet?: unknown;
  addEventListener?: (event: string, listener: () => void, options?: { once?: boolean }) => void;
}

/**
 * Waits for the iframe window load event, stylesheets, and images to settle,
 * bounded by `timeoutMs` so broken assets or stubbed DOMs never hang.
 */
function waitForIframeReady(
  iframe: HTMLIFrameElement,
  contentDoc: Document,
  contentWin: Window,
  timeoutMs: number
): Promise<void> {
  const waiters: Array<Promise<void>> = [];

  if (contentDoc.readyState && contentDoc.readyState !== 'complete') {
    waiters.push(
      new Promise<void>(resolve => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        if (typeof iframe.addEventListener === 'function') {
          iframe.addEventListener('load', finish, { once: true });
        }
        if (typeof contentWin.addEventListener === 'function') {
          contentWin.addEventListener('load', finish, { once: true });
        }
        if (typeof iframe.addEventListener !== 'function' && typeof contentWin.addEventListener !== 'function') {
          finish();
        }
      })
    );
  }

  if (typeof contentDoc.querySelectorAll === 'function') {
    const styleLinks = Array.from(contentDoc.querySelectorAll('link[rel="stylesheet"]')) as unknown as PendingLoadElement[];
    for (const link of styleLinks) {
      if (!link.sheet && typeof link.addEventListener === 'function') {
        waiters.push(
          new Promise<void>(resolve => {
            link.addEventListener?.('load', () => resolve(), { once: true });
            link.addEventListener?.('error', () => resolve(), { once: true });
          })
        );
      }
    }

    const images = Array.from(contentDoc.querySelectorAll('img')) as unknown as PendingLoadElement[];
    for (const img of images) {
      if (img.complete === false && typeof img.addEventListener === 'function') {
        waiters.push(
          new Promise<void>(resolve => {
            img.addEventListener?.('load', () => resolve(), { once: true });
            img.addEventListener?.('error', () => resolve(), { once: true });
          })
        );
      }
    }
  }

  if (waiters.length === 0) {
    return Promise.resolve();
  }

  return new Promise<void>(resolve => {
    let settled = false;
    const done = () => {
      if (settled) return;
      settled = true;
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    Promise.all(waiters).then(() => {
      clearTimeout(timer);
      done();
    });
  });
}

/**
 * Prints only `element` by rendering its cleaned HTML into a zero-sized fixed <iframe>
 * (never display:none), waiting for load, stylesheets and images, focusing the iframe
 * window before calling print(), and verifying that a "beforeprint" event fires within
 * 800 ms. When no "beforeprint" event fires (e.g., Chrome sandboxed iframe without
 * allow-modals), logs via console.info and returns `{ ok: false, blocked: true }`.
 */
export function printElement(
  element: PrintableNode | null | undefined,
  options: PrintElementOptions = {}
): Promise<PrintResult> {
  if (!element) {
    return Promise.resolve({ ok: false, blocked: false, reason: 'No printable element found.' });
  }
  const targetDoc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.body) {
    return Promise.resolve({ ok: false, blocked: false, reason: 'Document body is unavailable.' });
  }

  const blockedDetectMs = options.blockedDetectMs ?? 800;
  const assetWaitTimeoutMs = options.assetWaitTimeoutMs ?? 1500;
  const cleanupTimeoutMs = options.cleanupTimeoutMs ?? 1500;

  const html = buildPrintableDocumentHtml(element, options);
  const iframe = targetDoc.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('data-invpredict-print-frame', 'true');
  // Never use display:none (browsers skip layout/print on display:none iframes).
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.style.pointerEvents = 'none';

  targetDoc.body.appendChild(iframe);

  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    if (typeof iframe.remove === 'function') {
      iframe.remove();
    } else if (iframe.parentNode && typeof iframe.parentNode.removeChild === 'function') {
      iframe.parentNode.removeChild(iframe);
    }
  };

  return new Promise<PrintResult>(resolve => {
    const contentDoc = iframe.contentDocument || iframe.contentWindow?.document;
    const contentWin = iframe.contentWindow;
    const hostWin = targetDoc.defaultView ?? (typeof window !== 'undefined' ? window : undefined);

    if (!contentDoc || !contentWin) {
      cleanup();
      const reason = 'Unable to access print iframe document/window.';
      console.info(`[InvPredict Print] Printing blocked: ${reason}`);
      resolve({ ok: false, blocked: true, reason });
      return;
    }

    contentDoc.open();
    contentDoc.write(html);
    contentDoc.close();

    let resolved = false;
    let beforePrintFired = false;
    let blockedTimer: ReturnType<typeof setTimeout> | undefined;
    let cleanupTimer: ReturnType<typeof setTimeout> | undefined;

    const detachHostListener = (listener: () => void) => {
      if (hostWin && typeof hostWin.removeEventListener === 'function') {
        hostWin.removeEventListener('beforeprint', listener);
      }
    };

    const finish = (result: PrintResult) => {
      if (resolved) return;
      resolved = true;
      if (blockedTimer !== undefined) clearTimeout(blockedTimer);
      if (cleanupTimer !== undefined) clearTimeout(cleanupTimer);
      detachHostListener(handleBeforePrint);
      cleanup();
      resolve(result);
    };

    const handleAfterPrint = () => {
      beforePrintFired = true;
      finish({ ok: true, blocked: false });
    };

    const handleBeforePrint = () => {
      if (beforePrintFired) return;
      beforePrintFired = true;
      if (blockedTimer !== undefined) {
        clearTimeout(blockedTimer);
        blockedTimer = undefined;
      }
      // Keep the iframe alive until afterprint, with a bounded timeout fallback
      if (cleanupTimer === undefined) {
        cleanupTimer = setTimeout(() => {
          finish({ ok: true, blocked: false });
        }, cleanupTimeoutMs);
      }
    };

    const triggerPrint = () => {
      try {
        if (typeof contentWin.addEventListener === 'function') {
          contentWin.addEventListener('beforeprint', handleBeforePrint, { once: true });
          contentWin.addEventListener('afterprint', handleAfterPrint, { once: true });
        }
        if (hostWin && typeof hostWin.addEventListener === 'function') {
          hostWin.addEventListener('beforeprint', handleBeforePrint, { once: true });
        }

        // Wait blockedDetectMs for a "beforeprint" event; if none arrives, treat print as blocked
        blockedTimer = setTimeout(() => {
          if (!beforePrintFired && !resolved) {
            const reason = `No beforeprint event fired within ${blockedDetectMs}ms (likely blocked by a sandboxed embedded preview without allow-modals).`;
            console.info(`[InvPredict Print] Printing blocked: ${reason}`);
            finish({ ok: false, blocked: true, reason });
          }
        }, blockedDetectMs);

        contentWin.focus?.();
        contentWin.print();
      } catch (err) {
        const reason = `print() threw an error: ${err instanceof Error ? err.message : String(err)}`;
        console.info(`[InvPredict Print] Printing blocked: ${reason}`);
        finish({ ok: false, blocked: true, reason });
      }
    };

    const startAfterAssets = () => {
      void waitForIframeReady(iframe, contentDoc, contentWin, assetWaitTimeoutMs).then(() => {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => triggerPrint());
        } else {
          triggerPrint();
        }
      });
    };

    startAfterAssets();
  });
}

/**
 * Fallback for top-level browsers that restrict iframe printing:
 * opens the exact same standalone printable HTML document in a new tab
 * via a temporary Blob URL anchor (without relying on window.open).
 */
export function openPrintablePage(
  element: PrintableNode | null | undefined,
  options: Omit<PrintElementOptions, 'cleanupTimeoutMs' | 'blockedDetectMs' | 'assetWaitTimeoutMs'> = {}
): boolean {
  if (!element) return false;
  const targetDoc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.body || typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') {
    return false;
  }

  const html = buildPrintableDocumentHtml(element, {
    ...options,
    extraCss: `${options.extraCss || ''}\nbody { padding: 16px !important; max-width: 210mm; margin: 0 auto !important; }`
  });
  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);

  const link = targetDoc.createElement('a');
  link.href = blobUrl;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.setAttribute('data-invpredict-print-fallback', 'true');
  targetDoc.body.appendChild(link);
  link.click();

  if (typeof link.remove === 'function') {
    link.remove();
  } else if (link.parentNode && typeof link.parentNode.removeChild === 'function') {
    link.parentNode.removeChild(link);
  }

  setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 60_000);

  return true;
}
