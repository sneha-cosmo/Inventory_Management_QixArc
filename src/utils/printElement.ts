/**
 * Dedicated iframe-based printing utility for InvPredict documents
 * (Invoices, Delivery Challans, E-Way Bills, and Customer Statements).
 *
 * Isolates the target printable DOM node inside a hidden <iframe> with the
 * app's stylesheets plus clean A4 @page rules, prints only the document
 * (never app navigation chrome, sidebars, or [data-no-print] buttons), and
 * cleans up the iframe afterwards. Also provides an "Open printable page"
 * fallback opening the exact same standalone HTML in a new browser tab.
 */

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
  cleanupTimeoutMs?: number;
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
  options: Omit<PrintElementOptions, 'cleanupTimeoutMs'> = {}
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

/**
 * Prints only `element` by rendering its cleaned HTML into a hidden <iframe>,
 * invoking the iframe window's print() dialog, and removing the iframe cleanly.
 */
export function printElement(
  element: PrintableNode | null | undefined,
  options: PrintElementOptions = {}
): Promise<boolean> {
  if (!element) return Promise.resolve(false);
  const targetDoc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
  if (!targetDoc || !targetDoc.body) return Promise.resolve(false);

  const html = buildPrintableDocumentHtml(element, options);
  const iframe = targetDoc.createElement('iframe');
  iframe.setAttribute('aria-hidden', 'true');
  iframe.setAttribute('data-invpredict-print-frame', 'true');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.visibility = 'hidden';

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

  return new Promise<boolean>((resolve) => {
    const contentDoc = iframe.contentDocument || iframe.contentWindow?.document;
    const contentWin = iframe.contentWindow;

    if (!contentDoc || !contentWin) {
      cleanup();
      resolve(false);
      return;
    }

    contentDoc.open();
    contentDoc.write(html);
    contentDoc.close();

    const triggerPrint = () => {
      try {
        if (typeof contentWin.addEventListener === 'function') {
          contentWin.addEventListener('afterprint', cleanup, { once: true });
        }
        contentWin.focus?.();
        contentWin.print();
        const timeoutMs = options.cleanupTimeoutMs ?? 1500;
        setTimeout(() => {
          cleanup();
          resolve(true);
        }, timeoutMs);
      } catch {
        cleanup();
        resolve(false);
      }
    };

    // Let injected stylesheets settle briefly when running in a browser
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(triggerPrint, 50));
    } else {
      triggerPrint();
    }
  });
}

/**
 * Fallback for browsers/iframes that restrict silent iframe printing:
 * opens the exact same standalone printable HTML document in a new tab
 * via a temporary Blob URL anchor (without relying on window.open).
 */
export function openPrintablePage(
  element: PrintableNode | null | undefined,
  options: Omit<PrintElementOptions, 'cleanupTimeoutMs'> = {}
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
