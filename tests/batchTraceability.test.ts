import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import BatchTraceabilityPanel from '../src/components/BatchTraceabilityPanel';
import { parseSnapshot, serializeSnapshot, validateSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage } from '../src/persistence/snapshotStorage';
import { commitBackupMerge, commitBackupUndo } from '../src/services/backupTransactions';
import {
  createTraceSource, defaultTraceFilters, originalBatchUnavailable, projectBackwardTrace, projectBatchTrace, traceCandidates,
  traceabilityAccess, validTraceRange
} from '../src/rules/batchTraceability';
import { safeCsvCell, traceExportSections, traceReportCsv, traceReportPdf } from '../src/utils/batchTraceabilityExport';
import { approvalFixture } from './approvalEngineFixtures';
import type { Staff } from '../src/types';

const admin = { id: 'trace-admin', name: 'Trace operator', email: '', role: 'admin' as const };
const viewer = { ...admin, id: 'trace-viewer', role: 'viewer' as const };
const date = '2026-08-11';
const timestamp = date + 'T09:00:00Z';
const lotId = 'trace-batch';
const wh = 'trace-main';
const itemId = 'trace-item';
const receipt = { id: 'receipt-one', action: 'Goods Receipt', entityType: 'PurchaseOrder', entityId: 'trace-po', timestamp,
  details: 'Goods received for PO trace-po: 5 pcs of Cotton Thread delivered to Main under Batch Lot #LOT-A. Status updated to partially_received.' };
const posted = (id: string) => ({ id, operationId: 'op-' + id, requestId: 'req-' + id, postedAt: timestamp, postedBy: admin.id });

function fixture() {
  const s = approvalFixture();
  s.createdAt = '2026-08-21T08:00:00Z';
  const d = s.data;
  d.inventory = [{ ...d.inventory[0], id: itemId, name: 'Cotton Thread', unit: 'pcs', sku: 'THREAD-1', currentStock: 5 }];
  d.warehouses = [{ id: wh, name: 'Main', location: 'Main' }, { id: 'east', name: 'East', location: 'East' }];
  d.stockLevels = [{ itemId, warehouseId: wh, quantity: 5 }];
  d.batches = [{ id: lotId, itemId, batchNumber: 'LOT-A', warehouseId: wh, manufactureDate: date, expiryDate: '2026-09-17', quantity: 5 }];
  d.suppliers = [{ id: 'trace-supplier', name: 'Source Mills', email: '', contact: '', category: 'Threads' }];
  d.purchaseOrders = [{ id: 'trace-po', supplierId: 'trace-supplier', date, status: 'partially_received', totalAmount: 20,
    items: [{ itemId, receivedQuantity: 5, quantity: 10, rate: 2 }] }];
  d.customers = [{ id: 'trace-customer', name: 'Trace Customer', contact: 'secret phone', email: 'private@example.test' }];
  d.salesOrders = [{ id: 'trace-sale', customerId: 'trace-customer', customerName: 'Trace Customer', date, status: 'delivered',
    totalAmount: 10, items: [{ itemId, quantity: 3, rate: 3 }] }];
  d.invoices = [{ id: 'trace-invoice', orderId: 'trace-sale', orderType: 'sales', date, dueDate: date, totalAmount: 10,
    paidAmount: 0, status: 'unpaid', lines: [{ itemId, quantity: 3, unitPrice: 3, taxableAmount: 9, gstRate: 0, cgst: 0, sgst: 0, igst: 0, lineTotal: 9 }] }];
  d.auditLogs = [receipt];
  d.adjustments = []; d.transfers = []; d.payments = []; d.ewayBills = []; d.orders = [];
  return s;
}

const source = (snapshot: ReturnType<typeof fixture>) => createTraceSource(snapshot, 'Asia/Kolkata');
const project = (snapshot: ReturnType<typeof fixture>, filters = defaultTraceFilters, user: Staff = admin, batch = lotId) =>
  projectBatchTrace(source(snapshot), batch, filters, user)!;
const field = (report: ReturnType<typeof project>, label: string) => report.summary.find(row => row.label === label)?.value;

function withReturns(snapshot: ReturnType<typeof fixture>) {
  const d = snapshot.data;
  d.salesReturns = [{ ...posted('trace-return'), invoiceId: 'trace-invoice', customerId: 'trace-customer', reason: 'Physical receipt',
    lines: [{ lineIndex: 0, itemId, warehouseId: wh, batchId: lotId, quantity: 2, resalableQuantity: 1,
      quarantine: [{ condition: 'damaged', quantity: 1 }] }] }];
  d.returnDispositions = [{ ...posted('trace-quarantine'), returnId: 'trace-return', invoiceId: 'trace-invoice', itemId, warehouseId: wh,
    lineIndex: 0, status: 'quarantined', condition: 'damaged', quantity: 1 }];
  d.purchaseReturns = [{ ...posted('supplier-return'), purchaseOrderId: 'trace-po', receiptAuditId: 'receipt-one',
    supplierId: 'trace-supplier', itemId, warehouseId: wh, batchId: lotId, quantity: 2, reason: 'Supplier return' }];
}

describe('read-only trace provenance', () => {
  it('corroborates a unique partial receipt and searches by lot, SKU, name and supported supplier', () => {
    const s = fixture();
    const before = JSON.stringify(s);
    const model = source(s);
    for (const query of ['LOT-A', 'thread-1', 'cotton thread', 'source mills']) {
      expect(traceCandidates(model, { ...defaultTraceFilters, query }).map(value => value.id)).toEqual([lotId]);
    }
    expect(project(s).rows).toContainEqual(expect.objectContaining({ reference: receipt.id, evidence: 'audit', quantity: 5 }));
    expect(field(project(s), 'Recorded receipt quantity in period')).toBe('5');
    expect(project(s)).toEqual(project(s));
    expect(JSON.stringify(s)).toBe(before);
  });

  it('requires choosing an internal ID when a lot label spans products and warehouses', () => {
    const s = fixture();
    s.data.inventory.push({ ...s.data.inventory[0], id: 'another-item', name: 'Another product' });
    const lot = s.data.batches[0];
    s.data.batches.push({ ...lot, id: 'at-east', warehouseId: 'east' }, { ...lot, id: 'other-product', itemId: 'another-item' });
    expect(traceCandidates(source(s), { ...defaultTraceFilters, query: 'LOT-A' }).map(a => a.id))
      .toEqual(['at-east', 'other-product', lotId]);
    expect(field(project(s, defaultTraceFilters, admin, 'at-east'), 'Recorded source')).toBe('Unavailable');
    expect(field(project(s, defaultTraceFilters, admin, 'other-product'), 'Recorded source')).toBe('Unavailable');
    expect(field(project(s), 'Recorded source')).toContain('Source Mills');
    s.data.batches.push({ ...lot, id: 'same-place' });
    expect(field(project(s), 'Recorded source')).toBe('Unavailable');
  });

  it('rejects missing suppliers, deleted orders, renamed masters and incompatible dates', () => {
    const s = fixture();
    for (const altered of [
      { ...s.data, suppliers: [] }, { ...s.data, purchaseOrders: [] },
      { ...s.data, inventory: [{ ...s.data.inventory[0], name: 'Renamed Thread' }] },
      { ...s.data, warehouses: [{ ...s.data.warehouses[0], name: 'Renamed Site' }] },
      { ...s.data, batches: [{ ...s.data.batches[0], manufactureDate: '2026-08-10' }] }
    ]) expect(field(project({ ...s, data: altered }), 'Recorded source')).toBe('Unavailable');
  });

  it('deduplicates repeated event IDs and withholds conflicting or competing receipts', () => {
    const s = fixture();
    s.data.auditLogs.push({ ...receipt });
    expect(project(s).rows.filter(x => x.group === 'Receipt')).toHaveLength(1);
    s.data.auditLogs.push({ ...receipt, id: 'another-receipt' });
    expect(field(project(s), 'Recorded source')).toBe('Unavailable');
    s.data.auditLogs = [receipt, { ...receipt, details: 'Conflicting event' }];
    expect(project(s).rows.some(x => /Conflicting audit IDs/.test(x.explanation))).toBe(true);
    expect(field(project(s), 'Recorded source')).toBe('Unavailable');
  });

  it('shows a quantity import as a provenance gap without attributing it to the supplier', () => {
    const s = fixture();
    s.data.batches[0].quantity = 8;
    s.data.auditLogs.push({ ...receipt, id: 'import-log', entityType: 'Batch', entityId: 'BULK-BAT-LOT-A', action: 'Update',
      details: 'Bulk batch import executed. Updated batches: LOT-A (5 -> 8).' });
    const report = project(s);
    expect(field(report, 'Recorded receipt quantity in period')).toBe('5');
    expect(field(report, 'Recorded current batch quantity')).toBe('8');
    expect(report.rows.some(x => /Imported quantities are not attributable/.test(x.explanation))).toBe(true);
  });

  it('keeps current warehouse records, incompatible balances, transfers, counts and adjustments distinct', () => {
    const s = fixture();
    s.data.stockLevels[0].quantity = 2;
    s.data.transfers = [{ id: 'trace-move', itemId, quantity: 3, sourceWarehouseId: wh, destWarehouseId: 'east',
      date, status: 'received', trackingNumber: 'tracking', carrier: 'carrier' }];
    s.data.adjustments = [{ id: 'trace-adj', itemId, warehouseId: wh, type: 'correction', quantity: -1, date, reason: 'Count' }];
    s.data.stockTakes = [{ ...posted('trace-count'), lines: [{ itemId, warehouseId: wh, batchId: lotId, expected: 6, counted: 5, counts: [5], variance: -1 }] }];
    expect(project(s).rows).toEqual(expect.arrayContaining([
      expect.objectContaining({ group: 'Recorded batch stock', quantity: 5 }),
      expect.objectContaining({ group: 'Warehouse item stock', quantity: 2 }),
      expect.objectContaining({ group: 'Transfer lead', evidence: 'unresolved' }),
      expect.objectContaining({ group: 'Adjustment lead', evidence: 'unresolved' }),
      expect.objectContaining({ group: 'Batch stock take', evidence: 'direct' }),
      expect.objectContaining({ group: 'Traceability gap', explanation: expect.stringContaining('inconsistent') })
    ]));
  });

  it('does not attribute legacy, Phase 3 audit, POS or split billing sales to customers or a batch', () => {
    const s = fixture();
    s.data.salesOrders.push(...['SO-TABLE-4', 'SO-SPLIT-4', 'legacy'].map(id => ({ ...s.data.salesOrders[0], id })));
    s.data.auditLogs.push({ id: 'fifo', timestamp, action: 'Create Sales Order', entityType: 'SalesOrder', entityId: 'trace-sale',
      details: 'Invoice trace-invoice generated. LOT-A (-3 pcs from trace-main)' });
    const report = project(s);
    expect(report.rows.filter(x => x.group === 'Sales lead')).toHaveLength(4);
    expect(report.rows.filter(x => x.group === 'Sales lead').every(x => x.evidence === 'unresolved')).toBe(true);
    expect(report.rows.some(x => x.explanation.includes('Split billing'))).toBe(true);
    expect(report.rows.some(x => x.explanation.includes('POS checkout'))).toBe(true);
    expect(field(report, 'Supported sold quantity')).toBe('Unknown');
    expect(field(report, 'Identifiable affected customers')).toBe('Unavailable');
    expect(traceReportCsv(report)).not.toContain('Trace Customer');
  });

  it('distinguishes missing invoice/customer evidence and never guesses the original batch', () => {
    const s = fixture();
    expect(projectBackwardTrace(source(s), 'Trace Customer', defaultTraceFilters, admin)[0].explanation).toContain(originalBatchUnavailable);
    s.data.customers = [];
    expect(projectBackwardTrace(source(s), 'trace-invoice', defaultTraceFilters, admin)[0].explanation).toContain('Customer unavailable');
    s.data.invoices = [];
    expect(projectBackwardTrace(source(s), 'trace-sale', defaultTraceFilters, admin)[0].group).toBe('Sales order without invoice');
  });

  it('counts only direct resalable destinations and purchase returns while exposing invoice-level quarantine separately', () => {
    const s = fixture();
    withReturns(s);
    const d = s.data;
    d.salesReturns!.push({ ...d.salesReturns![0] });
    d.purchaseReturns!.push({ ...d.purchaseReturns![0] });
    d.returnDispositions!.push({ ...d.returnDispositions![0] });
    const report = project(s);
    expect(field(report, 'Recorded resalable returns into this batch')).toBe('1');
    expect(field(report, 'Recorded purchase return quantity')).toBe('2');
    expect(field(report, 'Quarantined quantity attributable to this batch')).toBe('Unknown');
    expect(report.rows).toContainEqual(expect.objectContaining({ group: 'Quarantine lead', evidence: 'unresolved', quantity: 1 }));
    const backward = projectBackwardTrace(source(s), 'trace-return', defaultTraceFilters, admin);
    expect(backward.filter(entry => entry.group === 'Quarantine')).toEqual([
      expect.objectContaining({ reference: 'trace-quarantine', quantity: 1, evidence: 'direct' })
    ]);
    expect(backward.some(entry => entry.explanation.includes(originalBatchUnavailable))).toBe(true);
    d.salesReturns![0] = { ...d.salesReturns![0], invoiceId: 'missing' };
    expect(field(project(s), 'Recorded resalable returns into this batch')).toBe('Unknown');
  });

  it('distinguishes a recall flag, missing audit history and a contradictory unset flag', () => {
    const s = fixture();
    expect(field(project(s), 'Recall status')).toContain('Not under investigation');
    s.data.batches[0].recalled = true;
    expect(field(project(s), 'Recall status')).toContain('Recall initiated');
    expect(project(s).rows.some(x => x.explanation.includes('history is unavailable'))).toBe(true);
    s.data.batches[0].recalled = false;
    s.data.auditLogs.push({ ...receipt, id: 'recall-one', action: 'Batch Recall', entityType: 'Batch', entityId: lotId });
    expect(project(s).rows).toContainEqual(expect.objectContaining({ group: 'Recall history', evidence: 'direct' }));
    expect(project(s).rows.some(x => x.explanation.includes('flag is unset'))).toBe(true);
  });

  it('filters event dates inclusively in the business timezone independently of current stock', () => {
    const s = fixture();
    s.data.auditLogs = [{ ...receipt, timestamp: '2026-08-10T20:30:00Z' }];
    const filters = { ...defaultTraceFilters, from: date, to: date };
    expect(project(s, filters).rows.some(x => x.group === 'Receipt' && x.date === date)).toBe(true);
    const outside = project(s, { ...filters, from: '2026-08-12', to: '' });
    expect(outside.rows.some(x => x.group === 'Receipt')).toBe(false);
    expect(field(outside, 'Recorded current batch quantity')).toBe('5');
    expect(validTraceRange({ ...filters, from: '2026-02-30' })).toBe(false);
    expect(project(s, { ...filters, from: '2026-08-12' })).toBeNull();
  });
});

describe('trace report export and backup', () => {
  it('redacts customer details before the report is available to exports', () => {
    const s = fixture();
    withReturns(s);
    expect(traceabilityAccess(viewer)).toMatchObject({ customer: false });
    expect(projectBackwardTrace(source(s), 'Trace Customer', defaultTraceFilters, viewer)).toEqual([]);
    expect(projectBatchTrace(source(s), lotId, defaultTraceFilters, undefined)).toBeNull();
    const csv = traceReportCsv(project(s, defaultTraceFilters, viewer));
    for (const privateValue of ['trace-invoice', 'trace-return', 'trace-sale', 'secret phone', 'private@example.test']) {
      expect(csv).not.toContain(privateValue);
    }
    expect(renderToStaticMarkup(createElement(BatchTraceabilityPanel, { getSnapshot: () => s, user: admin })))
      .toContain('Traceability &amp; Recall Report');
  });

  it('escapes CSV and generates a real PDF from the same evidence and scope rows', async () => {
    const s = fixture();
    const report = project(s, { ...defaultTraceFilters, query: ' =2+3' });
    expect(safeCsvCell(' =2+3')).toBe('"\' =2+3"');
    expect(safeCsvCell('a,"b"\nc')).toBe('"a,""b""\nc"');
    const sections = traceExportSections(report);
    const parsed = Papa.parse<string[]>(traceReportCsv(report), { skipEmptyLines: true }).data;
    for (const cells of sections.evidence) expect(parsed).toContainEqual(cells);
    expect(parsed.some(cells => cells.includes('Current stock snapshot captured'))).toBe(true);
    const pdf = await traceReportPdf(report);
    const bytes = new TextDecoder().decode(await pdf.arrayBuffer());
    expect(bytes.startsWith('%PDF')).toBe(true);
    const pdfText = [...bytes.matchAll(/\(([^\r\n]*)\) Tj/g)].map(match => match[1]).join(' ');
    expect(pdfText).toContain('Corroborated audit evidence');
    expect(bytes).toContain('Current stock snapshot captured');
    expect(bytes).toContain('Unknown');
  });

  it('reprojects legacy and current backups across validation, export, reload, merge and undo', async () => {
    const legacy = fixture();
    for (const key of ['stockTakes', 'salesReturns', 'creditNotes', 'customerRefunds', 'returnDispositions', 'purchaseReturns', 'supplierCredits'] as const) {
      delete legacy.data[key];
    }
    expect(validateSnapshot(legacy).valid).toBe(true);
    const parsed = parseSnapshot(serializeSnapshot(legacy));
    if ('errors' in parsed) throw Error(parsed.errors.join(' '));
    expect(project(parsed.snapshot).rows).toEqual(project(legacy).rows);
    const current = parsed.snapshot;
    const incoming = structuredClone(current);
    incoming.data.auditLogs.push({ ...receipt, id: 'other-audit', entityId: 'deleted-po',
      details: receipt.details.replace('trace-po', 'deleted-po') });
    const storage = new MemorySnapshotStorage();
    await storage.save(current);
    expect(await commitBackupMerge(storage, current, incoming, admin)).toMatchObject({ ok: true, addedCount: 1 });
    const merged = (await storage.load())!;
    expect(project(merged).rows).toContainEqual(expect.objectContaining({ group: 'Receipt lead', reference: 'other-audit', evidence: 'unresolved' }));
    expect(field(project(merged), 'Recorded source')).toBe('Unavailable');
    expect(await commitBackupUndo(storage, merged, admin)).toMatchObject({ ok: true });
    const restored = (await storage.load())!;
    expect(project(restored).rows).toEqual(project(current).rows);
    expect(await storage.load('previous')).toBeNull();
  });
});
