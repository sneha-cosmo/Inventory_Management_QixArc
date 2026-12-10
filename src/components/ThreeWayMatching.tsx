import { useMemo, useState } from 'react';
import { ArrowLeft, ClipboardCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { AuditLog, InventoryItem, Invoice, PurchaseOrder, Staff, Supplier } from '../types';
import {
  canReviewThreeWayMatch, canViewThreeWayMatch, comparePurchases, matchingReviews, matchMoney, matchStates,
  parseMatchTolerance, quotedPrice, recordMatchingReview, type MatchAudit, type ReviewOutcome, type ThreeWayMatch
} from '../rules/threeWayMatching';

interface Props {
  orders: readonly PurchaseOrder[];
  invoices: readonly Invoice[];
  suppliers: readonly Supplier[];
  inventory: readonly InventoryItem[];
  auditLogs: readonly AuditLog[];
  user?: Staff;
  onAudit?: MatchAudit;
  onBack: () => void;
  onOpenPurchase: (id: string) => void;
  initialInvoiceOrder?: string;
}

const empty: ThreeWayMatch[] = [];
const selectStyle = 'h-9 w-full rounded-lg border border-input bg-background px-2 text-sm';
const statusStyle = {
  Matched: 'bg-emerald-100 text-emerald-950',
  'Pending receipt': 'bg-blue-100 text-blue-950',
  'Pending supplier bill': 'bg-blue-100 text-blue-950',
  'Quantity mismatch': 'bg-rose-100 text-rose-950',
  'Price mismatch': 'bg-rose-100 text-rose-950',
  'Tax mismatch': 'bg-rose-100 text-rose-950',
  'Requires review': 'bg-amber-100 text-amber-950'
};

const explanation = {
  Matched: 'The closed PO, recorded receipts and linked bill lines agree within this session’s tolerance.',
  'Pending receipt': 'The PO is open. Partial receipts and billing still in progress are shown as pending.',
  'Pending supplier bill': 'There is recorded receipt evidence for the closed PO and no active linked purchase invoice.',
  'Quantity mismatch': 'Recorded quantities differ. Review the item-level evidence.',
  'Price mismatch': 'A billed price or taxable subtotal differs beyond tolerance.',
  'Tax mismatch': 'Recorded tax fields disagree within the bill. A PO tax baseline is unavailable.',
  'Requires review': 'A document relationship, quantity or amount could not be verified.'
};

function Status({ state }: { state: ThreeWayMatch['status'] }) {
  return <Badge className={statusStyle[state]}>{state}</Badge>;
}

function MatchDetails({ match, logs, user, onAudit, onOpenPurchase, showBills }: {
  match: ThreeWayMatch;
  logs: readonly AuditLog[];
  user?: Staff;
  onAudit?: MatchAudit;
  onOpenPurchase: Props['onOpenPurchase'];
  showBills: boolean;
}) {
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const history = matchingReviews(logs, match.key);
  const currentReview = history.find(entry => entry.evidence === match.evidence);
  const canReview = canReviewThreeWayMatch(user) && !!onAudit;

  function submit(outcome: ReviewOutcome) {
    if (!onAudit || !recordMatchingReview(match, outcome, reason, user, onAudit)) return;
    setReason('');
    setNotice(outcome + ' note recorded.');
  }

  return (
    <section aria-label="Match details">
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CardTitle className="break-all">{match.order?.id ?? match.key}</CardTitle>
            <Status state={match.status} />
          </div>
          <CardDescription>{explanation[match.status]}</CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          <div className="flex flex-wrap gap-2">
            {match.order && <Button variant="outline" type="button" onClick={() => onOpenPurchase(match.order!.id)}>Open purchase order</Button>}
            {currentReview && <Badge variant="outline">{currentReview.outcome}</Badge>}
          </div>
          {match.hasUnverifiedSupplier && <p className="text-sm text-amber-900">The supplier is inferred from the linked PO. The bill does not carry an independently verifiable supplier reference.</p>}
          {match.findings.length > 0 && (
            <ul className="list-disc space-y-1 rounded-lg bg-amber-50 p-4 pl-8 text-sm text-amber-950">
              {[...new Set(match.findings.map(finding => finding.message))].map(message => <li key={message}>{message}</li>)}
            </ul>
          )}
          {match.lines.length > 0 && (
            <div className="max-w-full overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Item</TableHead><TableHead>Ordered</TableHead><TableHead>Received</TableHead>
                    <TableHead>Billed</TableHead><TableHead>Unit prices</TableHead><TableHead>Line subtotals</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {match.lines.map(line => (
                    <TableRow key={line.itemId}>
                      <TableCell className="min-w-44 font-semibold">{line.label}</TableCell>
                      <TableCell>{line.ordered}</TableCell>
                      <TableCell>{line.received}<span className="block text-xs text-muted-foreground">Δ {line.receiptDifference} vs PO</span></TableCell>
                      <TableCell>{line.billed}<span className="block text-xs text-muted-foreground">Δ {line.billedDifference} vs receipts</span></TableCell>
                      <TableCell className="min-w-56 align-top">
                        <span className="block">PO {line.poUnitPrice}</span>
                        {line.billPrices.map((price, index) => <span key={price.invoiceId + '-' + index} className="block">
                          {price.invoiceId} {price.unitPrice} · Δ {matchMoney(price.difference)} {price.percentage && '(' + price.percentage + ')'}
                        </span>)}
                      </TableCell>
                      <TableCell className="min-w-56 align-top">
                        <span className="block">Ordered {matchMoney(line.poLineTotal)}</span>
                        <span className="block">Expected on billed qty {matchMoney(line.billExpectedSubtotal)}</span>
                        <span className="block">Recorded taxable {matchMoney(line.billRecordedSubtotal)}</span>
                        <span className="block">Δ {matchMoney(line.billSubtotalDifference)}</span>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
          <details className="rounded-xl border border-border p-3">
            <summary className="cursor-pointer font-semibold">Open goods receipts ({match.receipts.length})</summary>
            {match.receipts.length ? <ul className="mt-2 space-y-2 text-sm">
              {match.receipts.map(receipt => <li key={receipt.id} className="break-words">
                <span className="font-medium">{receipt.timestamp} · {receipt.id}</span><br />{receipt.details}
              </li>)}
            </ul> : <p className="mt-2 text-sm text-muted-foreground">No linked goods-receipt audit events.</p>}
          </details>
          <details className="rounded-xl border border-border p-3" open={showBills || undefined}>
            <summary className="cursor-pointer font-semibold">Open supplier bills ({match.invoices.length})</summary>
            {match.invoices.length ? <ul className="mt-2 space-y-2 text-sm">
              {match.invoices.map((invoice, index) => {
                const document = match.documents.find(entry => entry.invoice === invoice);
                return <li key={invoice.id + '-' + index} className="break-words">
                  <span className="font-medium">{invoice.id} · {invoice.date} · {invoice.status}</span>
                  {document && <p>Recorded line total {matchMoney(document.lineTotal)} · Unexplained balance {matchMoney(document.extraDifference)}</p>}
                  {!document && <p>Excluded from financial comparison. Check the document link.</p>}
                  {Array.isArray(invoice.lines) && invoice.lines.length > 0 && <ul className="border-l border-border px-3 text-xs text-muted-foreground">
                    {invoice.lines.map((line, index) => <li key={index}>
                      {typeof line?.itemId === 'string' ? line.itemId : 'Unknown item'} · Qty {typeof line?.quantity === 'number' ? line.quantity : 'Unavailable'} ·
                      Unit price {quotedPrice(line?.unitPrice)} · Taxable {quotedPrice(line?.taxableAmount)} · Line total {quotedPrice(line?.lineTotal)}
                    </li>)}
                  </ul>}
                </li>;
              })}
            </ul> : <p className="mt-2 text-sm text-muted-foreground">No active purchase invoice linked to this PO.</p>}
          </details>
          <section aria-label="Exception review" className="space-y-3 rounded-xl border border-border p-4">
            <h3 className="font-semibold">Exception review</h3>
            <p role="status" className="text-sm text-muted-foreground">{notice}</p>
            {canReview && match.status !== 'Matched' ? (
              <div className="space-y-3">
                <label htmlFor="three-way-review" className="block text-sm font-medium">Review reason</label>
                <textarea id="three-way-review" maxLength={300} value={reason} onChange={e => setReason(e.target.value)}
                  className="w-full rounded-lg border border-input bg-background p-2 text-sm" rows={3} />
                <div className="flex flex-wrap gap-2">
                  <Button type="button" disabled={!reason.trim()} onClick={() => submit('Reviewed')}>Mark reviewed</Button>
                  <Button type="button" variant="outline" disabled={!reason.trim()} onClick={() => submit('Resolved')}>Mark resolved</Button>
                </div>
              </div>
            ) : <p className="text-sm text-muted-foreground">{canReview ? 'The current evidence has no exception to mark.' : 'Review notes are read-only for your role.'}</p>}
            {history.length > 0 && <ul className="space-y-2 text-sm">
              {history.map(entry => <li key={entry.log.id} className="break-words">
                <span className="font-semibold">{entry.outcome}</span> · {entry.log.operatorName || 'Unknown operator'} · {entry.log.timestamp}
                {entry.evidence !== match.evidence && <span className="text-muted-foreground"> · Older evidence</span>}
                <p>{entry.reason}</p>
              </li>)}
            </ul>}
          </section>
        </CardContent>
      </Card>
    </section>
  );
}

export default function ThreeWayMatching({ orders, invoices, suppliers, inventory, auditLogs, user, onAudit, onBack, onOpenPurchase, initialInvoiceOrder }: Props) {
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All statuses');
  const [toleranceInput, setToleranceInput] = useState('0.01');
  const [selectedKey, setSelectedKey] = useState(initialInvoiceOrder);
  const canView = canViewThreeWayMatch(user);
  const tolerance = parseMatchTolerance(toleranceInput);
  const matches = useMemo(() => canView && tolerance !== undefined
    ? comparePurchases({ orders, invoices, suppliers, inventory, auditLogs, tolerance }) : empty,
  [orders, invoices, suppliers, inventory, auditLogs, tolerance, canView]);
  const selected = matches.find(match => match.key === selectedKey);
  const normalized = query.trim().toLowerCase();
  const filtered = matches.filter(match => (filter === 'All statuses' || filter === match.status) &&
    (!normalized || [match.key, match.supplierName, ...match.invoices.map(i => i.id)].some(value => value.toLowerCase().includes(normalized))));

  if (!canView) return <Button type="button" variant="outline" onClick={onBack}>Back to purchase orders</Button>;

  return (
    <section aria-label="Three-way matching workspace" className="space-y-5">
      <div className="inv-operation-bar">
        <Button type="button" variant="outline" onClick={onBack}><ArrowLeft aria-hidden="true" className="mr-2 size-4" />Back to purchase orders</Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2"><ClipboardCheck aria-hidden="true" className="size-5" />Three-Way Matching</CardTitle>
          <CardDescription>Compare ordered, received and billed amounts. Reviews leave the calculated status and source transactions intact.</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-3">
          {[['Documents to compare', matches.length], ['Matched', matches.filter(m => m.status === 'Matched').length],
            ['Pending or exception', matches.filter(m => m.status !== 'Matched').length]].map(([label, count]) => (
            <div key={label} className="rounded-xl bg-slate-50 p-4">
              <p className="text-sm text-muted-foreground">{label}</p><p className="text-2xl font-bold tabular-nums">{count}</p>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="space-y-1 text-sm font-medium"><span>Find purchase documents</span>
              <Input value={query} onChange={e => setQuery(e.target.value)} placeholder="PO, supplier or bill" />
            </label>
            <label className="space-y-1 text-sm font-medium"><span>Matching status</span>
              <select className={selectStyle} value={filter} onChange={e => setFilter(e.target.value)}>
                {['All statuses', ...matchStates].map(state => <option key={state}>{state}</option>)}
              </select>
            </label>
            <label className="space-y-1 text-sm font-medium"><span>Price and tax tolerance (₹)</span>
              <Input value={toleranceInput} onChange={e => setToleranceInput(e.target.value)} inputMode="decimal"
                aria-invalid={tolerance === undefined} />
            </label>
          </div>
          {tolerance === undefined && <p role="alert" className="text-sm text-rose-800">Enter a nonnegative rupee amount with up to six integer digits and two decimal places.</p>}
          <p className="text-xs text-muted-foreground">The app uses recorded purchase invoices where available. Supplier bill entry, independent PO tax and freight fields are not available in this workflow.</p>
          {tolerance !== undefined && (filtered.length ? <ul className="space-y-2">
            {filtered.map(match => (
              <li key={match.key} data-testid={'match-row-' + match.key}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
                <div className="min-w-0 break-words">
                  <p className="font-semibold">{match.order?.id ?? match.key}</p>
                  <p className="text-sm text-muted-foreground">{match.supplierName} · {match.invoices.length} linked bills</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Status state={match.status} />
                  <Button type="button" size="sm" variant={selectedKey === match.key ? 'default' : 'outline'}
                    aria-pressed={selectedKey === match.key} onClick={() => setSelectedKey(match.key)}>Inspect match</Button>
                </div>
              </li>
            ))}
          </ul> : <p className="py-4 text-sm text-muted-foreground">No purchase documents meet these filters.</p>)}
        </CardContent>
      </Card>
      {selected && <MatchDetails key={selected.key} match={selected} logs={auditLogs} user={user} showBills={initialInvoiceOrder === selected.key}
        onAudit={onAudit} onOpenPurchase={onOpenPurchase} />}
    </section>
  );
}
