import { useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import type { BackupSnapshot } from '../persistence/snapshot';
import { normalizePostingRecords } from '../persistence/postingRecords';
import { approvalBinding, readApprovalHistory, type ApprovalCommand, type ApprovalReceipt, type ApprovalValue } from '../rules/approvalWorkflow';
import { can } from '../rules/permissions';
import { canOpenApprovalWorkflow, isPhase3Kind, permitsWorkflow } from '../services/phase3PostingAccess';
import { salesReturnData } from '../features/salesReturns/salesReturns';
import { SalesReturnQuarantinePanel, SalesReturnsPanel } from '../features/salesReturns/SalesReturnsPanel';
import type { Staff } from '../types';
import { parseStockTakePayload } from '../rules/stockTake';
import StockTakePanel from './StockTakePanel';
import PurchaseReturnsPanel from './PurchaseReturnsPanel';

type Surface = 'approvals' | 'stock' | 'sales' | 'purchase' | 'quarantine';
const names: Record<Surface, string> = {
  approvals: 'Approval Workflow', stock: 'Stock Take & Variance', sales: 'Sales Returns & Credit Notes',
  purchase: 'Purchase Returns', quarantine: 'Quarantined customer returns'
};
const labels: Record<string, string> = {
  'stock-take': 'Stock Take', 'sales-return': 'Sales Return', 'customer-refund': 'Customer Refund',
  'purchase-return': 'Purchase Return', 'supplier-return-settlement': 'Supplier Settlement'
};
interface Props {
  surface: Surface;
  getSnapshot: () => BackupSnapshot;
  user: Staff;
  execute: (command: ApprovalCommand) => Promise<ApprovalReceipt>;
  postEnabled: boolean;
  busy: boolean;
}

function visibleApprovalPayload(kind: string, payload: ApprovalValue, review: boolean) {
  if (review || kind !== 'stock-take') return payload;
  try {
    const { scopes } = parseStockTakePayload(payload);
    return { scopes: scopes.map(({ itemId, warehouseId, lines, unbatchedConfirmed }) =>
      ({ itemId, warehouseId, lines, unbatchedConfirmed })) };
  } catch {
    return null;
  }
}

function ApprovalQueue({ snapshot, user, execute, postEnabled, busy }: Omit<Props, 'getSnapshot' | 'surface'> & { snapshot: BackupSnapshot }) {
  const [filter, setFilter] = useState('all');
  const [selected, setSelected] = useState('');
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState('');
  const [failure, setFailure] = useState('');
  const commandIds = useRef(new Map<string, string>());
  const review = can(user, 'manageAuditLogs');
  const history = snapshot.data.approvalWorkflow?.events ?? [];
  const { requests } = readApprovalHistory(snapshot.data.approvalWorkflow);
  const visible = [...requests.values()].reverse().filter(row => isPhase3Kind(row.kind) &&
    (review || row.ownerId === user.id || permitsWorkflow(user, row.kind, 'post')));
  const choices = visible.filter(row => filter === 'all' || row.status === filter);
  const request = choices.find(row => row.id === selected);
  const canManage = !!request && request.ownerId === user.id && permitsWorkflow(user, request.kind, 'maker');
  const canReview = !!request && review && request.ownerId !== user.id && request.status === 'submitted';

  async function run(action: 'submit' | 'approve' | 'reject' | 'cancel' | 'post') {
    if (!request || busy) return;
    setMessage(''); setFailure('');
    const key = approvalBinding([request.id, request.revision, action, reason.trim()]);
    const commandId = commandIds.current.get(key) ?? crypto.randomUUID();
    commandIds.current.set(key, commandId);
    const core = { commandId, requestId: request.id, expectedRevision: request.revision };
    try {
      const receipt = await execute(action === 'approve' || action === 'reject' || action === 'cancel' ?
        { ...core, action, reason: reason.trim() } : { ...core, action });
      commandIds.current.delete(key);
      setReason(''); setConfirmed(false);
      setMessage('Request ' + receipt.status + '.');
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Could not save the approval action.');
    }
  }

  return <section className="space-y-3">
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-sm">{visible.filter(row => row.status === 'submitted').length} pending approval</span>
      <label className="text-sm">Approval status <select className="rounded-md border p-2" value={filter}
        onChange={event => { setFilter(event.target.value); setSelected(''); setReason(''); setConfirmed(false); }}>
        {['all', 'draft', 'submitted', 'approved', 'rejected', 'posted', 'cancelled'].map(status => <option key={status}>{status}</option>)}
      </select></label>
    </div>
    <div className="max-h-48 space-y-1 overflow-auto" aria-label="Approval requests">
      {choices.map(row => <button type="button" key={row.id} aria-pressed={selected === row.id} disabled={busy}
        className="block w-full break-words rounded-md border p-2 text-left text-sm hover:bg-blue-50"
        onClick={() => { setSelected(row.id); setReason(''); setConfirmed(false); setMessage(''); setFailure(''); }}>
        {labels[row.kind]} · {row.status} · {row.id}
      </button>)}
      {!choices.length && <p className="text-sm text-muted-foreground">No approval requests match this status.</p>}
    </div>
    {request && <section className="space-y-2 rounded-lg border p-3 text-sm" aria-label="Approval evidence">
      <h3 className="font-semibold">{labels[request.kind]} · {request.status}</h3>
      <p>Requested by {snapshot.data.staff.find(row => row.id === request.ownerId)?.name ?? request.ownerId}</p>
      <details><summary>Approved request evidence</summary>
        <pre className="mt-1 max-h-52 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-50 p-2 text-xs">
          {JSON.stringify(visibleApprovalPayload(request.kind, request.payload, review), null, 2)}
        </pre>
      </details>
      <h4 className="font-semibold">Approval history</h4>
      <ul className="space-y-1">{history.filter(event => event.command.requestId === request.id).map(event =>
        <li key={event.command.commandId}>{event.command.action} · {event.actorName} · {event.timestamp}
          {'reason' in event.command && ' · ' + event.command.reason}</li>)}</ul>
      {(canReview || canManage && !['posted', 'cancelled'].includes(request.status)) &&
        <label className="block">Decision reason <input className="block w-full rounded-md border p-2" maxLength={1024} value={reason}
          onChange={event => setReason(event.target.value)} /></label>}
      <div className="flex flex-wrap gap-2">
        {canManage && request.status === 'draft' && request.kind !== 'stock-take' &&
          <Button size="sm" disabled={busy} onClick={() => void run('submit')}>Submit for approval</Button>}
        {canReview && <><Button size="sm" disabled={busy || !reason.trim()} onClick={() => void run('approve')}>Approve request</Button>
          <Button size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => void run('reject')}>Reject request</Button></>}
        {canManage && !['posted', 'cancelled'].includes(request.status) &&
          <Button size="sm" variant="outline" disabled={busy || !reason.trim()} onClick={() => void run('cancel')}>Cancel request</Button>}
      </div>
      {request.status === 'approved' && permitsWorkflow(user, request.kind, 'post') &&
        (postEnabled ? <div className="flex flex-wrap items-center gap-2">
          <label><input type="checkbox" checked={confirmed} disabled={busy} onChange={event => setConfirmed(event.target.checked)} /> Confirm approved posting</label>
          <Button size="sm" disabled={busy || !confirmed} onClick={() => void run('post')}>Post approved request</Button>
        </div> : <p>Live posting is disabled pending activation approval.</p>)}
    </section>}
    {message && <p role="status" className="text-sm">{message}</p>}
    {failure && <p role="alert" className="text-sm text-red-800">{failure}</p>}
  </section>;
}

export default function Phase3Workspace(props: Props) {
  const [open, setOpen] = useState(false);
  const drafts = useRef(new Map<string, { requestId: string; commandId: string }>());
  const { surface, user, busy, postEnabled, execute } = props;
  const make = (kind: string) => permitsWorkflow(user, kind, 'maker');
  const review = can(user, 'manageAuditLogs');
  const view = review || can(user, 'viewReports');
  const available = surface === 'approvals' ? canOpenApprovalWorkflow(user) :
    surface === 'stock' ? view || make('stock-take') :
    surface === 'sales' ? can(user, 'viewFinancials') || make('sales-return') || make('customer-refund') :
    surface === 'purchase' ? can(user, 'viewFinancials') || make('purchase-return') : view || can(user, 'makeAdjustments');
  if (!available) return null;
  if (!open) return <Button type="button" variant="outline" onClick={() => setOpen(true)}>{names[surface]}</Button>;
  const snapshot = props.getSnapshot();
  const records = normalizePostingRecords(snapshot.data);
  async function create(kind: string, payload: ApprovalValue) {
    if (!make(kind)) throw Error('You cannot create this approval request.');
    const key = approvalBinding([kind, payload]);
    const identity = drafts.current.get(key) ?? { requestId: crypto.randomUUID(), commandId: crypto.randomUUID() };
    drafts.current.set(key, identity);
    await execute({ ...identity, action: 'create', kind, payload });
    drafts.current.delete(key);
  }
  return <Card>
    <CardHeader className="flex flex-row items-center justify-between gap-2">
      <CardTitle>{names[surface]}</CardTitle>
      <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Hide</Button>
    </CardHeader>
    <CardContent>
      {surface === 'approvals' && <ApprovalQueue snapshot={snapshot} user={user} execute={execute} postEnabled={postEnabled} busy={busy} />}
      {surface === 'stock' && <StockTakePanel snapshot={snapshot} records={records.stockTakes} actorId={user.id}
        canMake={make('stock-take')} canReview={review} canPost={postEnabled && permitsWorkflow(user, 'stock-take', 'post')}
        busy={busy} onExecute={execute} />}
      {surface === 'sales' && <SalesReturnsPanel data={salesReturnData(snapshot.data)}
        canCreateReturn={make('sales-return')} canCreateRefund={make('customer-refund')} requestDraft={draft => create(draft.kind, draft.payload)} />}
      {surface === 'purchase' && <PurchaseReturnsPanel snapshot={snapshot} history={records}
        canRequestPhysical={make('purchase-return')} canRequestSettlement={make('supplier-return-settlement')} onRequest={create} />}
      {surface === 'quarantine' && <SalesReturnQuarantinePanel records={records.returnDispositions} data={snapshot.data} />}
    </CardContent>
  </Card>;
}
