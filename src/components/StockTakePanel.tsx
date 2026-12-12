import { useMemo, useRef, useState } from 'react';
import { ClipboardList } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import type { BackupSnapshot } from '../persistence/snapshot';
import { approvalBinding, readApprovalHistory, type ApprovalCommand, type ApprovalReceipt } from '../rules/approvalWorkflow';
import {
  appendStockCount, captureStockTakeScope, parseStockTakePayload, STOCK_TAKE_KIND, stockTakeApprovalValue,
  stockTakeVariance, type StockTakeLine, type StockTakePayload, type StockTakeRecord
} from '../rules/stockTake';

export interface StockTakePanelProps {
  snapshot: BackupSnapshot;
  records?: readonly StockTakeRecord[];
  actorId: string;
  canMake: boolean;
  canReview: boolean;
  canPost: boolean;
  busy?: boolean;
  /** The host supplies the selected operator and persisted workspace revision and refreshes on success. */
  onExecute: (command: ApprovalCommand) => Promise<ApprovalReceipt>;
}

const freshDraft = (): StockTakePayload => ({ version: 1, scopes: [] });
const selectClass = 'mt-1 block min-h-10 w-full rounded-md border bg-white px-2 text-sm';

function CountLine({ line, label, variance, onCount, disabled }: {
  line: StockTakeLine;
  label: string;
  variance: number | null;
  onCount: (quantity: number) => boolean;
  disabled: boolean;
}) {
  const [value, setValue] = useState('');
  const [error, setError] = useState('');
  const currentCount = line.counts.at(-1);
  function addCount() {
    const input = value.trim();
    if (!/^(?:\d+(?:\.\d{1,3})?|\.\d{1,3})$/.test(input)) {
      setError('Enter a nonnegative quantity. Use 0 for an empty position.');
      return;
    }
    setError('');
    if (onCount(Number(input))) setValue('');
  }
  return <article className="min-w-0 rounded-xl border border-slate-200 bg-white p-3">
    <h4 className="break-words text-sm font-semibold">{label}</h4>
    <dl className="my-2 grid grid-cols-3 gap-1 text-xs sm:text-sm">
      <div><dt className="text-slate-600">Expected</dt><dd>{line.expected}</dd></div>
      <div><dt className="text-slate-600">Counted</dt><dd>{currentCount ?? 'Uncounted'}</dd></div>
      <div><dt className="text-slate-600">Variance</dt><dd>{variance === null ? '—' : (variance > 0 ? '+' : '') + variance}</dd></div>
    </dl>
    {!!line.counts.length && <p className="mb-2 break-words text-xs text-slate-600">
      Count history {line.counts.map((quantity, i) => (i ? 'Recount ' + i : 'Initial') + ' ' + quantity).join(' · ')}
    </p>}
    {!disabled && <div className="flex flex-wrap items-end gap-2">
      <label className="min-w-0 flex-1 text-sm">{currentCount === undefined ? 'Physical count' : 'Recount'}
        <Input className="mt-1 min-w-0" inputMode="decimal" value={value} onChange={event => setValue(event.target.value)} />
      </label>
      <Button type="button" variant="outline" onClick={addCount}>Record {currentCount === undefined ? 'count' : 'recount'}</Button>
    </div>}
    {error && <p role="alert" className="mt-1 text-sm text-red-800">{error}</p>}
  </article>;
}

export default function StockTakePanel({ snapshot, records = [], actorId, canMake, canReview, canPost, busy, onExecute }: StockTakePanelProps) {
  const [draft, setDraft] = useState(freshDraft);
  const [selected, setSelected] = useState<string>();
  const [itemId, setItemId] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [confirmedUnbatched, setConfirmedUnbatched] = useState(false);
  const [reason, setReason] = useState('');
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState('');
  const [failure, setFailure] = useState('');
  const [confirmedPost, setConfirmedPost] = useState(false);
  const outstanding = useRef(new Map<string, { requestId: string; commandId: string }>());
  const { inventory, warehouses, batches, approvalWorkflow } = snapshot.data;
  const requests = useMemo(() => [...readApprovalHistory(approvalWorkflow).requests.values()].filter(row => row.kind === STOCK_TAKE_KIND).reverse(),
    [approvalWorkflow]);
  const request = requests.find(row => row.id === selected);
  const isBusy = !!busy || working;
  const canEdit = canMake && (!request || request.ownerId === actorId && !['posted', 'cancelled'].includes(request.status));
  const incomplete = draft.scopes.some(scope => scope.lines.some(row => row.counts.length === 0));
  const dirty = !!request && approvalBinding(draft) !== approvalBinding(request.payload);
  const name = (id: string, collection: typeof inventory | typeof warehouses) => collection.find(row => row.id === id)?.name ?? id;
  const fail = (error: unknown) => { setNotice(''); setFailure(error instanceof Error ? error.message : 'The stock take operation failed.'); };

  function reset() {
    setSelected(undefined); setDraft(freshDraft()); setReason(''); setFailure(''); setNotice(''); setConfirmedPost(false);
  }

  function choose(id: string) {
    reset();
    setSelected(id);
    const row = requests.find(candidate => candidate.id === id);
    if (row) {
      try { setDraft(parseStockTakePayload(row.payload)); } catch (error) { fail(error); }
    }
  }

  function addScope() {
    setFailure('');
    try {
      if (draft.scopes.some(scope => scope.itemId === itemId && scope.warehouseId === warehouseId)) {
        throw new Error('This item and warehouse are already included.');
      }
      const scope = captureStockTakeScope(snapshot, itemId, warehouseId, confirmedUnbatched);
      const next = { ...draft, scopes: [...draft.scopes, scope] };
      stockTakeApprovalValue(next);
      setDraft(next);
      setConfirmedUnbatched(false);
      setConfirmedPost(false);
    } catch (error) { fail(error); }
  }

  async function execute(action: ApprovalCommand['action']) {
    setFailure(''); setNotice('');
    setWorking(true);
    try {
      const editablePayload = action === 'create' || action === 'revise' ? stockTakeApprovalValue(draft) : undefined;
      if (action !== 'create' && !request) throw new Error('Select a saved stock take.');
      if (action === 'post' && !confirmedPost) throw new Error('Confirm the stock posting.');
      if (action === 'submit' && (incomplete || dirty || !draft.scopes.length)) {
        throw new Error('Save the complete count before submitting it.');
      }
      const identityKey = approvalBinding([action, request?.id ?? null, request?.revision ?? null, editablePayload ?? null, reason]);
      const identity = outstanding.current.get(identityKey) ?? { requestId: request?.id ?? 'STREQ:' + crypto.randomUUID(), commandId: crypto.randomUUID() };
      outstanding.current.set(identityKey, identity);
      const revision = { expectedRevision: request?.revision ?? 0 };
      let command: ApprovalCommand;
      switch (action) {
        case 'create': command = { ...identity, action, kind: STOCK_TAKE_KIND, payload: editablePayload! }; break;
        case 'revise': command = { ...identity, ...revision, action, payload: editablePayload! }; break;
        case 'approve': case 'reject': case 'cancel': command = { ...identity, ...revision, action, reason: reason.trim() }; break;
        default: command = { ...identity, ...revision, action };
      }
      const receipt = await onExecute(command);
      outstanding.current.delete(identityKey);
      setSelected(receipt.requestId);
      setConfirmedPost(false);
      setReason('');
      setNotice('Stock take ' + receipt.status + '.');
    } catch (error) { fail(error); } finally { setWorking(false); }
  }

  return <section aria-label="Stock Take and Variance" className="space-y-4">
    <Card className="min-w-0">
      <CardHeader>
        <CardTitle className="flex items-center gap-2"><ClipboardList size={20} className="text-blue-600" aria-hidden="true" />Stock Take and Variance</CardTitle>
        <CardDescription>Record physical counts against captured warehouse and batch balances. An approved posting updates stock.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="flex flex-wrap items-end gap-2">
          <label className="min-w-0 flex-1 text-sm">Saved stock take
            <select className={selectClass} value={selected ?? ''} disabled={isBusy} onChange={event => choose(event.target.value)}>
              <option value="">Select a stock take</option>
              {requests.map(row => <option key={row.id} value={row.id}>{row.id} · {row.status}</option>)}
            </select>
          </label>
          {canMake && <Button variant="outline" disabled={isBusy} onClick={reset}>New stock take</Button>}
        </div>
        {request && <div className="flex flex-wrap items-center gap-2">
          <p className="break-words text-sm">Status <strong>{request.status}</strong> · Revision {request.revision}</p>
          {dirty && <Button size="sm" variant="ghost" disabled={isBusy} onClick={() => choose(request.id)}>Reload saved count</Button>}
        </div>}
        {canEdit && <fieldset disabled={isBusy} className="space-y-2 rounded-xl bg-blue-50 p-3">
          <legend className="px-1 text-sm font-semibold">Capture a count scope</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="min-w-0 text-sm">Item
              <select className={selectClass} value={itemId} onChange={event => { setItemId(event.target.value); setConfirmedUnbatched(false); }}>
                <option value="">Select an item</option>
                {inventory.map(row => <option key={row.id} value={row.id}>{row.name} · {row.sku}</option>)}
              </select>
            </label>
            <label className="min-w-0 text-sm">Warehouse
              <select className={selectClass} value={warehouseId} onChange={event => { setWarehouseId(event.target.value); setConfirmedUnbatched(false); }}>
                <option value="">Select a warehouse</option>
                {warehouses.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
              </select>
            </label>
          </div>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmedUnbatched}
            onChange={event => setConfirmedUnbatched(event.target.checked)} />
            I verified that a selected location without recorded batches is intentionally unbatched.
          </label>
          <Button type="button" disabled={!itemId || !warehouseId || isBusy} onClick={addScope}>Capture expected stock</Button>
        </fieldset>}
        {draft.scopes.map((scope, scopeIndex) => <section key={JSON.stringify([scope.itemId, scope.warehouseId])} className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="break-words font-semibold">{name(scope.itemId, inventory)} · {name(scope.warehouseId, warehouses)}</h3>
            {canEdit && <Button variant="ghost" disabled={isBusy}
              onClick={() => setDraft(previous => ({ ...previous, scopes: previous.scopes.filter((_, index) => index !== scopeIndex) }))}>Remove scope</Button>}
          </div>
          <div className="grid gap-2 lg:grid-cols-2">
            {scope.lines.map((line, lineIndex) => {
              const item = inventory.find(row => row.id === scope.itemId);
              let variance: number | null = null;
              try { variance = stockTakeVariance(line, item); } catch { /* legacy unit changes require fresh evidence */ }
              return <CountLine key={JSON.stringify([selected, line.batchId ?? line.itemId])} line={line} variance={variance}
                label={line.batchId ? 'Batch ' + (batches.find(row => row.id === line.batchId)?.batchNumber ?? line.batchId) : 'Unbatched stock'}
                disabled={!canEdit || isBusy} onCount={quantity => {
                  if (!item) return false;
                  try {
                    const next = appendStockCount(draft, scopeIndex, lineIndex, quantity, item);
                    stockTakeApprovalValue(next);
                    setDraft(next); setFailure(''); setConfirmedPost(false);
                    return true;
                  } catch (error) { fail(error); return false; }
                }} />;
            })}
          </div>
        </section>)}
        {canEdit && !!draft.scopes.length && <div className="flex flex-wrap gap-2">
          <Button disabled={isBusy || !!request && !dirty} onClick={() => void execute(request ? 'revise' : 'create')}>
            {request ? 'Save as new draft revision' : 'Save draft'}
          </Button>
          {request?.status === 'draft' && <Button variant="outline" disabled={isBusy || dirty || incomplete}
            onClick={() => void execute('submit')}>Submit for approval</Button>}
        </div>}
        {request && !dirty && request.status === 'submitted' && canReview && actorId !== request.ownerId &&
          <fieldset disabled={isBusy} className="space-y-2">
            <label className="block text-sm">Decision reason<Input className="mt-1" value={reason} onChange={event => setReason(event.target.value)} maxLength={1024} /></label>
            <div className="flex flex-wrap gap-2">
              <Button disabled={!reason.trim()} onClick={() => void execute('approve')}>Approve count</Button>
              <Button variant="outline" disabled={!reason.trim()} onClick={() => void execute('reject')}>Reject count</Button>
            </div>
          </fieldset>}
        {request?.status === 'approved' && !dirty && canPost && <div className="space-y-2">
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmedPost}
            disabled={isBusy} onChange={event => setConfirmedPost(event.target.checked)} />
            Confirm posting the approved count and any stock adjustments.
          </label>
          <Button disabled={isBusy || !confirmedPost} onClick={() => void execute('post')}>Post approved stock take</Button>
        </div>}
        {failure && <p role="alert" className="text-sm text-red-800">{failure}</p>}
        {notice && <p role="status" className="text-sm text-green-800">{notice}</p>}
      </CardContent>
    </Card>
    {!!records.length && <Card>
      <CardHeader><CardTitle>Posted variance reports</CardTitle></CardHeader>
      <CardContent className="space-y-2">
        {[...records].reverse().map(record => <details key={record.id} className="rounded-xl border p-3">
          <summary className="cursor-pointer break-all text-sm font-semibold">{record.requestId} · {record.postedAt}</summary>
          <ul className="mt-2 space-y-1 text-sm">
            {record.lines.map(line => <li className="break-words" key={JSON.stringify([line.itemId, line.warehouseId, line.batchId])}>
              {name(line.itemId, inventory)} · {name(line.warehouseId, warehouses)} · {line.batchId ?? 'Unbatched'}
              {' · Expected ' + line.expected + ' · Counted ' + line.counted + ' · Variance ' + (line.variance > 0 ? '+' : '') + line.variance}
              {line.adjustmentId && ' · Adjustment ' + line.adjustmentId}
            </li>)}
          </ul>
        </details>)}
      </CardContent>
    </Card>}
  </section>;
}
