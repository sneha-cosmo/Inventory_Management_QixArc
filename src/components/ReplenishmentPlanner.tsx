import { useMemo, useState } from 'react';
import { ArrowLeft, ClipboardList, PackageSearch, SlidersHorizontal } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle
} from '@/components/ui/dialog';
import {
  amountPaise, buildReplenishmentRows, isSupportedPlannerPaise, MAX_PLANNER_PAISE, parseBudget, planReplenishment,
  type PlannerDraftRequest, type PlannerSelection, type PlannerSource, type SupplierOffer
} from '../rules/replenishmentPlanner';

export type CreatePlannerDrafts = (requests: PlannerDraftRequest[], budgetPaise: number | null) => string[] | null;

interface Props extends PlannerSource {
  canCreate: boolean;
  createReason?: string;
  onCreateDrafts: CreatePlannerDrafts;
  onBack: () => void;
}

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
const currencyLimit = money.format(MAX_PLANNER_PAISE / 100);
const unitPrice = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 6 });
const units = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const inputStyle = 'h-9 w-full rounded-lg border border-input bg-background px-2 text-sm';

function offerReliability(offer: SupplierOffer): string {
  return offer.onTimeRatio === null
    ? 'Reliability unknown · ' + offer.reliabilitySamples + ' dated receipts'
    : Math.round(offer.onTimeRatio * 100) + '% on time · ' + offer.reliabilitySamples + ' dated receipts';
}

function SupplierComparison({ offers }: { offers: SupplierOffer[] }) {
  return (
    <details className="rounded-lg border border-blue-100 bg-blue-50/50 p-3">
      <summary className="cursor-pointer text-sm font-semibold text-blue-900">Supplier comparison ({offers.length})</summary>
      <ul className="mt-3 space-y-2 text-xs text-slate-700">
        {offers.map(offer => (
          <li key={offer.supplierId} className="rounded-lg bg-white p-2">
            <strong>{offer.name}</strong>
            <div>
              {offer.rate === null ? 'Price unavailable' : unitPrice.format(offer.rate) + ' · ' + offer.priceOrderId + ' (' + offer.priceDate + ')'}
            </div>
            <div>{offer.leadDays === null ? 'Lead time unknown' : offer.leadDays + ' days median'} · {offerReliability(offer)}</div>
          </li>
        ))}
      </ul>
    </details>
  );
}

export default function ReplenishmentPlanner({
  inventory, suppliers, purchaseOrders, salesOrders, categories, auditLogs, now, canCreate, createReason, onCreateDrafts, onBack
}: Props) {
  const [budget, setBudget] = useState('');
  const [selections, setSelections] = useState<Record<string, PlannerSelection>>({});
  const [preview, setPreview] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error: boolean } | null>(null);
  const rows = useMemo(() => buildReplenishmentRows({ inventory, suppliers, purchaseOrders, salesOrders, categories, auditLogs, now }),
    [inventory, suppliers, purchaseOrders, salesOrders, categories, auditLogs, now]);
  const budgetPaise = parseBudget(budget);
  const plan = planReplenishment(rows, selections, budgetPaise);
  const recommendedCost = plan.lines.reduce(
    (sum, line) => sum + amountPaise(line.maximumSuggestedQuantity, line.offer?.rate ?? 0), 0
  );
  const canPreview = canCreate && plan.requests.length > 0 && !plan.hasErrors && !plan.overBudget;
  const missingPrices = plan.lines.filter(line => !line.row.blocked && !line.offer?.rate).length;
  const estimatedDemandCount = rows.filter(row => row.dailyDemand !== null).length;

  function edit(itemId: string, update: (selection: PlannerSelection) => PlannerSelection) {
    setSelections(previous => ({
      ...previous,
      [itemId]: update(Object.hasOwn(previous, itemId) ? previous[itemId] : {})
    }));
    setNotice(null);
  }

  function confirmDrafts() {
    if (!canPreview || budgetPaise === undefined) return;
    const ids = onCreateDrafts(plan.requests, budgetPaise);
    setPreview(false);
    setNotice(ids?.length
      ? { text: 'Draft purchase orders created: ' + ids.join(', ') + '.', error: false }
      : { text: 'No drafts were created. Check your permissions or review current stock, open orders and prices again.', error: true });
    if (ids?.length) setSelections({});
  }

  return (
    <section aria-labelledby="replenishment-title" className="min-w-0 space-y-5">
      <div className="inv-operation-bar flex-wrap gap-3">
        <Button type="button" variant="outline" onClick={onBack}>
          <ArrowLeft aria-hidden="true" className="mr-2 size-4" />Back to purchase orders
        </Button>
        <Button type="button" disabled={!canPreview} onClick={() => setPreview(true)}>
          <ClipboardList aria-hidden="true" className="mr-2 size-4" />Preview draft POs
        </Button>
      </div>
      <Card>
        <CardHeader>
          <CardTitle id="replenishment-title">Replenishment Planner</CardTitle>
          <CardDescription>Review stock needs, compare recorded supplier terms and prepare draft purchase orders.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <label htmlFor="planner-budget" className="block w-full max-w-xs space-y-1 text-sm font-semibold">
            <span className="flex items-center gap-2"><SlidersHorizontal aria-hidden="true" className="size-4" />Purchase budget (₹)</span>
            <Input id="planner-budget" inputMode="decimal" value={budget} onChange={event => {
              setBudget(event.target.value);
              setNotice(null);
            }} placeholder="Optional" aria-invalid={budgetPaise === undefined} aria-describedby="planner-budget-help" />
          </label>
          <p id="planner-budget-help" className="text-xs text-slate-600">
            Estimates use recorded unit rates and exclude additional taxes, freight and fees. An empty budget applies no limit.
          </p>
          {budgetPaise === undefined && <p role="alert" className="text-sm text-rose-700">Enter a nonnegative budget with up to two decimal places and a maximum of {currencyLimit}.</p>}
          {plan.overCurrencyLimit && <p role="alert" className="text-sm text-rose-700">Selected draft totals exceed the currency limit of {currencyLimit}.</p>}
          {plan.overBudget && <p role="alert" className="text-sm text-rose-700">Edited quantities exceed the budget. Reduce quantities or update the budget before previewing.</p>}
          {!canCreate && <p className="text-sm text-amber-800">{createReason || 'Purchase order creation permission is required to create drafts.'}</p>}
          {notice && <p role={notice.error ? 'alert' : 'status'} className={notice.error ? 'text-rose-700' : 'text-emerald-800'}>{notice.text}</p>}
          <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {[
              ['Items at reorder threshold', String(rows.length)],
              ['Priced recommendation', isSupportedPlannerPaise(recommendedCost) ? money.format(recommendedCost / 100) : 'Out of range'],
              ['Selected draft estimates', !plan.overCurrencyLimit ? money.format(plan.totalPaise / 100) : 'Out of range'],
              ['Items without a selected price', String(missingPrices)]
            ].map(([label, value]) => (
              <div key={label} className="min-w-0 rounded-xl border border-blue-100 bg-blue-50/70 p-3">
                <dt className="text-xs font-medium text-slate-600">{label}</dt>
                <dd className="mt-1 break-words text-lg font-bold text-slate-900">{value}</dd>
              </div>
            ))}
          </dl>
          {budgetPaise !== null && budgetPaise !== undefined && !plan.overBudget && !plan.overCurrencyLimit && (
            <p className="text-sm text-slate-600">Remaining estimated budget: {money.format((budgetPaise - plan.totalPaise) / 100)}.</p>
          )}
          <p className="text-xs text-slate-600">
            {estimatedDemandCount} {estimatedDemandCount === 1 ? 'item has' : 'items have'} enough delivered sales history for a demand estimate.
            Supplier timing requires dated completion evidence. Reliability also requires recorded expected dates.
          </p>
        </CardContent>
      </Card>

      {plan.lines.length === 0 ? (
        <Card><CardContent className="flex gap-3 pt-6 text-sm text-slate-700">
          <PackageSearch aria-hidden="true" className="size-6 text-blue-600" />
          No items are at or below their reorder threshold.
        </CardContent></Card>
      ) : (
        <div className="grid min-w-0 gap-4 2xl:grid-cols-2">
          {plan.lines.map(line => {
            const { row, offer } = line;
            const itemId = row.item.id;
            const selected = Object.hasOwn(selections, itemId) ? selections[itemId] : undefined;
            const supplierId = offer?.supplierId ?? '';
            const rawMinimum = selected?.minimums && Object.hasOwn(selected.minimums, supplierId)
              ? selected.minimums[supplierId] : '';
            const quantity = selected?.quantity ?? String(line.quantity);
            return (
              <Card key={itemId} className="min-w-0">
                <CardHeader className="gap-2">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <CardTitle className="break-words">{row.item.name}</CardTitle>
                    <Badge variant={row.urgency === 'Stockout' ? 'destructive' : 'secondary'}>{row.urgency}</Badge>
                  </div>
                  <CardDescription>{row.item.sku} · {row.item.unit}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <dl className="grid grid-cols-2 gap-2 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-4">
                    {[
                      ['On hand', units.format(row.item.currentStock)],
                      ['Reorder threshold', units.format(row.threshold)],
                      ['Open PO quantity', units.format(row.onOrder)],
                      ['Demand estimate', row.dailyDemand === null ? 'Unavailable' : units.format(row.dailyDemand) + ' / day']
                    ].map(([key, value]) => (
                      <div key={key}><dt className="text-xs text-slate-600">{key}</dt><dd className="font-semibold">{value}</dd></div>
                    ))}
                  </dl>
                  <p className="text-sm text-slate-700">
                    {row.dailyDemand === null
                      ? 'Threshold-based suggestion. Insufficient delivered sales history (' + row.demandOrderDays + ' distinct order days in 90 days).'
                      : 'Demand-based estimate from delivered sales across ' + row.demandOrderDays +
                        ' distinct order days; targets 14 days of cover plus lead time and safety stock.'}
                    {row.daysOnHand !== null && ' Estimated current cover: ' + units.format(row.daysOnHand) + ' days.'}
                  </p>
                  {row.blocked ? <p className="text-sm font-semibold text-amber-800">{row.blocked}. No draft recommended.</p> : (
                    <>
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                        <label className="space-y-1 text-sm font-medium">
                          <span>Supplier</span>
                          <select className={inputStyle} value={supplierId} disabled={!row.offers.length}
                            aria-label={'Supplier for ' + row.item.name}
                            onChange={event => edit(itemId, previous => ({ ...previous, supplierId: event.target.value }))}>
                            {!row.offers.length && <option value="">No matching suppliers</option>}
                            {row.offers.map(option => (
                              <option key={option.supplierId} value={option.supplierId}>{option.name}</option>
                            ))}
                          </select>
                        </label>
                        <label className="space-y-1 text-sm font-medium">
                          <span>Quantity</span>
                          <Input value={quantity} inputMode="numeric" aria-label={'Quantity for ' + row.item.name}
                            onChange={event => edit(itemId, previous => ({ ...previous, quantity: event.target.value }))} />
                        </label>
                        <label className="space-y-1 text-sm font-medium">
                          <span>Known MOQ</span>
                          <Input value={rawMinimum} inputMode="numeric" disabled={!offer} placeholder="Unknown"
                            aria-label={'MOQ for ' + row.item.name}
                            onChange={event => edit(itemId, previous => ({
                              ...previous,
                              minimums: { ...previous.minimums, [supplierId]: event.target.value }
                            }))} />
                        </label>
                      </div>
                      <p className="text-xs text-slate-600">MOQ is optional and applies only to this plan. Use quantity 0 to exclude an item.</p>
                      {selected?.quantity !== undefined && (
                        <Button size="sm" type="button" variant="outline"
                          onClick={() => edit(itemId, previous => ({ ...previous, quantity: undefined }))}>
                          Restore suggested quantity
                        </Button>
                      )}
                      {offer && (
                        <p className="text-xs text-slate-600">
                          {offer.rate === null ? 'Price unavailable' : unitPrice.format(offer.rate) + ' per unit · PO ' + offer.priceOrderId + ' dated ' + offer.priceDate}.
                          {' '}{offer.leadDays === null ? 'Supplier lead time unknown' : 'Observed lead time ' + offer.leadDays + ' days'}.
                          {' '}{offerReliability(offer)}.
                          {' '}{selected?.supplierId ? 'Supplier chosen manually.' : 'Ranked by price evidence, delivery fit, reliability and unit price.'}
                        </p>
                      )}
                      {line.budgetNote && <p className="text-sm font-medium text-amber-800">{line.budgetNote}</p>}
                      {line.issue && <p className="text-sm text-rose-700">{line.issue}</p>}
                      <p className="text-sm font-semibold">Planned estimate: {offer?.rate && !line.issue ? money.format(line.costPaise / 100) : 'Unavailable'}</p>
                    </>
                  )}
                  {row.offers.length > 0 && <SupplierComparison offers={row.offers} />}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      <Dialog open={preview} onOpenChange={setPreview}>
        <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Grouped draft purchase order preview</DialogTitle>
            <DialogDescription>
              The receiving workflow handles one item per PO. Confirming creates one single-line draft for each listed item,
              grouped below by supplier. No orders are sent, confirmed or received.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {plan.groups.map(group => (
              <div key={group.supplier.supplierId} className="rounded-xl border border-blue-100 p-3">
                <div className="flex flex-wrap justify-between gap-2">
                  <h3 className="font-bold">{group.supplier.name}</h3>
                  <span className="font-semibold">{money.format(group.totalPaise / 100)}</span>
                </div>
                <ul className="mt-2 space-y-2 text-sm">
                  {group.lines.map(line => (
                    <li key={line.row.item.id} className="flex flex-wrap justify-between gap-2 border-t pt-2">
                      <span>{line.row.item.name} · {units.format(line.quantity)} × {unitPrice.format(line.offer?.rate ?? 0)}</span>
                      <span>{money.format(line.costPaise / 100)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
            <p className="text-sm font-bold">Total estimated cost · {money.format(plan.totalPaise / 100)}</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setPreview(false)}>Keep editing</Button>
            <Button type="button" disabled={!canPreview} onClick={confirmDrafts}>Confirm draft POs</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
