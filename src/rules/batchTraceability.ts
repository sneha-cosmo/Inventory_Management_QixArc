import type { BackupSnapshot } from '../persistence/snapshot';
import type { AuditLog, Batch, Invoice, SalesOrder } from '../types';
import { Clock } from './clock';
import { can, type UserLike } from './permissions';
import { canViewAuditHistory } from './auditAccess';
import { compareText, isStockDate } from '../stock/model';

export const evidenceLabels = {
  direct: 'Direct record link',
  audit: 'Corroborated audit evidence',
  unresolved: 'Unresolved or conflicting'
} as const;

export const recallStates = ['Not under investigation', 'Investigation', 'Recall initiated', 'In progress', 'Completed', 'Closed'] as const;
export type RecallState = typeof recallStates[number];
export const originalBatchUnavailable = 'Original batch unavailable – traceability evidence incomplete.';

type Evidence = keyof typeof evidenceLabels;
export interface TraceRow {
  group: string;
  reference: string;
  date: string | null;
  quantity: number | null;
  evidence: Evidence;
  explanation: string;
}
export interface TraceFilters {
  query: string;
  warehouse: string;
  expiry: string;
  recall: string;
  from: string;
  to: string;
}
export const defaultTraceFilters: TraceFilters = { query: '', warehouse: '', expiry: '', recall: '', from: '', to: '' };

const normalized = (value: unknown) => typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').toLowerCase() : '';
const finiteQuantity = (value: number) => Number.isFinite(value) && value >= 0 ? value : null;
const formatter = (value: number | null) => value === null ? 'Unknown' : String(value);
const exact = <T>(rows: readonly T[]) => rows.length === 1 ? rows[0] : undefined;
type Identity = { id: string };
const find = <T extends Identity>(rows: readonly T[], id: string) => exact(rows.filter(row => row.id === id));

export function traceabilityAccess(user: UserLike | undefined) {
  const report = can(user, 'viewReports') || can(user, 'manageBatches');
  // Customer trace is a read. Keep the role's existing customer access in a read-only workspace.
  const roleAccess = user?.readOnlyWorkspace ? { ...user, readOnlyWorkspace: false } : user;
  return { report, customer: report && can(user, 'viewFinancials') &&
    (can(roleAccess, 'manageCustomers') || can(user, 'manageAuditLogs')) };
}

function deduplicate<T extends Identity>(rows: readonly T[]) {
  const records = new Map<string, T>();
  const conflicts = new Set<string>();
  for (const row of rows) {
    const previous = records.get(row.id);
    if (previous && JSON.stringify(previous) !== JSON.stringify(row)) conflicts.add(row.id);
    records.set(row.id, row);
  }
  return { rows: [...records.values()].filter(row => !conflicts.has(row.id)), conflicts };
}

const row = (group: string, reference: string, evidence: Evidence, explanation: string, date: string | null = null,
  quantity: number | null = null): TraceRow => ({ group, reference, evidence, explanation, date, quantity });

function day(value: string | undefined, timeZone: string): string | null {
  if (typeof value !== 'string' || !value) return null;
  const calendarDay = value.slice(0, 10);
  if (isStockDate(calendarDay) && calendarDay === value) return calendarDay;
  if (!/^\d{4}-\d{2}-\d{2}T/.test(value) || !isStockDate(calendarDay) ||
      !/(?:Z|[+-]\d{2}:\d{2})$/.test(value) || !Number.isFinite(Date.parse(value))) return null;
  return Clock.formatDate(value, timeZone);
}

export function validTraceRange({ from, to }: TraceFilters) {
  return (!from || isStockDate(from)) && (!to || isStockDate(to)) && (!from || !to || from <= to);
}

function inRange(date: string | null, filters: TraceFilters) {
  return validTraceRange(filters) && ((!filters.from && !filters.to) ||
    (date !== null && (!filters.from || date >= filters.from) && (!filters.to || date <= filters.to)));
}

function expiryBand(expiry: string, asOf: string) {
  if (!isStockDate(expiry) || !isStockDate(asOf)) return 'Unknown';
  const days = (Date.parse(expiry) - Date.parse(asOf)) / 86_400_000;
  return days <= 0 ? 'Expired' : days <= 7 ? 'Critical' : days <= 30 ? 'Near Expiry' : 'Healthy';
}

function isReceipt(log: AuditLog) {
  return log.action === 'Goods Receipt' && log.entityType === 'PurchaseOrder';
}

export function createTraceSource(snapshot: BackupSnapshot, timeZone: string) {
  const data = snapshot.data;
  const audits = deduplicate(data.auditLogs);
  const receiptLogs = audits.rows.filter(isReceipt);
  const saleAudits = new Map<string, AuditLog[]>();
  for (const log of audits.rows) {
    if (log.action !== 'Create Sales Order' || log.entityType !== 'SalesOrder') continue;
    const existing = saleAudits.get(log.entityId);
    if (existing) existing.push(log);
    else saleAudits.set(log.entityId, [log]);
  }

  function origin(batch: Batch) {
    const item = find(data.inventory, batch.itemId);
    const warehouse = find(data.warehouses, batch.warehouseId);
    const repeatPosition = data.batches.filter(other => other.itemId === batch.itemId && other.warehouseId === batch.warehouseId &&
      normalized(other.batchNumber) === normalized(batch.batchNumber));
    const lotFragment = ' under Batch Lot #' + batch.batchNumber + '. Status updated to ';
    const possible = receiptLogs.filter(log => typeof log.details === 'string' && log.details.includes(lotFragment));
    if (!item || !warehouse || repeatPosition.length !== 1) return { possible, match: undefined };
    const labelContext = ' ' + (item.unit || 'units') + ' of ' + (item.name || 'item') + ' delivered to ' +
      (warehouse.name || warehouse.id) + lotFragment;
    const relevant = possible.filter(log => log.details.includes(labelContext));
    const matching = relevant.flatMap(log => {
      const purchase = find(data.purchaseOrders, log.entityId);
      const line = purchase?.items[0];
      const supplier = purchase && find(data.suppliers, purchase.supplierId);
      const eventDay = day(log.timestamp, timeZone);
      if (!purchase || !line || !supplier || line.itemId !== item.id || !eventDay ||
          purchase.items.filter(entry => entry.itemId === item.id).length !== 1) return [];
      const prefix = 'Goods received for PO ' + purchase.id + ': ';
      if (!log.details.startsWith(prefix)) return [];
      const amount = log.details.slice(prefix.length).split(' ', 1)[0];
      const quantity = Number(amount);
      const body = prefix + amount + ' ' + (item.unit || 'units') + ' of ' + (item.name || 'item') +
        ' delivered to ' + (warehouse.name || warehouse.id) + lotFragment;
      if (!/^\d+(?:\.\d+)?$/.test(amount) || !Number.isFinite(quantity) || quantity <= 0 ||
          quantity > (line.receivedQuantity ?? 0) || quantity > line.quantity ||
          !['received.', 'partially_received.'].some(status => log.details === body + status)) return [];
      // Another product or warehouse with the same printable names could produce the same audit.
      const sameNamedItems = data.inventory.filter(entry => entry.name === item.name && entry.unit === item.unit);
      const sameNamedWarehouses = data.warehouses.filter(entry => (entry.name || entry.id) === (warehouse.name || warehouse.id));
      if (sameNamedItems.length !== 1 || sameNamedWarehouses.length !== 1) return [];
      return [{ log, purchase, supplier, eventDay, quantity }];
    });
    const candidate = exact(matching);
    return { possible, match: relevant.length === 1 && candidate?.eventDay === batch.manufactureDate ? candidate : undefined };
  }

  function supplierReturnSource(returned: NonNullable<typeof data.purchaseReturns>[number], batch: Batch) {
    const purchase = find(data.purchaseOrders, returned.purchaseOrderId);
    const receipt = find(audits.rows, returned.receiptAuditId);
    const supplier = find(data.suppliers, returned.supplierId);
    return returned.itemId === batch.itemId && returned.warehouseId === batch.warehouseId &&
      purchase?.supplierId === returned.supplierId && purchase.items.some(line => line.itemId === batch.itemId) && supplier &&
      receipt && isReceipt(receipt) && receipt.entityId === purchase.id ? { purchase, receipt, supplier } : undefined;
  }

  return { data, revision: snapshot.revision, capturedAt: snapshot.createdAt, timeZone, origin, supplierReturnSource, saleAudits, audits,
    asOf: day(snapshot.createdAt, timeZone) ?? '' };
}
export type TraceSource = ReturnType<typeof createTraceSource>;

export function traceCandidates(source: TraceSource, filters: TraceFilters) {
  const { data } = source;
  const query = normalized(filters.query);
  return data.batches.flatMap(batch => {
    const item = find(data.inventory, batch.itemId);
    const warehouse = find(data.warehouses, batch.warehouseId);
    const expiry = expiryBand(batch.expiryDate, source.asOf);
    if ((filters.warehouse && batch.warehouseId !== filters.warehouse) || (filters.expiry && expiry !== filters.expiry) ||
        (filters.recall && Boolean(batch.recalled) !== (filters.recall === 'recalled'))) return [];
    if (query && ![batch.batchNumber, batch.id, item?.name, item?.sku].some(value => value && normalized(value).includes(query))) {
      const sources = deduplicate(data.purchaseReturns ?? []).rows.filter(entry => entry.batchId === batch.id);
      const receipt = source.origin(batch).match;
      const returnSource = exact([...new Set(sources.map(entry => source.supplierReturnSource(entry, batch)?.supplier.name))]);
      const supplier = receipt && sources.every(entry => entry.receiptAuditId === receipt.log.id) ? receipt.supplier.name :
        !receipt && new Set(sources.map(entry => entry.receiptAuditId)).size === 1 ? returnSource : undefined;
      if (!supplier || !normalized(supplier).includes(query)) return [];
    }
    return [{ id: batch.id, lot: batch.batchNumber, item: item?.name ?? batch.itemId, sku: item?.sku ?? 'Unavailable',
      warehouse: warehouse?.name ?? batch.warehouseId, batchDate: batch.manufactureDate, expiryDate: batch.expiryDate, expiry,
      recalled: Boolean(batch.recalled), selectable: Boolean(find(data.batches, batch.id)) }];
  }).sort((a, b) => compareText(a.lot, b.lot) || compareText(a.id, b.id));
}

export function projectBatchTrace(source: TraceSource, batchId: string, filters: TraceFilters, user: UserLike | undefined) {
  const access = traceabilityAccess(user);
  const { data, audits, timeZone } = source;
  const batch = access.report && find(data.batches, batchId);
  if (!batch || !validTraceRange(filters)) return null;
  const rows: TraceRow[] = [];
  const gap = (text: string, reference = batch.id) => rows.push(row('Traceability gap', reference, 'unresolved', text));
  const event = (entry: TraceRow) => { if (inRange(entry.date, filters)) rows.push(entry); };
  const item = find(data.inventory, batch.itemId);
  const warehouse = find(data.warehouses, batch.warehouseId);
  const batchQty = finiteQuantity(batch.quantity);
  const where = warehouse?.name ?? batch.warehouseId;
  const lot = source.origin(batch);
  const postedReceiptIds = new Set((data.purchaseReturns ?? []).filter(entry => entry.batchId === batch.id).map(entry => entry.receiptAuditId));
  if (lot.match && [...postedReceiptIds].some(id => id !== lot.match?.log.id)) {
    lot.match = undefined;
    gap('Posted supplier returns and receipt audit evidence identify different source receipts. Batch origin is unresolved.');
  }
  if (lot.match) {
    const { log, purchase, supplier, eventDay, quantity } = lot.match;
    event(row('Receipt', log.id, 'audit', 'PO ' + purchase.id + ' · Supplier ' + supplier.name +
      ' (' + supplier.id + '). Goods Receipt agrees on PO line, item, warehouse, lot label and receiving day.', eventDay, quantity));
    event(row('Purchase order', purchase.id, 'audit', 'Supplier ' + supplier.name +
      ' (' + supplier.id + ') is linked by the PO supplier ID. Batch association is supported by receipt ' + log.id + '.', eventDay));
  } else {
    gap(lot.possible.length ? 'Receipt evidence is ambiguous or conflicts with the item, warehouse, supplier, date or current PO.' :
      'Supplier and receipt are unavailable. This batch has no structured receipt ID.');
    for (const log of lot.possible) event(row('Receipt lead', log.id, 'unresolved',
      'Lot label appears in a receipt referencing ' + log.entityId + '. Supplier and quantities are unverified.', day(log.timestamp, timeZone)));
  }
  if (!item || !warehouse) gap('The item or warehouse linked by this batch ID is missing or ambiguous.');
  if (data.batches.some(other => other !== batch && normalized(other.batchNumber) === normalized(batch.batchNumber))) {
    gap('This batch label occurs on multiple records. Each internal batch ID must be investigated separately.');
  }
  if (audits.conflicts.size) gap('Conflicting audit IDs were excluded from evidence.');
  if (audits.rows.some(log => log.entityType === 'Batch' && typeof log.details === 'string' &&
      (log.entityId === 'BULK-BAT-' + batch.batchNumber || log.details.includes('Updated batches: ') &&
        log.details.includes(batch.batchNumber + ' (')))) {
    gap('Import audit evidence may refer to this lot label. Imported quantities are not attributable to a supplier receipt from this evidence.');
  }

  const levels = data.stockLevels.filter(level => level.itemId === batch.itemId);
  const currentLevel = exact(levels.filter(level => level.warehouseId === batch.warehouseId));
  const warehouseQty = currentLevel ? finiteQuantity(currentLevel.quantity) : null;
  const physicalTotal = levels.reduce((sum, level) => sum + level.quantity, 0);
  const otherLots = data.batches.filter(other => other.itemId === batch.itemId && other.warehouseId === batch.warehouseId);
  if (warehouseQty === null || batchQty === null || otherLots.some(other => finiteQuantity(other.quantity) === null) ||
      otherLots.reduce((sum, other) => sum + other.quantity, 0) > warehouseQty ||
      levels.some(level => finiteQuantity(level.quantity) === null) ||
      new Set(levels.map(level => level.warehouseId)).size !== levels.length || !item || !quantitiesAgree(item.currentStock, physicalTotal)) {
    gap('Recorded item, warehouse or batch balances are missing or inconsistent. Physical quantity is unverified.');
  }
  rows.push(row('Recorded batch stock', batch.id, warehouse && batchQty !== null ? 'direct' : 'unresolved',
    where + ' (' + batch.warehouseId + '). Location on the batch record. Physical location is unverified.', null, batchQty));
  for (const level of levels) {
    const destination = find(data.warehouses, level.warehouseId);
    rows.push(row('Warehouse item stock', level.warehouseId,
      destination && levels.filter(entry => entry.warehouseId === level.warehouseId).length === 1 &&
        finiteQuantity(level.quantity) !== null ? 'direct' : 'unresolved',
      (destination?.name ?? level.warehouseId) + ' · Aggregate for this item across all lots and unbatched stock.', null,
      finiteQuantity(level.quantity)));
  }
  for (const transfer of data.transfers.filter(entry => entry.itemId === batch.itemId)) {
    event(row('Transfer lead', transfer.id, 'unresolved', transfer.sourceWarehouseId + ' to ' + transfer.destWarehouseId +
      ' · ' + transfer.status + '. The transfer records item quantity only. Physical lot location may differ.', day(transfer.date, timeZone),
      finiteQuantity(transfer.quantity)));
  }
  for (const adjustment of data.adjustments.filter(entry => entry.itemId === batch.itemId)) {
    event(row('Adjustment lead', adjustment.id, 'unresolved', adjustment.type + ' · ' + adjustment.warehouseId +
      '. The generic adjustment has no batch ID.', day(adjustment.date, timeZone), adjustment.quantity));
  }
  for (const count of deduplicate(data.stockTakes ?? []).rows) count.lines.forEach((line, index) => {
    if (line.batchId === batch.id && line.itemId === batch.itemId) event(row('Batch stock take', count.id + ' / ' + (index + 1),
      'direct', 'Batch count at ' + line.warehouseId + '. Variance ' + line.variance +
      (line.adjustmentId ? ' · Adjustment ' + line.adjustmentId : ''), day(count.postedAt, timeZone), finiteQuantity(line.counted)));
  });

  const saleLeads = data.salesOrders.filter(sale => sale.items.some(line => line.itemId === batch.itemId));
  for (const sale of deduplicate(saleLeads).rows) {
    const logs = source.saleAudits.get(sale.id) ?? [];
    const type = sale.id.startsWith('SO-SPLIT-') ? 'Split billing' : sale.id.startsWith('SO-POS-') || sale.id.startsWith('SO-TABLE-') ||
      data.invoices.some(invoice => invoice.orderType === 'sales' && invoice.orderId === sale.id &&
        audits.rows.some(log => log.action === 'Table Check-out Paid' && log.entityType === 'Invoice' && log.entityId === invoice.id))
      ? 'POS checkout' : 'Sales order';
    const quantity = sumKnown(sale.items.filter(line => line.itemId === batch.itemId).map(line => finiteQuantity(line.quantity)));
    event(row('Sales lead', access.customer ? sale.id : type, 'unresolved',
      type + ' · ' + sale.status + '. ' + (logs.length ? 'Sales audit text is present but carries no stored lot allocation. ' : '') +
      'Quantity is for the item only. No customer attribution.', day(sale.date, timeZone), quantity));
  }
  gap('Sales lines, invoice lines, POS checkout and split billing do not store original batch allocations.');
  gap('Transfers and general adjustments lack batch IDs. Recorded stock location cannot prove a historical movement.');

  const salesReturnEvidence = deduplicate(data.salesReturns ?? []);
  const quarantineEvidence = deduplicate(data.returnDispositions ?? []);
  const safeSalesReturns = salesReturnEvidence.rows;
  if (salesReturnEvidence.conflicts.size || quarantineEvidence.conflicts.size) gap('Conflicting customer return or quarantine IDs were excluded.');
  const destinationReturns: (number | null)[] = [];
  for (const salesReturn of safeSalesReturns) {
    const returnDay = day(salesReturn.postedAt, timeZone);
    if (!inRange(returnDay, filters)) continue;
    const invoice = find(data.invoices, salesReturn.invoiceId);
    const order = invoice && find(data.salesOrders, invoice.orderId);
    salesReturn.lines.forEach((line, index) => {
      if (line.itemId !== batch.itemId) return;
      const originalLine = invoice?.lines?.[line.lineIndex];
      const direct = line.batchId === batch.id && line.warehouseId === batch.warehouseId &&
        invoice?.orderType === 'sales' && invoice.status !== 'draft' && invoice.status !== 'void' &&
        order?.customerId === salesReturn.customerId && originalLine?.itemId === line.itemId &&
        line.quantity > 0 && line.quantity <= originalLine.quantity && line.resalableQuantity <= line.quantity &&
        salesReturn.lines.filter(entry => entry.lineIndex === line.lineIndex).length === 1 &&
        finiteQuantity(line.resalableQuantity) !== null && line.resalableQuantity > 0 &&
        safeSalesReturns.filter(entry => entry.operationId === salesReturn.operationId || entry.requestId === salesReturn.requestId).length === 1;
      const quarantine = quarantineEvidence.rows.filter(entry => entry.returnId === salesReturn.id &&
        entry.invoiceId === salesReturn.invoiceId && entry.lineIndex === line.lineIndex && entry.itemId === batch.itemId &&
        entry.warehouseId === line.warehouseId);
      if (direct) {
        destinationReturns.push(line.resalableQuantity);
        rows.push(row('Resalable return destination', access.customer ? salesReturn.id + ' / ' + (index + 1) : 'Resalable receipt',
          'direct', 'This return line names the batch as its restock destination. The original sold batch is unavailable.' +
          (access.customer ? ' Invoice ' + salesReturn.invoiceId + '.' : ''), returnDay, line.resalableQuantity));
      }
      if (!direct || line.quarantine.length || quarantine.length) rows.push(row('Return lead',
        access.customer ? salesReturn.id + ' / ' + (index + 1) : 'Posted return', 'unresolved',
        'The original sold batch is unavailable.' + (line.quarantine.length || quarantine.length ?
          ' Quarantine evidence is linked to the return line without an original lot ID.' : ''), returnDay));
      for (const disposition of quarantine) {
        const quantity = quarantine.filter(other => other.condition === disposition.condition).length === 1 &&
          line.quarantine.some(part => part.condition === disposition.condition && part.quantity === disposition.quantity) ?
          finiteQuantity(disposition.quantity) : null;
        event(row('Quarantine lead', access.customer ? disposition.id : 'Quarantine record', 'unresolved',
          disposition.condition + ' · Recorded on the return line. Quantity is for that line only and cannot be attributed to this batch.',
          day(disposition.postedAt, timeZone), quantity));
      }
    });
  }
  gap('Quarantine entries and customer return lines do not identify the original sold batch.');
  const purchaseReturnEvidence = deduplicate(data.purchaseReturns ?? []);
  const purchaseReturns = purchaseReturnEvidence.rows;
  if (purchaseReturnEvidence.conflicts.size) gap('Conflicting supplier return IDs were excluded.');
  const supplierReturned: (number | null)[] = [];
  for (const returned of purchaseReturns.filter(entry => entry.batchId === batch.id)) {
    const returnedDay = day(returned.postedAt, timeZone);
    if (!inRange(returnedDay, filters)) continue;
    const sourceRecord = source.supplierReturnSource(returned, batch);
    const quantity = finiteQuantity(returned.quantity);
    if (returned.itemId !== batch.itemId || returned.warehouseId !== batch.warehouseId || quantity === null ||
        purchaseReturns.filter(entry => entry.operationId === returned.operationId || entry.requestId === returned.requestId).length !== 1) {
      rows.push(row('Purchase return', returned.id, 'unresolved', 'Batch, quantity or posting identity conflicts.', returnedDay));
      continue;
    }
    supplierReturned.push(quantity);
    rows.push(row('Purchase return', returned.id, 'direct',
      'Posted supplier return names this batch. PO ' + returned.purchaseOrderId + ' · Receipt ' + returned.receiptAuditId +
      (sourceRecord ? ' · Supplier ' + sourceRecord.supplier.name + '.' : ' · Source document references are incomplete or conflicting.'), returnedDay, quantity));
    if (!sourceRecord) gap('A purchase return has a dangling or conflicting receipt, PO or supplier reference.', returned.id);
    if (sourceRecord && !lot.match) rows.push(row('Purchase return source', returned.id, 'direct',
      'The posted return stores PO ' + sourceRecord.purchase.id + ', receipt ' + sourceRecord.receipt.id + ' and supplier ' + sourceRecord.supplier.name +
      '. The original received quantity is unavailable.', returnedDay));
  }

  const recallLogs = audits.rows.filter(log => log.action === 'Batch Recall' && log.entityType === 'Batch' && log.entityId === batch.id);
  for (const log of recallLogs) event(row('Recall history', log.id, 'direct', 'Batch Recall event names this batch ID.' +
    (canViewAuditHistory(user) && log.operatorName ? ' Recorded operator ' + log.operatorName + '.' : ''), day(log.timestamp, timeZone)));
  if (batch.recalled && !recallLogs.length) gap('Batch is flagged recalled. Recall audit history is unavailable.');
  if (!batch.recalled && recallLogs.length) gap('Recall audit history exists but the current batch flag is unset.');
  if (batch.recalled) gap('A recall flag does not verify physically quarantined quantities. Recorded stock is shown separately.');
  const state: RecallState = batch.recalled || recallLogs.length ? 'Recall initiated' : 'Not under investigation';

  const supplierFromReturn = !lot.match && postedReceiptIds.size === 1 && exact([...new Set(rows.filter(entry => entry.group === 'Purchase return source')
    .map(entry => entry.explanation))]);
  const summary = [
    { label: 'Recorded batch identity', value: batch.batchNumber + ' (' + batch.id + ')' },
    { label: 'Product / SKU', value: (item?.name ?? batch.itemId) + ' / ' + (item?.sku ?? 'Unavailable') },
    { label: 'Stored batch date', value: batch.manufactureDate + ' · Date provenance unverified' },
    { label: 'Expiry', value: batch.expiryDate + ' · ' + expiryBand(batch.expiryDate, source.asOf) },
    { label: 'Recall status', value: state + ' · Flag ' + (batch.recalled ? 'set' : 'unset') },
    { label: 'Recorded source', value: lot.match ? lot.match.supplier.name + ' · ' + lot.match.purchase.id :
      supplierFromReturn || 'Unavailable' },
    { label: 'Recorded receipt quantity in period', value: formatter(lot.match && inRange(lot.match.eventDay, filters) ? lot.match.quantity : null) },
    { label: 'Recorded current batch quantity', value: formatter(batchQty) },
    { label: 'Supported sold quantity', value: 'Unknown' },
    { label: 'Identifiable affected customers', value: 'Unavailable' },
    { label: 'Recorded resalable returns into this batch', value: formatter(sumKnown(destinationReturns)) },
    { label: 'Quarantined quantity attributable to this batch', value: 'Unknown' },
    { label: 'Recorded purchase return quantity', value: formatter(sumKnown(supplierReturned)) },
    { label: 'Unresolved batch quantity', value: 'Unknown' },
    { label: 'Quantity unit', value: item?.unit ?? 'Unavailable' },
    { label: 'Coverage', value: rows.filter(entry => entry.evidence === 'direct').length + ' direct · ' +
      rows.filter(entry => entry.evidence === 'audit').length + ' audit-supported · ' +
      rows.filter(entry => entry.evidence === 'unresolved').length + ' unresolved entries' }
  ];
  return { batchId, capturedAt: source.capturedAt, revision: source.revision, timeZone, filters: { ...filters }, summary,
    rows: rows.sort((a, b) => compareText(b.date ?? '', a.date ?? '') || compareText(a.group, b.group) ||
      compareText(a.reference, b.reference) || compareText(a.explanation, b.explanation)) };
}
export type BatchTraceReport = NonNullable<ReturnType<typeof projectBatchTrace>>;

function quantitiesAgree(left: number, right: number) {
  return Number.isFinite(left) && Number.isFinite(right) && Math.abs(left - right) <= 0.000000001;
}

function sumKnown(quantities: readonly (number | null)[]) {
  if (!quantities.length || quantities.some(value => value === null)) return null;
  const scale = 1_000_000;
  let total = 0n;
  for (const value of quantities) {
    if (value === null) return null;
    const units = Math.round(value * scale);
    if (!Number.isSafeInteger(units) || units / scale !== value) return null;
    total += BigInt(units);
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  const quantity = Number(total) / scale;
  return BigInt(Math.round(quantity * scale)) === total ? quantity : null;
}

function invoiceItems(invoice: Invoice, sale: SalesOrder | undefined) {
  return invoice.lines?.length ? invoice.lines : sale?.items ?? [];
}

export function projectBackwardTrace(source: TraceSource, query: string, filters: TraceFilters, user: UserLike | undefined) {
  const needle = normalized(query);
  if (!traceabilityAccess(user).customer || !needle || !validTraceRange(filters)) return [];
  const { data, timeZone } = source;
  const returns = deduplicate(data.salesReturns ?? []).rows;
  const dispositions = deduplicate(data.returnDispositions ?? []).rows;
  const results: TraceRow[] = [];
  const matchedInvoices = new Set<string>();
  const matches = (value: string | undefined) => Boolean(value && normalized(value).includes(needle));
  for (const invoice of deduplicate(data.invoices).rows) {
    if (invoice.orderType !== 'sales') continue;
    const sale = find(data.salesOrders, invoice.orderId);
    const customer = sale && find(data.customers, sale.customerId);
    const linkedReturns = returns.filter(entry => entry.invoiceId === invoice.id);
    if (!matches(invoice.id) && !matches(sale?.id) && !matches(customer?.id) && !matches(customer?.name) &&
        !linkedReturns.some(entry => matches(entry.id))) continue;
    matchedInvoices.add(invoice.id);
    const invoiceDay = day(invoice.date, timeZone);
    if (inRange(invoiceDay, filters)) {
      const lines = invoiceItems(invoice, sale);
      if (!lines.length) results.push(row('Sales invoice', invoice.id, 'unresolved',
        'Invoice or order lines unavailable. ' + originalBatchUnavailable, invoiceDay));
      lines.forEach((line, index) => {
        const item = find(data.inventory, line.itemId);
        results.push(row('Sales invoice line', invoice.id + ' / ' + (index + 1), 'unresolved',
          (item?.name ?? line.itemId) + ' · Customer ' + (customer?.name ?? 'unavailable') +
          (invoice.lines?.length ? '. Invoice line. ' : '. Sales order line only. ') +
          originalBatchUnavailable + ' Original supplier and receipt unavailable.', invoiceDay, finiteQuantity(line.quantity)));
      });
    }
    for (const returned of linkedReturns) {
      const returnedDay = day(returned.postedAt, timeZone);
      if (!inRange(returnedDay, filters)) continue;
      results.push(row('Sales return', returned.id, 'direct', 'Return links to invoice ' + invoice.id +
        '. ' + originalBatchUnavailable, returnedDay));
      returned.lines.forEach((line, index) => {
        const batch = line.batchId && find(data.batches, line.batchId);
        if (batch && batch.itemId === line.itemId && batch.warehouseId === line.warehouseId && line.resalableQuantity > 0) {
          results.push(row('Resalable return destination', returned.id + ' / ' + (index + 1), 'direct',
            'Restock destination ' + batch.batchNumber + ' (' + batch.id + '). ' + originalBatchUnavailable,
            returnedDay, finiteQuantity(line.resalableQuantity)));
        }
      });
      for (const q of dispositions.filter(entry => entry.returnId === returned.id && entry.invoiceId === invoice.id)) {
        const dispositionDay = day(q.postedAt, timeZone);
        if (!inRange(dispositionDay, filters)) continue;
        const line = exact(returned.lines.filter(entry => entry.lineIndex === q.lineIndex && entry.itemId === q.itemId &&
          entry.warehouseId === q.warehouseId));
        const part = line && dispositions.filter(entry => entry.returnId === q.returnId && entry.lineIndex === q.lineIndex &&
          entry.condition === q.condition).length === 1 &&
          exact(line.quarantine.filter(entry => entry.condition === q.condition && entry.quantity === q.quantity));
        results.push(row('Quarantine', q.id, part ? 'direct' : 'unresolved',
          q.condition + ' · Return ' + returned.id + ' · ' + originalBatchUnavailable, dispositionDay,
          part ? finiteQuantity(q.quantity) : null));
      }
    }
  }
  for (const sale of deduplicate(data.salesOrders).rows) {
    const customer = find(data.customers, sale.customerId);
    if ((!matches(sale.id) && !matches(customer?.id) && !matches(customer?.name)) ||
        data.invoices.some(invoice => invoice.orderType === 'sales' && invoice.orderId === sale.id)) continue;
    const saleDay = day(sale.date, timeZone);
    if (inRange(saleDay, filters)) results.push(row('Sales order without invoice', sale.id, 'unresolved',
      'No linked sales invoice. ' + originalBatchUnavailable, saleDay));
  }
  for (const returned of returns) {
    if (matchedInvoices.has(returned.invoiceId) || !matches(returned.id) && !matches(returned.invoiceId)) continue;
    const returnedDay = day(returned.postedAt, timeZone);
    if (inRange(returnedDay, filters)) results.push(row('Sales return', returned.id, 'unresolved',
      'Invoice ' + returned.invoiceId + ' is missing or ambiguous. ' + originalBatchUnavailable, returnedDay));
  }
  return results.sort((a, b) => compareText(b.date ?? '', a.date ?? '') || compareText(a.reference, b.reference));
}
