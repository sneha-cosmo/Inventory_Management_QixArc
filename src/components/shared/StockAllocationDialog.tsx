import React, { useMemo, useRef, useState } from 'react';
import { Layers3 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { LOCALES, type Language } from '../../locales';
import { Clock } from '../../rules/clock';
import type { AllocationConflict, AllocationTotals } from '../../rules/stockAllocation/availability';
import { readAllocationBalances, type AllocationChange } from '../../rules/stockAllocation/contracts';
import { allocationOptions, allocationQuantity, sumAllocation, type AllocationScope } from '../../rules/stockAllocation/drawerView';
import type { ReservationCommand } from '../../rules/stockAllocation/reservations';
import type { SalesAllocationData } from '../../rules/stockAllocation/salesDrafts';
import type { Batch, Customer, InventoryItem, SalesOrder, StockLevel, Warehouse } from '../../types';

export type AllocationEvidenceView = { status: 'unavailable' | 'error' } | {
  status: 'ready'; totals: AllocationTotals; policyKey: string; conflicts: readonly AllocationConflict[];
};

interface Props {
  open: boolean;
  onClose: () => void;
  onClosed: () => void;
  finalFocus: React.RefObject<HTMLElement | null>;
  scope: AllocationScope;
  language: Language;
  inventory: readonly InventoryItem[];
  warehouses: readonly Warehouse[];
  stockLevels: readonly StockLevel[];
  batches: readonly Batch[];
  orders: readonly SalesOrder[];
  customers: readonly Customer[];
  data?: SalesAllocationData;
  canViewSalesDetails: boolean;
  getEvidence: (itemId: string, warehouseId?: string) => AllocationEvidenceView;
  onReservation?: (command: ReservationCommand) => Promise<boolean>;
}

const tabs = ['reservations', 'commitments', 'history'] as const;
const historyLabel = {
  reserve: 'reserved', commit: 'committed', directCommit: 'committed',
  releaseReservation: 'released', releaseCommitment: 'released', consume: 'consumed'
} as const;
const selectClass = 'w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-2 text-sm';

export default function StockAllocationDialog({
  open, onClose, onClosed, finalFocus, scope, language, inventory, warehouses, stockLevels, batches,
  orders, customers, data, canViewSalesDetails, getEvidence, onReservation
}: Props) {
  const t = LOCALES[language];
  const [tab, setTab] = useState<(typeof tabs)[number]>('reservations');
  const [selected, setSelected] = useState('');
  const [warehouse, setWarehouse] = useState('');
  const [quantity, setQuantity] = useState('');
  const [allowPartial, setAllowPartial] = useState(false);
  const [status, setStatus] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  const pending = useRef(false);
  const balances = useMemo(() => readAllocationBalances(data?.history.events ?? []), [data]);
  const order = scope.kind === 'order' ? orders.find(row => row.id === scope.id) : undefined;
  const draft = data?.drafts.find(row =>
    scope.kind === 'draft' ? row.id === scope.id : scope.kind === 'order' && row.postedOrderId === scope.id);
  const options = allocationOptions(scope, inventory, stockLevels, balances, draft, order);
  const choice = options.find(option => option.id === selected) ?? options[0];
  const item = choice?.item;
  const warehouseId = scope.kind === 'warehouse' ? scope.id : choice?.warehouseId || warehouse || undefined;
  const itemMatches = (position: AllocationChange['position']) =>
    !!item && position.itemId === item.id && (!warehouseId || position.warehouseId === warehouseId);
  const contextMatches = (row: Pick<AllocationChange, 'position' | 'draftId' | 'lineId'>) =>
    itemMatches(row.position) && (
      scope.kind === 'order' ? row.draftId === draft?.id :
        scope.kind === 'draft' ? row.draftId === scope.id && row.lineId === choice?.id : true
    );
  const matching = balances.filter(row => itemMatches(row.position));
  const scoped = balances.filter(contextMatches);
  const events = data?.history.events.filter(contextMatches) ?? [];
  const latestEvent = new Map(events.map(event => [event.allocationId, event]));
  const restrictedToOrder = scope.kind === 'order' || scope.kind === 'draft';
  const lineHeld = scope.kind === 'draft' && item
    ? balances.filter(row => row.draftId === scope.id && row.lineId === choice?.id && row.position.itemId === item.id) : scoped;

  const evidence = item && open ? getEvidence(item.id, warehouseId) : { status: 'unavailable' } as const;
  const formatNumber = new Intl.NumberFormat(language === 'ta' ? 'ta-IN' : 'en-IN', { maximumFractionDigits: 6 });
  const number = (value: number | undefined) =>
    value === undefined || !Number.isFinite(value) ? t['stockAllocation.noNumber'] : formatNumber.format(value);
  const format = (value: number | undefined) => value === undefined || !item
    ? t['stockAllocation.noNumber'] : number(value) + ' ' + item.unit;
  const unitsFor = (units: number, policy: string) => item ? allocationQuantity(units, policy, item.unit) : undefined;
  const reserved = item ? sumAllocation(matching, 'reservedUnits', item.unit) : undefined;
  const committed = item ? sumAllocation(matching, 'committedUnits', item.unit) : undefined;
  const lineReserved = item ? sumAllocation(lineHeld, 'reservedUnits', item.unit) : undefined;
  const lineCommitted = item ? sumAllocation(lineHeld, 'committedUnits', item.unit) : undefined;
  const matchingLevels = item && warehouseId
    ? stockLevels.filter(row => row.itemId === item.id && row.warehouseId === warehouseId) : [];
  const recorded = warehouseId
    ? matchingLevels.length === 1 ? matchingLevels[0].quantity : undefined
    : item?.currentStock;
  const physical = evidence.status === 'ready' ? unitsFor(evidence.totals.physicalUnits, evidence.policyKey) : recorded;
  const available = evidence.status === 'ready' ? unitsFor(evidence.totals.availableUnits, evidence.policyKey) : undefined;
  const active = scoped.filter(row => tab === 'reservations' ? row.reservedUnits > 0 : row.committedUnits > 0);
  const lineHasReservation = scoped.some(row => row.reservedUnits > 0);
  const consumedOrder = scope.kind === 'order' && events.some(event => event.kind === 'consume');
  const unallocated = scope.kind === 'draft' && choice?.ordered !== undefined &&
    lineReserved !== undefined && lineCommitted !== undefined
      ? Math.max(0, choice.ordered - lineReserved - lineCommitted) : undefined;
  let lineStatus = t['stockAllocation.unallocated'];
  if (consumedOrder) lineStatus = t['stockAllocation.consumed'];
  else if (scope.kind === 'order') lineStatus = t['stockAllocation.emptyHistory'];
  else if (lineCommitted) lineStatus = unallocated === 0 && !lineReserved ? t['stockAllocation.fullyCommitted'] : t['stockAllocation.partlyCommitted'];
  else if (lineReserved) lineStatus = unallocated === 0 ? t['stockAllocation.fullyReserved'] : t['stockAllocation.partlyReserved'];
  const canWrite = scope.kind === 'draft' && draft?.status === 'open' && !!onReservation && !!choice;
  const canAllocate = evidence.status === 'ready' && !!warehouseId;
  const requestQuantity = Number(quantity);

  const locationLabel = (position: AllocationChange['position']) =>
    [warehouses.find(row => row.id === position.warehouseId)?.name ?? position.warehouseId,
      position.batchId ? batches.find(row => row.id === position.batchId)?.batchNumber ?? position.batchId
        : t['stockAllocation.unbatched']].join(' · ');
  const reference = (id: string) => {
    if (!canViewSalesDetails) return undefined;
    const record = data?.drafts.find(row => row.id === id);
    if (!record) return undefined;
    const customer = customers.find(row => row.id === record.customerId)?.name;
    return [record.postedOrderId ?? t['stockAllocation.draft'], customer].filter(Boolean).join(' · ');
  };

  const change = async (kind: ReservationCommand['kind']) => {
    if (!canWrite || !onReservation || !choice || !warehouseId || pending.current) return;
    if (kind !== 'release' && (!canAllocate || !Number.isFinite(requestQuantity) || requestQuantity <= 0)) return;
    const target = { draftId: scope.id, lineId: choice.id, warehouseId };
    const command: ReservationCommand = kind === 'release' ? { ...target, kind }
      : kind === 'reduce' ? { ...target, kind, quantity: requestQuantity }
        : { ...target, kind, quantity: requestQuantity, allowPartial };
    pending.current = true;
    setStatus('saving');
    try {
      if (await onReservation(command)) {
        setQuantity('');
        setStatus('saved');
      } else setStatus('failed');
    } catch {
      setStatus('failed');
    } finally {
      pending.current = false;
    }
  };

  return (
    <Dialog open={open} onOpenChange={(value, details) => {
      if (pending.current) details.cancel();
      else if (!value) onClose();
    }}
      onOpenChangeComplete={value => { if (!value) onClosed(); }}>
      <DialogContent finalFocus={finalFocus}
        className="bottom-2 left-auto right-2 top-2 flex w-[calc(100%-1rem)] max-w-[30rem] translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden p-0 sm:bottom-4 sm:right-4 sm:top-4 sm:max-w-[30rem]">
        <DialogHeader className="shrink-0 border-b border-slate-200 px-5 py-4 pr-12">
          <DialogTitle className="flex items-center gap-2 text-lg text-slate-900">
            <Layers3 size={19} className="text-indigo-600" aria-hidden="true" />{t['stockAllocation.title']}
          </DialogTitle>
          <DialogDescription>{t['stockAllocation.description']}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-5">
          {scope.kind === 'warehouse' && (
            <p className="text-sm font-semibold text-slate-900">{warehouses.find(row => row.id === scope.id)?.name}</p>
          )}
          {restrictedToOrder && canViewSalesDetails && (
            <p className="text-sm font-semibold text-slate-900">{order
              ? [order.id, order.customerName].join(' · ')
              : draft ? reference(draft.id) : undefined}</p>
          )}
          {options.length > 1 && (
            <label className="block space-y-1 text-sm font-medium">
              <span>{t['stockAllocation.item']}</span>
              <select className={selectClass} value={choice?.id ?? ''} onChange={event => {
                setSelected(event.target.value);
                setQuantity('');
                setStatus('idle');
              }} disabled={pending.current}>
                {options.map(option => <option key={option.id} value={option.id}>{option.item.name} · {option.item.sku}</option>)}
              </select>
            </label>
          )}
          {item ? <>
            <div className="min-w-0">
              <h3 className="break-words font-semibold text-slate-900">{item.name}</h3>
              <p className="break-words text-xs text-slate-600">{t['stockAllocation.sku']} {item.sku}</p>
            </div>
            {scope.kind !== 'warehouse' && warehouses.length > 0 && (
              <label className="block space-y-1 text-sm font-medium">
                <span>{t['stockAllocation.warehouse']}</span>
                <select className={selectClass} value={warehouseId ?? ''} disabled={!!choice?.warehouseId || pending.current}
                  onChange={event => { setWarehouse(event.target.value); setQuantity(''); setStatus('idle'); }}>
                  <option value="">{t['stockAllocation.allWarehouses']}</option>
                  {warehouses.map(row => <option key={row.id} value={row.id}>{row.name}</option>)}
                </select>
              </label>
            )}
            <dl className="grid grid-cols-2 gap-2">
              {([
                ['physical', physical, 'bg-slate-100 text-slate-900'],
                ['available', available, 'bg-emerald-50 text-emerald-900'],
                ['reserved', reserved, 'bg-amber-50 text-amber-900'],
                ['committed', committed, 'bg-indigo-50 text-indigo-900']
              ] as const).map(([key, value, tone]) => (
                <div key={key} className={'min-w-0 rounded-lg px-3 py-2 ' + tone}>
                  <dt className="text-xs font-medium">{t['stockAllocation.' + key]}</dt>
                  <dd className="break-words font-semibold tabular-nums">{format(value)}</dd>
                </div>
              ))}
            </dl>
            {evidence.status !== 'ready' && <p className="text-xs text-slate-600" role={evidence.status === 'error' ? 'alert' : undefined}>
              {t[evidence.status === 'error' ? 'stockAllocation.projectionError' : 'stockAllocation.actualUnverified']}
            </p>}
            {evidence.status === 'ready' && evidence.conflicts.length > 0 && (
              <div role="alert" className="space-y-1 rounded-lg bg-red-50 p-3 text-xs text-red-900">
                <p className="font-semibold">{t['stockAllocation.conflict']}</p>
                {evidence.conflicts.map((row, index) => (
                  <p key={index}>{locationLabel(row.position)} · {t['stockAllocation.shortage']} {format(unitsFor(row.shortageUnits, evidence.policyKey))}</p>
                ))}
              </div>
            )}
            {restrictedToOrder && <div className="space-y-2 rounded-lg border border-slate-200 p-3 text-xs">
              <p className="font-semibold text-indigo-900">{lineStatus}</p>
              <dl className="grid grid-cols-2 gap-2">
                <div><dt>{t['stockAllocation.ordered']}</dt><dd className="font-semibold">{format(choice?.ordered)}</dd></div>
                <div><dt>{t['stockAllocation.reserved']}</dt><dd className="font-semibold">{format(lineReserved)}</dd></div>
                <div><dt>{t['stockAllocation.committed']}</dt><dd className="font-semibold">{format(lineCommitted)}</dd></div>
                {scope.kind === 'draft' && <div><dt>{t['stockAllocation.unallocated']}</dt><dd className="font-semibold">{format(unallocated)}</dd></div>}
              </dl>
            </div>}
            <Tabs value={tab} onValueChange={value => { if (tabs.some(entry => entry === value)) setTab(value as (typeof tabs)[number]); }}>
              <TabsList aria-label={t['stockAllocation.title']} className="w-full">
                {tabs.map(value => <TabsTrigger key={value} value={value} className="min-w-0 whitespace-normal px-0.5 text-xs">
                  {t['stockAllocation.' + value]}
                </TabsTrigger>)}
              </TabsList>
              {tab === 'history' ? (
                <TabsContent value="history" className="space-y-2">
                  {events.length === 0 ? <p className="py-3 text-sm text-slate-600">{t['stockAllocation.emptyHistory']}</p> :
                    <ul className="divide-y divide-slate-200">
                      {[...events].reverse().map((row, index) => (
                        <li key={row.operationId + '-' + index} className="space-y-0.5 py-2.5 text-xs">
                          <div className="flex flex-wrap justify-between gap-x-2 font-semibold text-slate-900">
                            <span>{t['stockAllocation.' + historyLabel[row.kind]]}</span>
                            <span>{format(unitsFor(row.quantityUnits, row.policyKey))}</span>
                          </div>
                          <p className="break-words text-slate-600">{locationLabel(row.position)}</p>
                          {reference(row.draftId) && <p className="break-words text-slate-600">{reference(row.draftId)}</p>}
                          <time className="text-slate-600" dateTime={row.at}>{Clock.formatDisplayDateTime(row.at)}</time>
                        </li>
                      ))}
                    </ul>}
                </TabsContent>
              ) : (
                <TabsContent value={tab} className="space-y-2">
                  {active.length === 0 ? <p className="py-3 text-sm text-slate-600">
                    {t[tab === 'reservations' ? 'stockAllocation.emptyReservations' : 'stockAllocation.emptyCommitments']}
                  </p> : <ul className="divide-y divide-slate-200">
                    {active.map(row => {
                      const last = latestEvent.get(row.allocationId);
                      return <li key={row.allocationId} className="space-y-0.5 py-2.5 text-xs">
                        <div className="flex flex-wrap justify-between gap-x-2 font-semibold text-slate-900">
                          <span>{t[tab === 'reservations' ? 'stockAllocation.reserved' : 'stockAllocation.committed']}</span>
                          <span>{format(unitsFor(tab === 'reservations' ? row.reservedUnits : row.committedUnits, row.policyKey))}</span>
                        </div>
                        <p className="break-words text-slate-600">{locationLabel(row.position)}</p>
                        {reference(row.draftId) && <p className="break-words text-slate-600">{reference(row.draftId)}</p>}
                        {last && <time className="text-slate-600" dateTime={last.at}>{Clock.formatDisplayDateTime(last.at)}</time>}
                      </li>;
                    })}
                  </ul>}
                  {tab === 'reservations' && canWrite && (
                    <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                      {!warehouseId && <p className="text-xs text-slate-600">{t['stockAllocation.chooseWarehouse']}</p>}
                      {warehouseId && !canAllocate && <p className="text-xs text-slate-600">{t['stockAllocation.writeUnavailable']}</p>}
                      {canAllocate && <>
                        <label className="block text-xs font-medium">
                          {t['stockAllocation.quantity']}
                          <Input type="number" min="0" step="any" value={quantity} disabled={status === 'saving'}
                            onChange={event => setQuantity(event.target.value)} className="mt-1" />
                        </label>
                        <label className="flex items-center gap-2 text-xs">
                          <input type="checkbox" checked={allowPartial} disabled={status === 'saving'}
                            onChange={event => setAllowPartial(event.target.checked)} />
                          {t['stockAllocation.partial']}
                        </label>
                      </>}
                      <div className="flex flex-wrap gap-2">
                        {canAllocate && (
                          <Button type="button" size="sm" disabled={status === 'saving' || !(requestQuantity > 0)}
                            onClick={() => void change(lineHasReservation ? 'increase' : 'reserve')}>
                            {t[lineHasReservation ? 'stockAllocation.increase' : 'stockAllocation.reserve']}
                          </Button>
                        )}
                        {canAllocate && lineHasReservation && (
                          <Button type="button" variant="outline" size="sm" disabled={status === 'saving' || !(requestQuantity > 0)}
                            onClick={() => void change('reduce')}>{t['stockAllocation.reduce']}</Button>
                        )}
                        {warehouseId && lineHasReservation && (
                          <Button type="button" variant="outline" size="sm" disabled={status === 'saving'}
                            onClick={() => void change('release')}>{t['stockAllocation.release']}</Button>
                        )}
                      </div>
                      {status === 'saving' && <p role="status" className="text-xs">{t['stockAllocation.busy']}</p>}
                      {status === 'saved' && <p role="status" className="text-xs text-emerald-800">{t['stockAllocation.updated']}</p>}
                      {status === 'failed' && <p role="alert" className="text-xs text-red-800">{t['stockAllocation.writeFailed']}</p>}
                    </div>
                  )}
                </TabsContent>
              )}
            </Tabs>
          </> : <p className="text-sm text-slate-600">{t['stockAllocation.emptyItems']}</p>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
