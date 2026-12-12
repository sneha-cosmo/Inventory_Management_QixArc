import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Download, FileSearch, ShieldAlert } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import type { BackupSnapshot } from '../persistence/snapshot';
import type { Staff } from '../types';
import { Clock } from '../rules/clock';
import {
  createTraceSource, defaultTraceFilters, evidenceLabels, projectBackwardTrace, projectBatchTrace,
  recallStates, traceCandidates, traceabilityAccess, validTraceRange, type TraceFilters, type TraceRow, type TraceSource
} from '../rules/batchTraceability';
import {
  traceReportContext, traceReportCsv, traceReportPdf, traceReportTitle, traceRowCells, traceTableHead
} from '../utils/batchTraceabilityExport';

interface Props {
  getSnapshot: () => BackupSnapshot;
  user: Staff;
}

const badgeClasses = {
  direct: 'border-emerald-200 bg-emerald-50 text-emerald-800',
  audit: 'border-violet-200 bg-violet-50 text-violet-800',
  unresolved: 'border-amber-200 bg-amber-50 text-amber-900'
};

const selectClass = 'w-full min-w-0 rounded-md border border-input bg-background px-2 py-2 text-sm';
const expiryOptions = ['Expired', 'Critical', 'Near Expiry', 'Healthy', 'Unknown'];

function EvidenceBadge({ value }: { value: TraceRow['evidence'] }) {
  return <Badge variant="outline" className={badgeClasses[value]}>{evidenceLabels[value]}</Badge>;
}

function EvidenceTable({ rows, inspect }: { rows: TraceRow[]; inspect: (row: TraceRow) => void }) {
  if (!rows.length) return <p className="text-sm text-muted-foreground">No evidence in the selected range.</p>;
  return <div className="max-h-[36rem] overflow-auto rounded-lg border" tabIndex={0} aria-label="Traceability evidence table">
    <table className="w-full min-w-[46rem] text-left text-sm">
      <thead className="sticky top-0 z-10 bg-slate-50 text-slate-900">
        <tr>{traceTableHead.map(heading => <th key={heading} scope="col" className="p-2">{heading}</th>)}</tr>
      </thead>
      <tbody>{rows.map((entry, index) => {
        const cells = traceRowCells(entry);
        return <tr key={entry.group + entry.reference + index} className="border-t align-top">
          <td className="p-2 font-medium">{cells[0]}</td>
          <td className="p-2">
            <button type="button" className="break-all text-left text-blue-800 underline underline-offset-2"
              onClick={() => inspect(entry)}>{cells[1]}</button>
          </td>
          <td className="whitespace-nowrap p-2">{cells[2]}</td>
          <td className="p-2 tabular-nums">{cells[3]}</td>
          <td className="p-2"><EvidenceBadge value={entry.evidence} /></td>
          <td className="min-w-48 p-2">{cells[5]}</td>
        </tr>;
      })}</tbody>
    </table>
  </div>;
}

function linkedDocument(source: TraceSource, entry: TraceRow, customer: boolean) {
  const { data } = source;
  const lineRef = entry.reference.replace(/ \/ \d+$/, '');
  if (entry.group === 'Purchase order') {
    const po = data.purchaseOrders.find(value => value.id === entry.reference);
    return po && { title: 'Purchase order ' + po.id, fields: [
      ['Date', po.date], ['Status', po.status], ['Supplier', po.supplierId],
      ...po.items.map(value => [value.itemId, 'Ordered ' + value.quantity + ' · Cumulative received ' + (value.receivedQuantity ?? 'Unavailable')])
    ] };
  }
  if (['Receipt', 'Receipt lead', 'Recall history'].includes(entry.group)) {
    const event = source.audits.rows.find(value => value.id === entry.reference);
    return event && { title: event.action + ' ' + event.id, fields: [
      ['Timestamp', event.timestamp], [event.entityType, event.entityId], ['Recorded operator', event.operatorName ?? 'Unavailable'],
      ...(entry.group === 'Receipt' && entry.evidence === 'audit' ? [['Audit evidence', event.details]] : [])
    ] };
  }
  if (entry.group === 'Purchase return') {
    const returned = data.purchaseReturns?.find(value => value.id === entry.reference);
    return returned && { title: 'Purchase return ' + returned.id, fields: [
      ['Batch ID', returned.batchId], ['Warehouse', returned.warehouseId], ['PO', returned.purchaseOrderId], ['Receipt', returned.receiptAuditId]
    ] };
  }
  if (!customer) return undefined;
  if (entry.group.startsWith('Sales invoice')) {
    const invoice = data.invoices.find(value => value.id === lineRef && value.orderType === 'sales');
    return invoice && { title: 'Sales invoice ' + invoice.id, fields: [
      ['Sales order', invoice.orderId], ['Date', invoice.date], ['Status', invoice.status]
    ] };
  }
  if (['Sales return', 'Resalable return destination', 'Return lead'].includes(entry.group)) {
    const returned = data.salesReturns?.find(value => value.id === lineRef);
    return returned && { title: 'Sales return ' + returned.id, fields: [
      ['Invoice', returned.invoiceId], ['Quantity disposition', 'See the selected evidence row'], ['Date', returned.postedAt]
    ] };
  }
  return undefined;
}

function ReportBody({ getSnapshot, user }: Props) {
  const [filters, setFilters] = useState(defaultTraceFilters);
  const [batchId, selectBatch] = useState('');
  const [query, setQuery] = useState('');
  const [document, setDocument] = useState<{ row: TraceRow; staffId: string; source: TraceSource } | null>(null);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState('');
  const active = useRef<Staff | undefined>(user);
  useEffect(() => { active.current = user; return () => { active.current = undefined; }; }, [user]);

  const access = traceabilityAccess(user);
  const timeZone = Clock.getBusinessTimezone();
  const source = useMemo(() => createTraceSource(getSnapshot(), timeZone), [getSnapshot, timeZone]);
  const candidates = useMemo(() => traceCandidates(source, filters), [source, filters]);
  const selected = candidates.find(candidate => candidate.id === batchId && candidate.selectable);
  const report = useMemo(() => selected ? projectBatchTrace(source, selected.id, filters, user) : null,
    [source, selected, filters, user]);
  const backward = useMemo(() => projectBackwardTrace(source, query, filters, user), [source, query, filters, user]);
  const viewed = document?.staffId === user.id && document.source === source ? document.row : undefined;
  const currentDocument = viewed && linkedDocument(source, viewed, access.customer);
  const inspect = (row: TraceRow) => setDocument({ row, staffId: user.id, source });
  const set = (key: keyof TraceFilters, value: string) => setFilters(previous => ({ ...previous, [key]: value }));

  async function download(format: 'csv' | 'pdf') {
    if (!report || exportBusy || !traceabilityAccess(active.current).report) return;
    setExportBusy(true);
    setExportError('');
    try {
      const blob = format === 'csv' ? new Blob(['\uFEFF', traceReportCsv(report)], { type: 'text/csv;charset=utf-8' }) :
        await traceReportPdf(report);
      const current = traceabilityAccess(active.current);
      if (active.current?.id !== user.id || !current.report || access.customer && !current.customer) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = window.document.createElement('a');
        link.href = url;
        link.download = 'invpredict-recall-' + report.batchId.replace(/[^a-zA-Z0-9_-]+/g, '-') + '.' + format;
        window.document.body.append(link);
        link.click();
        link.remove();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      setExportError('The report could not be downloaded. Try again.');
    } finally {
      setExportBusy(false);
    }
  }

  return <CardContent className="min-w-0 space-y-5">
    <fieldset className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <legend className="mb-2 font-semibold">Find batch candidates</legend>
      <label className="space-y-1 text-sm">Batch, product, SKU or supported supplier
        <Input value={filters.query} onChange={e => set('query', e.target.value)} placeholder="Search batch records" />
      </label>
      <label className="space-y-1 text-sm">Recorded warehouse
        <select className={selectClass} value={filters.warehouse} onChange={e => set('warehouse', e.target.value)}>
          <option value="">All warehouses</option>{source.data.warehouses.map(w => <option value={w.id} key={w.id}>{w.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">Expiry status
        <select className={selectClass} value={filters.expiry} onChange={e => set('expiry', e.target.value)}>
          <option value="">All expiry states</option>{expiryOptions.map(value => <option key={value}>{value}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">Recall flag
        <select className={selectClass} value={filters.recall} onChange={e => set('recall', e.target.value)}>
          <option value="">Any flag</option><option value="recalled">Recalled</option><option value="unflagged">Flag unset</option>
        </select>
      </label>
      <label className="space-y-1 text-sm">Events from<Input type="date" value={filters.from} onChange={e => set('from', e.target.value)} /></label>
      <label className="space-y-1 text-sm">Events through<Input type="date" value={filters.to} onChange={e => set('to', e.target.value)} /></label>
    </fieldset>
    {!validTraceRange(filters) && <p role="alert" className="text-sm text-red-800">Enter a valid event date range.</p>}
    <p className="text-sm text-muted-foreground" aria-live="polite">{candidates.length} batch candidates</p>
    <div className="max-h-72 overflow-auto rounded-lg border" tabIndex={0} aria-label="Batch candidates table">
      <table className="w-full min-w-[42rem] text-left text-sm">
        <thead className="sticky top-0 bg-slate-50"><tr>
          {['Batch / internal ID', 'Product / SKU', 'Recorded warehouse', 'Stored batch date', 'Expiry', 'Recall flag'].map(text =>
            <th key={text} scope="col" className="p-2">{text}</th>)}
        </tr></thead>
        <tbody>{candidates.map((candidate, index) => <tr className="border-t" key={candidate.id + index}>
          <td className="p-2">
            <Button size="sm" variant={batchId === candidate.id ? 'default' : 'outline'} aria-pressed={batchId === candidate.id}
              disabled={!candidate.selectable} onClick={() => { selectBatch(candidate.id); setExportError(''); }}>
              {candidate.lot} · {candidate.id}
            </Button>
            {!candidate.selectable && <p className="text-xs text-amber-900">Conflicting internal ID</p>}
          </td>
          <td className="p-2">{candidate.item} · {candidate.sku}</td><td className="p-2">{candidate.warehouse}</td>
          <td className="p-2">{candidate.batchDate || 'Unavailable'}</td>
          <td className="p-2">{candidate.expiryDate || 'Unavailable'} · {candidate.expiry}</td>
          <td className="p-2">{candidate.recalled ? 'Set' : 'Unset'}</td>
        </tr>)}</tbody>
      </table>
    </div>
    {report ? <section className="min-w-0 space-y-4" aria-label="Recall investigation report">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-lg font-semibold">Recall investigation report</h3>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={exportBusy} onClick={() => void download('csv')}><Download className="size-4" /> Export CSV</Button>
          <Button size="sm" disabled={exportBusy} onClick={() => void download('pdf')}><Download className="size-4" /> Export PDF</Button>
        </div>
      </div>
      {exportError && <p role="alert" className="text-sm text-red-900">{exportError}</p>}
      <dl className="grid grid-cols-1 gap-2 rounded-lg bg-indigo-50 p-3 text-sm sm:grid-cols-2 xl:grid-cols-3">
        {[...report.summary, ...traceReportContext(report)].map(entry => <div className="min-w-0 rounded-md bg-white p-2" key={entry.label}>
          <dt className="text-xs font-medium text-slate-600">{entry.label}</dt>
          <dd className="break-words">{entry.value}</dd>
        </div>)}
      </dl>
      <p className="text-xs text-muted-foreground">
        Case states {recallStates[1]}, {recallStates[3]}, {recallStates[4]} and {recallStates[5]} require case records. This report derives status from the batch flag and audit history.
      </p>
      <section className="space-y-2" aria-label="Forward traceability">
        <h4 className="font-semibold">Forward traceability and recorded movements</h4>
        <EvidenceTable rows={report.rows.filter(row => row.group !== 'Traceability gap')} inspect={inspect} />
      </section>
      <section className="space-y-2 rounded-lg border border-amber-200 bg-amber-50 p-3" aria-label="Traceability gaps">
        <h4 className="flex items-center gap-2 font-semibold text-amber-950"><ShieldAlert className="size-4" /> Traceability gaps</h4>
        <ul className="list-disc space-y-1 pl-5 text-sm text-amber-950">{report.rows.filter(row => row.group === 'Traceability gap').map((row, index) =>
          <li key={row.reference + index}>{row.explanation}</li>)}</ul>
      </section>
    </section> : <p className="text-sm text-muted-foreground">Select a batch by its internal ID to open the recall report.</p>}
    <section className="space-y-2" aria-label="Backward traceability">
      <h3 className="text-lg font-semibold">Backward traceability</h3>
      {access.customer ? <>
        <label className="block max-w-lg text-sm">Invoice, sales return or customer
          <Input value={query} onChange={event => setQuery(event.target.value)} placeholder="Search by reference or customer name" />
        </label>
        {query.trim() && <EvidenceTable rows={backward} inspect={inspect} />}
      </> : <p className="text-sm text-muted-foreground">Customer and sales document details require financial and customer or audit access.</p>}
    </section>
    <Dialog open={!!viewed} onOpenChange={open => { if (!open) setDocument(null); }}>
      {viewed && <DialogContent className="max-h-[85vh] max-w-xl overflow-auto">
        <DialogHeader><DialogTitle>{currentDocument?.title ?? viewed.group}</DialogTitle></DialogHeader>
        <EvidenceBadge value={viewed.evidence} />
        <p className="break-words text-sm">{viewed.explanation}</p>
        <dl className="space-y-2 text-sm">
          <div><dt className="font-medium">Reference</dt><dd className="break-all">{viewed.reference}</dd></div>
          {currentDocument?.fields.map(([label, value], index) => <div key={label + index}>
            <dt className="font-medium">{label}</dt><dd className="break-words">{value}</dd>
          </div>)}
        </dl>
      </DialogContent>}
    </Dialog>
  </CardContent>;
}

export default function BatchTraceabilityPanel(props: Props) {
  const [open, setOpen] = useState(false);
  if (!traceabilityAccess(props.user).report) return null;
  return <Card className="min-w-0 border-indigo-100 shadow-sm">
    <CardHeader>
      <CardTitle>
        <button type="button" className="flex w-full items-center gap-2 text-left text-lg font-semibold text-slate-950"
          aria-expanded={open} onClick={() => setOpen(!open)}>
          <FileSearch className="size-5 shrink-0 text-blue-600" /> {traceReportTitle} <ChevronDown className="ml-auto size-4 shrink-0" />
        </button>
      </CardTitle>
    </CardHeader>
    {open && <ReportBody key={props.user.id} {...props} />}
  </Card>;
}
