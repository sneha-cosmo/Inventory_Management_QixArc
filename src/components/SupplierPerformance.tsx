import { useMemo, useState } from 'react';
import { ArrowLeft, BarChart3, ClipboardCheck, Truck, Users } from 'lucide-react';
import { CartesianGrid, Line, LineChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AuditLog, InventoryItem, Invoice, PurchaseOrder, Staff, Supplier } from '../types';
import { Clock } from '../rules/clock';
import { matchMoney } from '../rules/threeWayMatching';
import {
  buildSupplierPerformance, canViewSupplierPerformance, supplierMetricKeys, supplierPerformanceRules,
  type SupplierOrderEvidence, type SupplierPerformanceRow
} from '../rules/supplierPerformance';

interface Props {
  suppliers: Supplier[];
  orders: PurchaseOrder[];
  invoices: Invoice[];
  inventory: InventoryItem[];
  auditLogs: AuditLog[];
  now: Date;
  user?: Staff;
  onBack: () => void;
  onOpenOrder: (id: string) => void;
  onOpenInvoices: (id: string) => void;
  onOpenSupplier?: (id: string) => void;
}

const labels = {
  delivery: 'Delivery reliability', quantity: 'Quantity accuracy',
  price: 'Price consistency', completion: 'Order completion'
};
const scoreFormat = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const percent = (value: number | null) => value === null ? 'Unavailable' : scoreFormat.format(value) + '%';
const scoreText = (score: number | null) => score === null ? 'Insufficient data' : scoreFormat.format(score) + ' / 100';
const pageSize = 10;

function Metric({ row, name }: { row: SupplierPerformanceRow; name: keyof typeof labels }) {
  const entry = row.metrics[name];
  return <div>
    <p className="font-semibold">{name === 'delivery' && entry.value === null ? 'Insufficient delivery-date data' : percent(entry.value)}</p>
    <p className="text-xs text-slate-600">{entry.samples} / {entry.eligible} orders with evidence</p>
  </div>;
}

function OrderDetails({ evidence, inventory, onOpenOrder, onOpenInvoices }: {
  evidence: SupplierOrderEvidence;
  inventory: ReadonlyMap<string, string>;
  onOpenOrder: Props['onOpenOrder'];
  onOpenInvoices: Props['onOpenInvoices'];
}) {
  const { order, expected, actual, quantities, receipts, comparison } = evidence;
  return <details className="rounded-xl border border-border p-3">
    <summary className="cursor-pointer break-words text-sm font-semibold">
      {order.id} · {evidence.placed} · {order.status.replaceAll('_', ' ')}
    </summary>
    <div className="mt-3 space-y-3 text-sm">
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => onOpenOrder(order.id)}>Open purchase order</Button>
        {!!comparison?.invoices.length && <Button size="sm" variant="outline" onClick={() => onOpenInvoices(order.id)}>Open linked purchase invoices</Button>}
      </div>
      <p>Expected delivery {expected ?? 'Unavailable'} · Recorded completion {actual ?? 'Unavailable'}
        {evidence.delivery === null ? '' : evidence.delivery ? ' · On time' : ' · Late'}
        {evidence.overdueOpen && ' · Open past its expected date'}</p>
      <div>
        <p className="font-semibold">Ordered and received</p>
        <ul className="mt-1 space-y-1">
          {quantities.map((line, index) => <li key={line.itemId + index} className="break-words">
            {inventory.get(line.itemId) ?? (line.itemId || 'Unknown item')} · ordered {line.ordered ?? 'Unavailable'} · received {line.received ?? 'Unavailable'}
            {' · '}{!evidence.closed && line.status === 'Short' ? 'Open partial receipt' : line.status}
          </li>)}
        </ul>
        {!quantities.length && <p>No recorded lines.</p>}
      </div>
      <div>
        <p className="font-semibold">Receipt history</p>
        {receipts.length ? <ul className="mt-1 space-y-1">
          {receipts.map(receipt => <li key={receipt.audit.id} className="break-words">{receipt.day} · {receipt.audit.details}</li>)}
        </ul> : <p>No dated Goods Receipt audit events.</p>}
      </div>
      <div>
        <p className="font-semibold">Unit price comparison</p>
        {evidence.price === null && <p>{evidence.priceUnitIssue === 'missing'
          ? 'Price evidence unavailable. The linked item or an invoice line is missing a supported unit code.'
          : evidence.priceUnitIssue === 'incompatible'
            ? 'Price evidence unavailable. Invoice unit codes differ from the linked item unit.'
            : 'Insufficient comparable billed quantities or price evidence.'}</p>}
        {evidence.price !== null && comparison?.lines.map(line => <div key={line.itemId} className="mt-2 break-words">
          {line.label} · PO {line.poUnitPrice} · received {line.received} · billed {line.billed}
          {line.billPrices.map((price, index) => <p key={index} className="text-slate-600">
            {price.invoiceId} · billed {price.unitPrice} · difference {matchMoney(price.difference)}
          </p>)}
        </div>)}
        {comparison?.hasUnverifiedSupplier && <p className="mt-2 text-amber-900">The linked PO identifies the supplier. The invoice has no independent supplier reference.</p>}
      </div>
    </div>
  </details>;
}

function SupplierDetails({ row, props }: { row: SupplierPerformanceRow; props: Props }) {
  const [page, setPage] = useState(0);
  const pages = Math.max(1, Math.ceil(row.orders.length / pageSize));
  const current = Math.min(page, pages - 1);
  const inventory = useMemo(() => new Map(props.inventory.map(item => [item.id, item.name])), [props.inventory]);
  const trend = row.trend.filter(point => point.score !== null);
  return <Card className="min-w-0" aria-labelledby="supplier-scorecard-details">
    <CardHeader>
      <CardTitle id="supplier-scorecard-details">{row.supplier.name}</CardTitle>
      <CardDescription>Overall score {scoreText(row.score)} · {row.completedOrders} completed orders · {row.receiptCount} receipt events</CardDescription>
    </CardHeader>
    <CardContent className="space-y-5">
      <details className="rounded-xl border border-border p-3">
        <summary className="cursor-pointer text-sm font-semibold">Supplier record</summary>
        <p className="mt-2 break-words text-sm">{[row.supplier.contact, row.supplier.email, row.supplier.gstin].filter(value => typeof value === 'string' && value).join(' · ') || 'No contact or tax details recorded.'}</p>
        {props.onOpenSupplier && <Button size="sm" variant="outline" className="mt-2" onClick={() => props.onOpenSupplier?.(row.supplier.id)}>Open existing supplier register</Button>}
      </details>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {supplierMetricKeys.map(name => <div key={name} className="rounded-xl bg-slate-50 p-3 text-sm">
          <p className="text-xs text-slate-600">{labels[name]} · {supplierPerformanceRules.weights[name]}% weight</p>
          <Metric row={row} name={name} />
        </div>)}
      </div>
      <p className="text-sm text-slate-600">Price consistency requires matching explicit unit codes on the linked item and every billed line. Missing evidence reduces coverage without counting as poor performance.</p>
      <section aria-label="Performance trend" className="min-w-0 space-y-2">
        <h3 className="font-semibold">Performance by PO month</h3>
        {trend.length >= 2 ? <>
          <div className="h-48 min-w-0" aria-hidden="true">
            <ResponsiveContainer width="100%" height="100%" minWidth={1}>
              <LineChart data={row.trend}><CartesianGrid strokeDasharray="3 3" /><XAxis dataKey="month" />
                <YAxis domain={[0, 100]} width={34} /><Line dataKey="score" stroke="#2563eb" strokeWidth={2} connectNulls={false} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </> : <p className="text-sm text-slate-600">At least two PO months with sufficient evidence are needed for a comparable trend.</p>}
        {!!row.trend.length && <>
          <p className="text-xs text-slate-600">Months without enough evidence appear as gaps.</p>
          <ul className="flex flex-wrap gap-2 text-xs" aria-label="Monthly evidence">
            {row.trend.map(point => <li key={point.month} className="rounded bg-blue-50 px-2 py-1">{point.month} · {scoreText(point.score)}</li>)}
          </ul>
        </>}
      </section>
      <section aria-label="Historical purchase orders" className="space-y-2">
        <h3 className="font-semibold">Purchase orders and supporting records</h3>
        {row.orders.slice(current * pageSize, (current + 1) * pageSize).map(evidence =>
          <OrderDetails key={evidence.order.id} evidence={evidence} inventory={inventory} onOpenOrder={props.onOpenOrder} onOpenInvoices={props.onOpenInvoices} />)}
        {!row.orders.length && <p className="text-sm text-slate-600">No eligible purchase orders were recorded in this range.</p>}
        {pages > 1 && <div className="flex items-center gap-3 text-sm">
          <Button size="sm" variant="outline" disabled={current === 0} onClick={() => setPage(current - 1)}>Previous orders</Button>
          <span>{current + 1} of {pages}</span>
          <Button size="sm" variant="outline" disabled={current + 1 >= pages} onClick={() => setPage(current + 1)}>Next orders</Button>
        </div>}
      </section>
    </CardContent>
  </Card>;
}

export default function SupplierPerformance(props: Props) {
  if (!canViewSupplierPerformance(props.user)) return null;
  return <Scorecard {...props} />;
}

function Scorecard(props: Props) {
  const { now, suppliers, orders, invoices, inventory, auditLogs } = props;
  const today = Clock.formatDate(now);
  const [period, setPeriod] = useState(() => ({ start: Clock.offsetDaysString(-364, today), end: today }));
  const [query, setQuery] = useState('');
  const [selected, setSelected] = useState<string>();
  const result = useMemo(() => buildSupplierPerformance({ suppliers, orders, invoices, inventory, auditLogs, now, period }),
    [suppliers, orders, invoices, inventory, auditLogs, now, period]);
  const scored = result.rows.filter(row => row.score !== null);
  const average = scored.length ? scored.reduce((sum, row) => sum + row.score!, 0) / scored.length : null;
  const rows = result.rows.filter(row => row.supplier.name?.toLowerCase().includes(query.trim().toLowerCase()))
    .sort((a, b) => (a.supplier.name || a.supplier.id).localeCompare(b.supplier.name || b.supplier.id));
  const selectedRow = result.rows.find(row => row.supplier.id === selected);

  return <section aria-label="Supplier performance scorecard" className="min-w-0 space-y-5">
    <div className="inv-operation-bar flex-wrap gap-3">
      <Button variant="outline" onClick={props.onBack}><ArrowLeft aria-hidden="true" className="mr-2 size-4" />Back to purchase orders</Button>
    </div>
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><Truck className="size-5 text-blue-700" aria-hidden="true" />Supplier Performance</CardTitle>
        <CardDescription>Compare suppliers using recorded purchase, receipt and linked invoice evidence.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-end gap-3">
          <label className="space-y-1 text-sm font-medium"><span>From date</span><Input type="date" value={period.start}
            max={period.end || today} onChange={event => setPeriod({ ...period, start: event.target.value })} /></label>
          <label className="space-y-1 text-sm font-medium"><span>To date</span><Input type="date" value={period.end}
            min={period.start} max={today} onChange={event => setPeriod({ ...period, end: event.target.value })} /></label>
          {[90, 365].map(days => {
            const start = Clock.offsetDaysString(1 - days, today);
            const active = period.start === start && period.end === today;
            return <Button key={days} size="sm" variant={active ? 'default' : 'outline'} aria-pressed={active}
              onClick={() => setPeriod({ start, end: today })}>{days} days</Button>;
          })}
        </div>
        <p className="text-sm text-slate-600">Dates filter when POs were placed. Outcomes reflect records available through today.</p>
        {!result.validRange && <p role="alert" className="text-sm text-red-700">Choose a valid date range ending on or before today.</p>}
      </CardContent>
    </Card>
    {result.validRange && <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        {[
          { label: 'Suppliers evaluated', value: result.rows.length, icon: Users },
          { label: 'Sufficient history', value: scored.length, icon: ClipboardCheck },
          { label: 'Insufficient data', value: result.rows.length - scored.length, icon: BarChart3 },
          { label: 'Average available score', value: scoreText(average), icon: BarChart3 },
          { label: 'Require attention', value: result.rows.filter(row => row.needsAttention).length, icon: Truck }
        ].map(({ label, value, icon: Icon }) => <Card key={label} className="min-w-0">
          <CardContent className="space-y-1 p-4"><Icon className="size-4 text-blue-700" aria-hidden="true" />
            <p className="text-xs text-slate-600">{label}</p><p className="break-words font-bold">{value}</p>
          </CardContent>
        </Card>)}
      </div>
      <Card className="min-w-0">
        <CardHeader><CardTitle className="text-base">Supplier comparison</CardTitle>
          <CardDescription>Each scored component requires at least {supplierPerformanceRules.minimumOrders} orders with evidence. An overall score also requires evidence for at least half of the eligible orders in each component.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <label className="block max-w-sm space-y-1 text-sm font-medium"><span>Search suppliers</span>
            <Input value={query} onChange={event => setQuery(event.target.value)} /></label>
          {rows.length ? <>
            <div className="hidden min-w-0 md:block">
              <Table>
                <TableHeader><TableRow><TableHead>Supplier</TableHead><TableHead>Overall</TableHead>
                  {supplierMetricKeys.map(name => <TableHead key={name}>{labels[name]}</TableHead>)}
                  <TableHead>Completed</TableHead><TableHead>Receipts</TableHead></TableRow></TableHeader>
                <TableBody>{rows.map(row => <TableRow key={row.supplier.id}>
                  <TableCell><Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={() => setSelected(row.supplier.id)}>{row.supplier.name || row.supplier.id}</Button>
                    {row.needsAttention && <Badge variant="outline" className="block w-fit text-amber-900">Needs attention</Badge>}</TableCell>
                  <TableCell>{scoreText(row.score)}</TableCell>
                  {supplierMetricKeys.map(name => <TableCell key={name}><Metric row={row} name={name} /></TableCell>)}
                  <TableCell>{row.completedOrders}</TableCell><TableCell>{row.receiptCount}</TableCell>
                </TableRow>)}</TableBody>
              </Table>
            </div>
            <ul className="space-y-2 md:hidden">{rows.map(row => <li key={row.supplier.id} className="rounded-xl border border-border p-3">
              <Button variant="link" className="h-auto whitespace-normal p-0 text-left" onClick={() => setSelected(row.supplier.id)}>{row.supplier.name || row.supplier.id}</Button>
              <p className="text-sm">{scoreText(row.score)} · {row.completedOrders} completed · {row.receiptCount} receipts</p>
              {row.needsAttention && <Badge variant="outline" className="text-amber-900">Needs attention</Badge>}
              <div className="mt-2 grid grid-cols-2 gap-2 text-xs">{supplierMetricKeys.map(name => <div key={name}><p>{labels[name]}</p><Metric row={row} name={name} /></div>)}</div>
            </li>)}</ul>
          </> : <p className="text-sm text-slate-600">{query.trim() ? 'No matching suppliers.' : 'No suppliers are recorded.'}</p>}
        </CardContent>
      </Card>
      {selectedRow && <SupplierDetails key={selectedRow.supplier.id} row={selectedRow} props={props} />}
    </>}
  </section>;
}
