import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { BackupSnapshot } from '../persistence/snapshot';
import type { ApprovalValue } from '../rules/approvalWorkflow';
import { projectSupplierReturnBalance, purchaseReturnKind, purchaseReturnReceipts, supplierSettlementKind, type PurchaseReturnRecords } from '../rules/purchaseReturns';

interface Props {
  snapshot: BackupSnapshot;
  history: PurchaseReturnRecords;
  canRequestPhysical: boolean;
  canRequestSettlement: boolean;
  /** Coordinator-owned command bridge creates a draft for review. */
  onRequest: (kind: string, payload: ApprovalValue) => Promise<void>;
}

const selectClass = 'min-h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const money = (paise: number) => (paise / 100).toLocaleString('en-IN', { style: 'currency', currency: 'INR' });

export default function PurchaseReturnsPanel({ snapshot, history, canRequestPhysical, canRequestSettlement, onRequest }: Props) {
  const [purchaseOrderId, setPurchaseOrderId] = useState('');
  const [receiptAuditId, setReceiptAuditId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [reason, setReason] = useState('');
  const [purchaseReturnId, setPurchaseReturnId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [settlement, setSettlement] = useState<'credit' | 'refund'>('credit');
  const [rupees, setRupees] = useState('');
  const [reference, setReference] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState(false);
  const { data } = snapshot;
  const order = data.purchaseOrders.find(row => row.id === purchaseOrderId);
  const batches = data.batches.filter(row => row.itemId === order?.items[0]?.itemId && !row.recalled && row.quantity > 0);
  const batch = batches.find(row => row.id === batchId);
  const receipts = canRequestPhysical && order && batch ? purchaseReturnReceipts(data, order.id, batch.id) : [];
  const physical = history.purchaseReturns.find(row => row.id === purchaseReturnId);
  const invoices = data.invoices.filter(row => row.orderType === 'purchase' && row.orderId === physical?.purchaseOrderId &&
    ['paid', 'unpaid', 'partial', 'overdue'].includes(row.status));

  let balance: ReturnType<typeof projectSupplierReturnBalance> | undefined;
  if (invoiceId) {
    try { balance = projectSupplierReturnBalance(data, history, invoiceId); }
    catch { /* Invalid financial evidence is reported below and rejected by the planner. */ }
  }

  async function save(kind: string, payload: ApprovalValue) {
    if (busy) return;
    setBusy(true);
    setNotice('');
    try {
      await onRequest(kind, payload);
      setNotice('Draft saved. Submit it for review before posting.');
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Draft could not be saved.');
    } finally {
      setBusy(false);
    }
  }

  function createReturn(event: FormEvent) {
    event.preventDefault();
    if (!canRequestPhysical || !order || !batch || !receipts.some(row => row.id === receiptAuditId)) return;
    void save(purchaseReturnKind, {
      purchaseOrderId: order.id, supplierId: order.supplierId, receiptAuditId, warehouseId: batch.warehouseId,
      itemId: batch.itemId, batchId, quantity: Number(quantity), reason: reason.trim()
    });
  }

  function createSettlement(event: FormEvent) {
    event.preventDefault();
    if (!canRequestSettlement || !physical || !invoices.some(row => row.id === invoiceId)) return;
    const text = rupees.trim();
    if (!/^\d+(\.\d{1,2})?$/.test(text)) { setNotice('Enter a rupee amount with at most two decimal places.'); return; }
    const [whole, fraction = ''] = text.split('.');
    const paise = Number(whole + fraction.padEnd(2, '0'));
    if (!Number.isSafeInteger(paise) || paise < 1) { setNotice('Enter an amount within the supported range.'); return; }
    void save(supplierSettlementKind, { purchaseReturnId, supplierId: physical.supplierId, invoiceId,
      kind: settlement, amountPaise: paise, evidenceReference: reference.trim() });
  }

  return <section className="space-y-4" aria-label="Purchase returns">
    {notice && <p role="status" className="rounded-md border px-3 py-2 text-sm">{notice}</p>}
    <div className="grid gap-4 lg:grid-cols-2">
      <Card><CardHeader><CardTitle>Request a purchase return</CardTitle><CardDescription>Choose the original receipt and its exact lot. Stock changes only after an approved posting.</CardDescription></CardHeader>
        <CardContent>{canRequestPhysical ? <form className="grid gap-3" onSubmit={createReturn}>
          <label className="text-sm">Purchase order<select className={selectClass} required value={purchaseOrderId} onChange={e => {
            setPurchaseOrderId(e.target.value); setReceiptAuditId(''); setBatchId('');
          }}><option value="">Choose purchase order</option>{data.purchaseOrders.filter(row => ['received','partially_received'].includes(row.status))
              .map(row => <option key={row.id} value={row.id}>{row.id} · {data.suppliers.find(supplier => supplier.id === row.supplierId)?.name ?? row.supplierId}</option>)}</select></label>
          <label className="text-sm">Warehouse lot<select className={selectClass} required value={batchId} onChange={e => {
            setBatchId(e.target.value); setReceiptAuditId('');
          }}>
            <option value="">Choose lot</option>{batches.map(row => <option key={row.id} value={row.id}>
              {row.batchNumber} · {data.warehouses.find(warehouse => warehouse.id === row.warehouseId)?.name ?? row.warehouseId} · {row.quantity} on hand
            </option>)}</select></label>
          <label className="text-sm">Original receipt<select className={selectClass} required value={receiptAuditId}
            disabled={!receipts.length} onChange={e => setReceiptAuditId(e.target.value)}>
            <option value="">Choose receipt</option>{receipts.map(row => <option key={row.id} value={row.id}>
              {row.timestamp} · {row.id}</option>)}</select></label>
          {batch && !receipts.length && <p role="status" className="text-sm text-muted-foreground">
            No verified receipt links this lot to the selected order. Resolve the receipt evidence before requesting a return.
          </p>}
          <label className="text-sm">Quantity<Input required type="number" min="0.001" step="0.001" value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
          <label className="text-sm">Reason<Input required maxLength={128} value={reason} onChange={e => setReason(e.target.value)} /></label>
          <Button type="submit" disabled={busy || !receipts.some(row => row.id === receiptAuditId)}>Create return draft</Button>
        </form> : <p className="text-sm text-muted-foreground">You can review posted returns. Creating requests requires purchase receiving access.</p>}</CardContent>
      </Card>
      <Card><CardHeader><CardTitle>Record supplier settlement evidence</CardTitle><CardDescription>Use a posted physical return. Record a supplier credit or an already received refund without moving stock or sending money.</CardDescription></CardHeader>
        <CardContent>{canRequestSettlement ? <form className="grid gap-3" onSubmit={createSettlement}>
          <label className="text-sm">Posted return<select className={selectClass} required value={purchaseReturnId} onChange={e => {
            setPurchaseReturnId(e.target.value); setInvoiceId('');
          }}><option value="">Choose posted return</option>{history.purchaseReturns.map(row => <option key={row.id} value={row.id}>
            {row.purchaseOrderId} · {row.itemId} · {row.quantity} returned · {row.id}</option>)}</select></label>
          <label className="text-sm">Linked supplier invoice<select className={selectClass} required value={invoiceId} onChange={e => setInvoiceId(e.target.value)}>
            <option value="">Choose invoice</option>{invoices.map(row => <option key={row.id} value={row.id}>{row.id}</option>)}</select></label>
          {balance ? <p className="rounded border p-2 text-sm">
            Paid {money(balance.paidPaise)} · Payable {money(balance.outstandingPaise)} · Credited {money(balance.creditedPaise)} · Refunded {money(balance.refundedPaise)}
          </p> : invoiceId && <p className="text-sm text-red-800">Supplier balance requires reconciliation.</p>}
          <label className="text-sm">Settlement type<select className={selectClass} value={settlement} onChange={e => setSettlement(e.target.value === 'refund' ? 'refund' : 'credit')}>
            <option value="credit">Supplier credit</option><option value="refund">Refund received</option></select></label>
          <label className="text-sm">Amount (₹)<Input required inputMode="decimal" maxLength={20} value={rupees} onChange={e => setRupees(e.target.value)} /></label>
          <label className="text-sm">Credit note or refund reference<Input required maxLength={128} value={reference} onChange={e => setReference(e.target.value)} /></label>
          <Button type="submit" disabled={busy || !balance}>Create settlement draft</Button>
        </form> : <p className="text-sm text-muted-foreground">Settlement requests require receiving and payment access.</p>}</CardContent>
      </Card>
    </div>
    <Card><CardHeader><CardTitle>Posted supplier returns</CardTitle></CardHeader><CardContent>
      {history.purchaseReturns.length === 0 ? <p className="text-sm text-muted-foreground">No posted purchase returns.</p> :
        <ul className="grid gap-3">{history.purchaseReturns.map(row => {
          const records = history.supplierCredits.filter(credit => credit.purchaseReturnId === row.id);
          return <li key={row.id} className="break-words rounded-md border p-3 text-sm">
            <strong>{row.purchaseOrderId} · {row.quantity} returned</strong>
            <p>{row.itemId} · {row.warehouseId} · {row.batchId}</p><p>{row.reason}</p>
            <p>{records.length === 0 ? 'No settlement evidence posted.' :
              records.map(credit => credit.kind + ' ' + money(credit.amountPaise) + ' · ' + credit.evidenceReference).join('; ')}</p>
          </li>;
        })}</ul>}
    </CardContent></Card>
  </section>;
}
