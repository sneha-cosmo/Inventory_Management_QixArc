import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { ApprovalValue } from '../../rules/approvalWorkflow';
import {
  previewCustomerRefund, previewSalesReturn, projectCustomerReturnBalances, projectSalesReturnBalance, salesReturnData
} from './salesReturns';
import {
  quarantineConditions, type CustomerRefund, type CustomerRefundDraft, type CustomerRefundEvidence,
  type QuarantineCondition, type ReturnDisposition, type SalesReturnData, type SalesReturnDraft,
  type SalesReturnEvidence, type SalesReturnLine
} from './salesReturnTypes';

type PanelData = Parameters<typeof salesReturnData>[0];
export type SalesReturnApprovalDraft =
  | { kind: 'sales-return'; payload: SalesReturnEvidence }
  | { kind: 'customer-refund'; payload: CustomerRefundEvidence };

export interface SalesReturnsPanelProps {
  data: PanelData;
  requestDraft(draft: { kind: SalesReturnApprovalDraft['kind']; payload: ApprovalValue }): Promise<unknown>;
  canCreateReturn: boolean;
  canCreateRefund: boolean;
}

export function salesMoney(paise: number) {
  const amount = BigInt(paise);
  return '₹' + (amount / 100n).toLocaleString('en-IN') + '.' + String(amount % 100n).padStart(2, '0');
}

type EditingLine = { warehouseId: string; batchId: string; resalable: string } & Record<QuarantineCondition, string>;
const emptyLine: EditingLine = { warehouseId: '', batchId: '', resalable: '', faulty: '', damaged: '', expired: '', unsellable: '' };
const field = 'w-full rounded-md border border-input px-3 py-2 text-sm';

function ReturnLineEditor({ index, label, sold, row, data, itemId, onUpdate }: {
  index: number; label: string; sold: number; row: EditingLine; data: SalesReturnData; itemId: string;
  onUpdate(next: EditingLine): void;
}) {
  return <fieldset className="space-y-2 rounded border p-3">
    <legend className="px-1 text-sm font-medium">Line {index + 1} · {label} · Invoiced {sold}</legend>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <label className="space-y-1 text-sm">
        <span>Return warehouse</span>
        <select className={field} value={row.warehouseId} onChange={event => onUpdate({ ...row, warehouseId: event.target.value, batchId: '' })}>
          <option value="">Select destination</option>
          {data.warehouses.map(warehouse => <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>)}
        </select>
      </label>
      <label className="space-y-1 text-sm">
        <span>Verified batch for resalable units</span>
        <select className={field} value={row.batchId} onChange={event => onUpdate({ ...row, batchId: event.target.value })}>
          <option value="">No batch chosen</option>
          {data.batches.filter(batch => batch.itemId === itemId && batch.warehouseId === row.warehouseId)
            .map(batch => <option key={batch.id} value={batch.id}>{batch.batchNumber} · Expires {batch.expiryDate}</option>)}
        </select>
      </label>
    </div>
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
      {(['resalable', ...quarantineConditions] as const).map(condition => (
        <label key={condition} className="space-y-1 text-sm">
          <span className="capitalize">{condition}</span>
          <input className={field} type="number" min="0" step="0.000001"
            value={row[condition]} onChange={event => onUpdate({ ...row, [condition]: event.target.value })} />
        </label>
      ))}
    </div>
  </fieldset>;
}

function RefundLedger({ records }: { records: CustomerRefund[] }) {
  if (!records.length) return null;
  return <div>
    <h3 className="text-sm font-medium">Recorded refund settlements</h3>
    <ul className="mt-1 space-y-1 text-sm">
      {records.map(record => <li key={record.id}>{record.creditNoteId} · {salesMoney(record.amountPaise)} · {record.reference}</li>)}
    </ul>
  </div>;
}

function BalancePreview({ data, invoiceId }: { data: SalesReturnData; invoiceId: string }) {
  if (!invoiceId) return null;
  try {
    const invoice = projectSalesReturnBalance(data, invoiceId);
    const customer = projectCustomerReturnBalances(data, invoice.customerId);
    return <dl className="grid grid-cols-2 gap-2 rounded border p-3 text-sm">
      <dt>Invoice outstanding</dt><dd>{salesMoney(invoice.outstandingPaise)}</dd>
      <dt>Invoice refundable surplus</dt><dd>{salesMoney(invoice.refundablePaise)}</dd>
      <dt>Customer outstanding across invoices</dt><dd>{salesMoney(customer.outstandingPaise)}</dd>
      <dt>Customer refundable surplus</dt><dd>{salesMoney(customer.refundablePaise)}</dd>
    </dl>;
  } catch (error) {
    return <p className="text-sm text-muted-foreground">{describeError(error)}</p>;
  }
}

function enteredPaise(value: string) {
  if (!/^\d{1,14}(\.\d{1,2})?$/.test(value)) return 0;
  const [whole, fraction = ''] = value.split('.');
  const amount = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0'));
  return amount > BigInt(Number.MAX_SAFE_INTEGER) ? 0 : Number(amount);
}

function describeError(error: unknown) {
  return error instanceof Error ? error.message : 'The return evidence could not be checked.';
}

function gatherLines(rows: Record<number, EditingLine>, invoiceLines: { itemId: string }[]): SalesReturnLine[] {
  return Object.entries(rows).flatMap(([key, row]) => {
    const lineIndex = Number(key);
    const quarantine = quarantineConditions.map(condition => ({ condition, quantity: Number(row[condition] || 0) }))
      .filter(part => part.quantity !== 0);
    const resalableQuantity = Number(row.resalable || 0);
    if (!invoiceLines[lineIndex] || (!resalableQuantity && !quarantine.length)) return [];
    // Each input has six decimal places. Avoid composing a floating-point quantity with extra decimal digits.
    const quantities = [resalableQuantity, ...quarantine.map(part => part.quantity)];
    const units = quantities.map(quantity => Math.round(quantity * 1_000_000));
    const quantity = units.reduce((sum, value) => sum + value, 0) / 1_000_000;
    return [{ lineIndex, itemId: invoiceLines[lineIndex].itemId, warehouseId: row.warehouseId, quantity, resalableQuantity,
      ...(row.batchId ? { batchId: row.batchId } : {}), quarantine }];
  });
}

const initialRefund: CustomerRefundDraft = { creditNoteId: '', amountPaise: 0, method: 'cash', reference: '' };

export function SalesReturnsPanel({ data: source, requestDraft, canCreateReturn, canCreateRefund }: SalesReturnsPanelProps) {
  const data = salesReturnData(source);
  const invoices = data.invoices.filter(invoice => invoice.orderType === 'sales' && invoice.status !== 'draft' && invoice.status !== 'void' &&
    data.salesOrders.some(order => invoice.orderId === order.id && (order.status === 'shipped' || order.status === 'delivered')));
  const [invoiceId, setInvoiceId] = useState('');
  const [reason, setReason] = useState('');
  const [rows, setRows] = useState<Record<number, EditingLine>>({});
  const [refund, setRefund] = useState(initialRefund);
  const [refundText, setRefundText] = useState('');
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean }>();
  const [busy, setBusy] = useState(false);
  const invoice = invoices.find(row => row.id === invoiceId);
  const notes = data.creditNotes.filter(row => row.invoiceId === invoiceId);
  const selectedRefundNote = notes.find(note => note.id === refund.creditNoteId);
  const draft: SalesReturnDraft = { invoiceId, reason, lines: gatherLines(rows, invoice?.lines ?? []) };
  let estimatedPaise: number | undefined;
  let previewError: string | undefined;
  if (draft.lines.length && reason.trim()) {
    try {
      estimatedPaise = previewSalesReturn(data, draft).total.totalPaise;
    } catch (error) {
      previewError = describeError(error);
    }
  }

  async function submit(makeDraft: () => SalesReturnApprovalDraft) {
    if (busy) return;
    setBusy(true);
    setMessage(undefined);
    try {
      const next = makeDraft();
      await requestDraft({ kind: next.kind, payload: next.payload as unknown as ApprovalValue });
      setMessage({ text: 'Approval draft saved. A separate review and posting step is required.', error: false });
    } catch (error) {
      setMessage({ text: describeError(error), error: true });
    } finally {
      setBusy(false);
    }
  }

  return <Card>
    <CardHeader><CardTitle>Sales returns and credit notes</CardTitle></CardHeader>
    <CardContent className="space-y-5">
      <label className="block space-y-1 text-sm">
        <span>Original sales invoice</span>
        <select className={field} value={invoiceId} onChange={event => {
          setInvoiceId(event.target.value); setRows({}); setReason(''); setRefund(initialRefund); setVerified(false); setRefundText(''); setMessage(undefined);
        }}>
          <option value="">Select invoice</option>
          {invoices.map(record => <option key={record.id} value={record.id}>{record.id}</option>)}
        </select>
      </label>
      <BalancePreview data={data} invoiceId={invoiceId} />
      {invoice && !invoice.lines?.length && <p className="text-sm">Recorded invoice lines and tax evidence are required for a credit note.</p>}
      {Boolean(invoice?.lines?.length) && canCreateReturn && <section aria-label="Prepare sales return" className="space-y-3">
        <p className="text-sm text-muted-foreground">Enter only quantities physically received. Faulty, damaged, expired and unsellable units enter quarantine.</p>
        {invoice?.lines?.map((line, index) => <ReturnLineEditor key={index} index={index}
          label={line.itemName || line.itemId} sold={line.quantity} itemId={line.itemId}
          row={rows[index] ?? emptyLine} data={data} onUpdate={next => {
            setRows(previous => ({ ...previous, [index]: next })); setVerified(false);
          }} />)}
        <label className="block space-y-1 text-sm">
          <span>Return reason and receipt evidence</span>
          <textarea className={field} maxLength={500} value={reason} onChange={event => setReason(event.target.value)} />
        </label>
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" checked={verified} onChange={event => setVerified(event.target.checked)} />
          I verified the returned units, their condition, and the warehouse or batch destination.
        </label>
        {previewError && <p className="text-sm text-destructive">{previewError}</p>}
        {estimatedPaise !== undefined && <p className="text-sm">Proposed credit · {salesMoney(estimatedPaise)}</p>}
        <Button type="button" disabled={busy || !verified || estimatedPaise === undefined}
          onClick={() => void submit(() => ({ kind: 'sales-return', payload: previewSalesReturn(data, draft).evidence }))}>
          Create return approval draft
        </Button>
      </section>}
      {notes.length > 0 && <section aria-label="Posted credit notes" className="space-y-2">
        <h3 className="font-medium">Posted credit notes</h3>
        <ul className="space-y-2 text-sm">
          {notes.map(note => <li key={note.id} className="rounded border p-2">
            <p>{note.id} · {salesMoney(note.totalPaise)}</p>
            <p className="text-muted-foreground">Taxable {salesMoney(note.taxablePaise)} · CGST {salesMoney(note.cgstPaise)} · SGST {salesMoney(note.sgstPaise)} · IGST {salesMoney(note.igstPaise)}</p>
          </li>)}
        </ul>
      </section>}
      <RefundLedger records={data.customerRefunds.filter(row => row.invoiceId === invoiceId)} />
      {notes.length > 0 && canCreateRefund && <section aria-label="Prepare refund approval" className="space-y-3 rounded border p-3">
        <p className="text-sm">Record an already completed refund settlement separately from the credit note.</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="space-y-1 text-sm">
            <span>Credit note</span>
            <select className={field} value={refund.creditNoteId} onChange={event => setRefund({ ...refund, creditNoteId: event.target.value })}>
              <option value="">Select credit note</option>
              {notes.map(note => <option key={note.id} value={note.id}>{note.id}</option>)}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Refund amount in rupees</span>
            <input className={field} type="number" min="0.01" step="0.01" value={refundText}
              onChange={event => {
                const value = event.target.value;
                setRefundText(value); setRefund({ ...refund, amountPaise: enteredPaise(value) });
              }} />
          </label>
          <label className="space-y-1 text-sm">
            <span>Settlement method</span>
            <select className={field} value={refund.method} onChange={event => setRefund({ ...refund, method: event.target.value as CustomerRefundDraft['method'] })}>
              <option value="cash">Cash</option><option value="bank_transfer">Bank transfer</option>
              <option value="check">Check</option><option value="other">Other</option>
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span>Settlement receipt or reference</span>
            <input className={field} value={refund.reference} maxLength={180}
              onChange={event => setRefund({ ...refund, reference: event.target.value })} />
          </label>
        </div>
        <Button type="button" disabled={busy || !selectedRefundNote || !refund.reference.trim() || !refund.amountPaise}
          onClick={() => void submit(() => ({ kind: 'customer-refund', payload: previewCustomerRefund(data, refund) }))}>
          Create refund approval draft
        </Button>
      </section>}
      {message && <p className={message.error ? 'text-sm text-destructive' : 'text-sm'} role={message.error ? 'alert' : 'status'}>{message.text}</p>}
    </CardContent>
  </Card>;
}

export function SalesReturnQuarantinePanel({ records, data: source }: {
  records: readonly ReturnDisposition[];
  data: Pick<SalesReturnData, 'inventory' | 'warehouses'>;
}) {
  const quarantined = records.filter(row => row.status === 'quarantined');
  return <Card>
    <CardHeader><CardTitle>Quarantined customer returns</CardTitle></CardHeader>
    <CardContent className="space-y-2">
      <p className="text-sm text-muted-foreground">These units are held outside available stock. This view records receipt without legacy damage or repair actions.</p>
      {quarantined.length === 0
        ? <p className="text-sm">No customer returns in quarantine.</p>
        : <ul className="space-y-2">
          {quarantined.map(row => <li key={row.id} className="rounded border p-3 text-sm">
            <p className="font-medium">{source.inventory.find(item => item.id === row.itemId)?.name ?? row.itemId}</p>
            <p>{row.quantity} · <span className="capitalize">{row.condition}</span> · {source.warehouses.find(warehouse => warehouse.id === row.warehouseId)?.name ?? row.warehouseId}</p>
            <p className="text-muted-foreground">Invoice {row.invoiceId} · Return {row.returnId}</p>
          </li>)}
        </ul>}
    </CardContent>
  </Card>;
}
